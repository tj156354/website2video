import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const width = 1920;
const height = 1080;
const fps = 30;
const soundtrack = {
  upbeat: ['upbeat-120bpm.wav', [0, 4, 12, 20, 24], [0, 6, 18, 24]],
  driving: ['driving-128bpm.wav', [0, 3.75, 11.25, 18.75, 24], [0, 5.625, 18.75, 24]],
  chill: ['chill-96bpm.wav', [0, 5, 12.5, 20, 24], [0, 5, 17.5, 24]],
};
const xml = value => String(value).replace(/[\u0000-\u001f\ufffe\uffff]/g, ' ').replace(/[<>&'\"]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[char]);
const graphicsFont = 'Noto Sans, Noto Sans CJK SC, Microsoft YaHei, Segoe UI, sans-serif';

function lines(value, max) {
  const tokens = String(value).match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|\s+|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\s]+/gu) || [];
  const units = text => [...text].reduce((sum, char) => sum + (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(char) ? 1.02 : /[MW@%]/.test(char) ? 0.88 : 0.68), 0);
  const output = [];
  let line = '';
  for (const token of tokens) {
    for (const part of units(token) > max ? [...token] : [token]) {
      if (line && units(line + part) > max) {
        output.push(line.trim());
        line = '';
      }
      line += line || part.trim() ? part : '';
    }
  }
  if (line.trim()) output.push(line.trim());
  return output;
}

function text(value, x, y, area, size, maxLines, fill, weight = 400) {
  let wrapped = lines(value, area / size);
  while (wrapped.length > maxLines && size > 18) {
    size -= 2;
    wrapped = lines(value, area / size);
  }
  const clipped = wrapped.length > maxLines;
  const visible = wrapped.slice(0, maxLines);
  if (clipped) visible[maxLines - 1] = visible[maxLines - 1].trimEnd().slice(0, -2) + '…';
  return `<text font-family="${graphicsFont}" font-size="${size}" font-weight="${weight}" fill="${fill}">${visible.map((line, index) => `<tspan x="${x}" y="${y + Math.round(index * size * 1.21)}">${xml(line)}</tspan>`).join('')}</text>`;
}

function colors(story) {
  const defaults = { driving: '#81c3ff', chill: '#e7b89e', upbeat: '#84dfc7' };
  const base = story.theme || defaults[story.music];
  const rgb = base.slice(1).match(/../g).map(hex => parseInt(hex, 16));
  const mix = (other, amount) => '#' + rgb.map((value, index) => Math.round(value * amount + other[index] * (1 - amount)).toString(16).padStart(2, '0')).join('');
  return { accent: mix([232, 245, 240], 0.60), dark: mix([12, 16, 22], 0.10), mid: mix([26, 38, 46], 0.23), light: mix([249, 247, 243], 0.14) };
}

function imageCard(image, x, y, w, h) {
  if (!image) return '';
  return `<defs><clipPath id="media"><rect x="${x + 14}" y="${y + 14}" width="${w - 28}" height="${h - 28}" rx="20"/></clipPath></defs>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="33" fill="#f0f2f3"/>
    <image x="${x + 14}" y="${y + 14}" width="${w - 28}" height="${h - 28}" preserveAspectRatio="xMidYMid meet" clip-path="url(#media)" href="data:image/jpeg;base64,${image.bytes.toString('base64')}"/>`;
}

