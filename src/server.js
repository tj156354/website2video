import express from 'express';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectSite } from './evidence.js';
import { renderStory } from './render.js';
import { InputError, publicUrl } from './public-fetch.js';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const root = resolve(process.env.W2V_OUT || fileURLToPath(new URL('../out/', import.meta.url)));
const ttl = 48 * 60 * 60_000;
const maxResults = 30;
const idFormat = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const files = Object.freeze({ 'video.mp4': 'video/mp4', 'poster.png': 'image/png', 'caption.txt': 'text/plain; charset=utf-8' });
const compare = (left, right) => timingSafeEqual(...[left, right].map(value => createHash('sha256').update(value).digest()));
const app = express();
app.disable('x-powered-by');
let active = null;

await mkdir(root, { recursive: true });

async function prune() {
  const entries = await readdir(root, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !idFormat.test(entry.name) || entry.name === active?.id) continue;
    const dir = join(root, entry.name);
    const modified = (await stat(dir).catch(() => null))?.mtimeMs;
    if (modified) results.push({ dir, modified });
  }
  results.sort((a, b) => b.modified - a.modified);
  for (const [index, { dir, modified }] of results.entries()) {
    if (index >= maxResults || Date.now() - modified > ttl) await rm(dir, { recursive: true, force: true });
  }
}
await prune();
setInterval(() => prune().catch(() => console.error('Result cleanup failed')), 15 * 60_000).unref();

app.use((_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
  next();
});
app.get('/healthz', (_req, res) => res.json({ ok: true }));
const password = process.env.W2V_PASSWORD;
if (process.env.NODE_ENV === 'production' && (!password || password.length < 16)) throw new Error('Set W2V_PASSWORD to a random value of at least 16 characters.');
if (password) {
  app.use((req, res, next) => {
    const authorization = req.get('authorization') || '';
    if (authorization.startsWith('Basic ') && compare(Buffer.from(authorization.slice(6), 'base64'), `reviewer:${password}`)) next();
    else res.set('WWW-Authenticate', 'Basic realm="Launch Video Studio", charset="UTF-8"').status(401).send('Reviewer credentials required.');
  });
}

function localPost(req, res, next) {
  if (!req.is('application/json') || req.get('sec-fetch-site') === 'cross-site') return res.status(415).json({ message: 'Submit from the studio page.' });
  next();
}

async function manifest(job, dir) {
  const target = join(dir, 'status.json');
  await writeFile(`${target}.tmp`, JSON.stringify(job), 'utf8');
  await rename(`${target}.tmp`, target);
}

async function processJob(job, input) {
  const dir = join(root, job.id);
  try {
    await mkdir(dir);
    await manifest(job, dir);
    await prune();
    const fetchStart = Date.now();
    const story = await collectSite(input);
    const fetchMs = Date.now() - fetchStart;
    job.stage = 'rendering';
    const metadata = await renderStory(story, dir, () => { job.stage = 'checking'; });
    for (const name of await readdir(dir)) {
      if (name.startsWith('scene-') || name === 'join.txt') await rm(join(dir, name), { force: true });
    }
    const done = { ...job, stage: 'ready', completedAt: Date.now(), product: story.product, music: story.music, ...metadata };
    await manifest(done, dir);
    Object.assign(job, done);
    console.info(JSON.stringify({ job: job.id, result: 'ready', fetchMs, elapsedMs: Date.now() - job.startedAt, music: story.music }));
  } catch (error) {
    const code = error instanceof InputError ? error.code : undefined;
    const failed = { ...job, stage: 'failed', completedAt: Date.now(), code, message: error instanceof InputError ? error.message :
      job.stage === 'extracting' ? 'Unable to read this site. Try a different public product page.' : 'Video generation did not finish. Please try again.' };
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    await mkdir(dir, { recursive: true }).then(() => manifest(failed, dir)).catch(() => {});
    Object.assign(job, failed);
    console.error(JSON.stringify({ job: job.id, result: 'failed', category: code || error.name, elapsedMs: Date.now() - job.startedAt }));
  } finally {
    active = null;
  }
}

app.post('/api/jobs', localPost, express.json({ limit: '4kb' }), (req, res) => {
  res.set('Cache-Control', 'no-store');
  let url;
  try { url = publicUrl(req.body?.url); } catch (error) { return res.status(400).json({ message: error.message }); }
  if (active) return res.status(429).json({ message: 'The studio is generating a video. Try again when that job finishes.' });
  const job = { id: randomUUID(), stage: 'extracting', startedAt: Date.now(), domain: url.hostname };
  active = job;
  void processJob(job, url.href);
  res.status(202).json(job);
});

async function loadJob(id) {
  if (!idFormat.test(id)) return null;
  if (active?.id === id) return active;
  try {
    const job = JSON.parse(await readFile(join(root, id, 'status.json'), 'utf8'));
    if (Date.now() - (job.completedAt || job.startedAt) > ttl) return null;
    if (!['ready', 'failed'].includes(job.stage)) return { ...job, stage: 'failed', message: 'The service restarted during this task. Submit the URL again.' };
    return job;
  } catch { return null; }
}

app.get('/api/jobs/:id', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const job = await loadJob(req.params.id);
  if (!job) return res.status(404).json({ message: 'This job is unavailable or expired. Generate a new video to continue.' });
  res.json(job);
});

app.get('/api/jobs/:id/files/:file', async (req, res) => {
  const { id, file } = req.params;
  if (!Object.hasOwn(files, file) || (await loadJob(id))?.stage !== 'ready') return res.sendStatus(404);
  res.type(files[file]);
  if (req.query.download === '1') res.attachment(file);
  res.sendFile(file, { root: join(root, id), cacheControl: false, headers: { 'Cache-Control': 'private, no-store' } });
});

app.use(express.static(publicDir));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if ((req.path || '').startsWith('/api/')) return res.status(error.status === 400 || error.status === 413 ? error.status : 500).json({ message: 'The request could not be processed.' });
  return res.sendStatus(error.status === 404 ? 404 : 500);
});

const port = Number(process.env.PORT) || 8787;
const host = process.env.HOST || '127.0.0.1';
app.listen(port, host, () => console.info(`Launch Video Studio listening on ${host}:${port}`));