function sceneSvg(story, index, total) {
  const { dark, mid, light, accent } = colors(story);
  const isLight = index === 2 && Boolean(story.secondary);
  const ink = isLight ? '#18272c' : '#f7f9f8';
  const muted = isLight ? '#41575e' : '#c9d5d6';
  const brand = text(story.product, 113, 117, 1120, 34, 1, ink, 700);
  const [data, hero] = story.images;
  const { bodyHeading, secondary } = story;
  const detail = story.primary.detail;
  let body;
  if (index === 0 && hero) {
    body = hero.width / hero.height > 2.15
      ? `${text(story.hook, 113, 286, 1610, 86, 2, ink, 700)}${imageCard(hero, 113, 462, 1694, 453)}`
      : `${text(story.hook, 113, 344, 730, 86, 3, ink, 700)}${imageCard(hero, 890, 224, 917, 650)}`;
  } else if (index === 0) {
    body = `<circle cx="1610" cy="523" r="312" fill="${accent}" opacity=".15"/>
      <rect x="115" y="325" width="120" height="8" rx="4" fill="${accent}"/>
      ${text(story.hook, 110, 501, 1380, 118, 3, ink, 700)}`;
  } else if (index === 1 && data) {
    body = `${imageCard(data, 113, 223, 915, 645)}
      ${bodyHeading ? `${text(bodyHeading, 1101, 365, 692, 74, 3, ink, 700)}
        <rect x="1103" y="619" width="97" height="6" rx="3" fill="${accent}"/>
        ${text(detail, 1102, 687, 676, 39, 4, muted)}` :
        `${text(detail, 1102, 380, 676, 58, 7, ink, 700)}`}`;
  } else if (index === 1) {
    body = `<path d="M1510 295h262v360h-92V410h-170z" fill="${accent}" opacity=".17"/>
      <rect x="115" y="285" width="120" height="8" rx="4" fill="${accent}"/>
      ${bodyHeading ? `${text(bodyHeading, 110, 445, 1350, 104, 2, ink, 700)}
        ${text(detail, 116, 713, 1350, 54, 3, muted)}` : `${text(detail, 110, 432, 1350, 80, 5, ink, 700)}`}`;
  } else if (index === 2 && secondary) {
    body = `<circle cx="1610" cy="433" r="250" fill="${accent}" opacity=".55"/>
      <circle cx="1610" cy="433" r="198" fill="none" stroke="#fff" stroke-width="2" opacity=".7"/>
      ${text(secondary.heading, 113, 403, 1290, 96, 3, ink, 700)}
      ${text(secondary.detail, 116, 743, 1210, 50, 3, muted)}`;
  } else {
    const host = new URL(story.domain).hostname.replace(/^www\./, '');
    body = `<circle cx="1422" cy="476" r="343" fill="${accent}" opacity=".21"/>
      <circle cx="1522" cy="446" r="248" stroke="${accent}" stroke-width="2" fill="none" opacity=".53"/>
      ${text(story.product, 111, 520, 1490, 154, 2, ink, 700)}
      ${text(story.action || host, 117, 801, 1100, 51, 1, accent, 700)}
      ${story.action ? text(host, 117, 873, 1100, 35, 1, muted) : ''}`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs><linearGradient id="field" x2="1" y2="1"><stop stop-color="${dark}"/><stop offset="1" stop-color="${mid}"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="${isLight ? light : 'url(#field)'}"/>
    ${index < total - 1 ? brand : ''}${body}
    <path d="M113 981h1694" stroke="${ink}" opacity=".20" stroke-width="2"/>
    ${Array.from({ length: total }, (_, part) => `<rect x="${114 + part * 42}" y="${1003}" width="30" height="5" rx="2.5" fill="${isLight ? ink : accent}" opacity="${part === index ? 1 : 0.32}"/>`).join('')}
    ${text(`0${index + 1} / 0${total}`, 1701, 1011, 110, 24, 1, muted, 700)}
  </svg>`;
}

function run(binary, args, cwd, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { cwd, signal, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', data => { out = (out + data).slice(-20000); });
    child.stderr.on('data', data => { err = (err + data).slice(-4000); });
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve(out) : reject(new Error(`Media command exited ${code}: ${err}`)));
  });
}

export async function renderStory(story, folder, onVerify = () => {}) {
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  const ffprobe = process.env.FFPROBE_PATH || 'ffprobe';
  const threads = String(Math.min(4, Math.max(1, Number(process.env.W2V_RENDER_THREADS) || 2)));
  const signal = AbortSignal.timeout(440_000);
  const call = (args, binary = ffmpeg) => run(binary, args, folder, signal);
  const [track, fullCuts, shortCuts] = soundtrack[story.music];
  const cuts = story.secondary ? fullCuts : shortCuts;
  const sceneCount = cuts.length - 1;
  const music = fileURLToPath(new URL(`../assets/music/${track}`, import.meta.url));
  const clips = [];
  let allocated = 0;
  for (let index = 0; index < sceneCount; index++) {
    signal.throwIfAborted();
    const still = `scene-${index}.png`;
    const clip = `scene-${index}.mp4`;
    await sharp(Buffer.from(sceneSvg(story, index, sceneCount))).png().toFile(join(folder, still));
    const end = Math.round(cuts[index + 1] * fps);
    const frames = end - allocated;
    allocated = end;
    const offset = index === 1 ? 'iw-iw/zoom' : '(iw-iw/zoom)/2';
    const motion = `scale=2560:1440,zoompan=z='1+0.024*on/${frames}':x='${offset}':y='(ih-ih/zoom)/2':d=${frames}:s=${width}x${height}:fps=${fps}`;
    await call(['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', still, '-an', '-filter_threads', '1', '-vf', motion,
      '-frames:v', String(frames), '-c:v', 'libx264', '-threads', threads, '-preset', 'veryfast', '-crf', '20', '-maxrate', '5M', '-bufsize', '6M', '-pix_fmt', 'yuv420p', clip]);
    clips.push(`file '${clip}'`);
  }
  await writeFile(join(folder, 'join.txt'), clips.join('\n') + '\n');
  await call(['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 'concat', '-safe', '1', '-i', 'join.txt', '-stream_loop', '-1', '-i', music,
    '-map', '0:v:0', '-map', '1:a:0', '-t', '24', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k',
    '-af', 'volume=0.80,afade=t=in:d=0.30,afade=t=out:st=22.8:d=1.2', '-movflags', '+faststart', 'video.mp4']);
  await call(['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-ss', '2', '-i', 'video.mp4', '-frames:v', '1', '-threads', '1', 'poster.png']);
  const captionPath = join(folder, 'caption.txt');
  await writeFile(captionPath, story.caption, 'utf8');
  onVerify();
  const metadata = JSON.parse(await call(['-v', 'error', '-show_streams', '-show_format', '-of', 'json', 'video.mp4'], ffprobe));
  const video = metadata.streams.find(stream => stream.codec_type === 'video');
  const audio = metadata.streams.find(stream => stream.codec_type === 'audio');
  const duration = Number(metadata.format.duration);
  const poster = await sharp(join(folder, 'poster.png')).metadata();
  if (video?.codec_name !== 'h264' || video.width !== width || video.height !== height || audio?.codec_name !== 'aac' ||
      !Number.isFinite(duration) || duration < 20 || duration > 30 || poster.width !== width || poster.height !== height || !(await readFile(captionPath, 'utf8')).trim()) {
    throw new Error('Generated files did not meet delivery specifications.');
  }
  return { duration, width, height };
}
