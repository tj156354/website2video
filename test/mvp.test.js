import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { collectSite, inspectPage, selectStory } from '../src/evidence.js';
import { InputError, publicUrl, isPublicAddress } from '../src/public-fetch.js';

const host = new URL('https://products.example.com/');
const inspect = html => ({ ...inspectPage(Buffer.from(html), host, 'text/html;charset=utf-8'), source: host.href });

test('rejects non-HTTP, IP literals, private names, ports, and URL credentials', () => {
  for (const url of ['file:///tmp/example', 'https://127.0.0.1', 'http://[::1]', 'https://hostname.lan', 'https://user:pass@example.com', 'https://example.com:8443']) {
    assert.throws(() => publicUrl(url), /public HTTP/);
  }
  assert.equal(publicUrl('https://example.com/product#intro').href, 'https://example.com/product');
});

test('classifies private, mapped private, documentation, and valid public IPs', () => {
  for (const address of ['127.0.0.1', '192.168.1.10', '169.254.0.1', '100.64.0.1', '::1', '::ffff:10.0.0.1', 'fc00::1', '2001:db8::1', '3fff::1']) assert.equal(isPublicAddress(address), false, address);
  for (const address of ['8.8.8.8', '2606:4700::1111']) assert.equal(isPublicAddress(address), true, address);
});

test('rejects a product name and a lone picture without further evidence', () => {
  const draft = inspect('<title>Lens</title><main><h1>Lens</h1><img src="/hero.jpg"></main>');
  assert.throws(() => selectStory(draft, [{ onPage: true }]), /Not enough product evidence/);
});

test('uses distinct source copy, ranks a relevant feature, and omits testimonial/nav clutter', () => {
  const page = inspect(`<html lang="en"><head><title>FrameKit — A layout tool</title></head><body>
    <nav><h2>Nav promotion</h2><p>Long unrelated navigation decoration.</p><a href="/features">Features</a></nav>
    <main><h1>Build layouts for the web</h1><p>FrameKit helps designers build responsive layouts with real content.</p>
    <section><h2>Create responsive layouts</h2><p>Use reusable grids to build layouts for phones and large screens.</p>
    <img src="/screenshot-layout.webp" alt="Layout editor" width="1200" height="800"></section>
    <section><h2>Customer spaces</h2><p>Organize shared work by project and find earlier versions.</p></section>
    <a href="/demo">View demo</a></main></body></html>`);
  const story = selectStory(page, [{ onPage: true }]);
  assert.equal(page.more.pathname, '/features');
  assert.equal(story.product, 'FrameKit');
  assert.equal(story.primary.heading, 'Create responsive layouts');
  assert.equal(story.action, 'View demo');
  assert.equal(page.features.length, 2);
  assert.match(story.caption, /reusable grids/);
});

test('keeps concrete product outcomes before general use cases and onboarding regardless of page order', () => {
  const page = inspect(`<title>Print Lab</title><main><h1>Print files for real-world projects</h1><p>Print Lab is a tool that helps teams create and share print files.</p>
    <section><h2>Learn, create, and share</h2><p>Find documentation, tutorials, and user guides to create print files.</p></section>
    <section><h2>Discover new projects</h2><p>From office projects and printable files to workshops and much more.</p></section>
    <section><h2>Reusable layouts</h2><p>Prepare press-ready layouts from a design without rebuilding each page.</p></section>
    <section><h2>Join our community</h2><p>Meet other people using Print Lab and ask questions in the forum.</p></section></main>`);
  for (const features of [page.features, [...page.features].reverse()]) {
    const story = selectStory({ ...page, features }, [{ onPage: true }]);
    assert.equal(story.primary.heading, 'Reusable layouts');
    assert.equal(story.secondary, undefined);
    assert.doesNotMatch(story.caption, /tutorials/);
  }
});

test('keeps documentation creation as a capability but never substitutes tutorials for product evidence', () => {
  const page = inspect(`<title>Docs Studio</title><main><h1>Ship technical documentation</h1><p>Docs Studio turns your team's notes into an online knowledge base.</p>
    <section><h2>Tutorials for new users</h2><p>Watch tutorials and read the user guide to get started.</p></section>
    <section><h2>Publish your documentation</h2><p>Create a searchable documentation website from your team's Markdown files.</p></section></main>`);
  const story = selectStory(page, [{ onPage: true }]);
  assert.equal(story.primary.heading, 'Publish your documentation');
  assert.equal(story.secondary, undefined);
  assert.throws(() => selectStory({ ...page, features: page.features.slice(0, 1) }, [{ onPage: true }]), /Not enough product evidence/);
});

test('does not use OG-only visual evidence without two distinct feature sections', () => {
  const page = inspect('<title>Sample</title><h1>Organize your project files</h1><p>Keep all shared project files in a common location.</p><section><h2>Browse earlier revisions</h2><p>View every revision of a shared project file.</p></section>');
  assert.throws(() => selectStory(page, [{ onPage: false }]), /Not enough product evidence/);
});

test('keeps Chinese site copy and selects a soundtrack using locale-aware evidence', () => {
  const page = inspect(`<html lang="zh-CN"><title>静页</title><main><h1>适合专注写作的私人笔记工具</h1><p>用清晰的文档界面记录每天的灵感，同时把分散的想法整理成一篇完整的笔记。</p><section><h2>整理分散的长文草稿</h2><p>可以把同一个主题下的长文草稿移入单独的文件夹，方便在下次打开时继续写作。</p></section></main></html>`);
  const story = selectStory(page, [{ onPage: true }]);
  assert.equal(story.language, 'zh');
  assert.equal(story.music, 'chill');
  assert.match(story.caption, /笔记工具。/);
  assert.match(story.caption, /长文草稿/);
});

const capturePage = `<title>Clip Lab</title><main><h1>Capture your screen</h1>
  <p>Capture your screen and microphone together for a walkthrough.</p>
  <section><h2>Capture your screen</h2><p>Record screen activity and microphone audio together in one pass.</p></section>
  <section><h2>Adjust color grading</h2><p>Use color wheels to tune shadows and highlights in the editor.</p></section>
  <a href="/colors">Explore color grading</a><img src="/colors.png" alt="Clip Lab editor preview with color wheels"></main>`;

test('suppresses unrelated illustrations, supplementary features, CTA and duplicate scene titles', () => {
  const page = inspect(capturePage.replace('<h1>Capture your screen</h1>', '<h1>Clip Lab features</h1>')
    .replace('Capture your screen and microphone together for a walkthrough.', 'Clip Lab is an application for desktop creators.'));
  const story = selectStory(page, [{ ...page.assets[0], onPage: true }]);
  assert.equal(story.primary.heading, 'Capture your screen');
  assert.equal(story.hook, 'Capture your screen');
  assert.equal(story.bodyHeading, '');
  assert.deepEqual(story.images, []);
  assert.equal(story.secondary, undefined);
  assert.equal(story.action, '');
});

test('uses only a corroborating image, a related tutorial and an aligned CTA', () => {
  const page = inspect(capturePage.replace('<h1>Capture your screen</h1>', '<h1>Screen and audio capture</h1>').replace('</main>', `
    <section><h2>Learn screen capture</h2><p>Watch tutorials to record your screen and microphone with separate tracks.</p></section>
    <img src="/capture.png" alt="Screen and microphone capture controls">
    <a href="/capture/demo">Explore screen recording</a></main>`));
  const story = selectStory(page, page.assets);
  assert.equal(story.primary.heading, 'Capture your screen');
  assert.equal(story.bodyHeading, 'Capture your screen');
  assert.equal(story.secondary.heading, 'Learn screen capture');
  assert.equal(story.action, 'Explore screen recording');
  assert.deepEqual(story.images.map(({ alt }) => alt), ['Screen and microphone capture controls']);
});

test('common editing actions do not link features that operate on different things', () => {
  const page = inspect(`<title>Track Desk</title><main><h1>Edit podcast audio online</h1><p>Arrange voice tracks for a podcast episode without changing the original audio.</p>
    <section><h2>Organize voice tracks</h2><p>Create, copy, move, drag and drop voice tracks.</p></section>
    <section><h2>Manage scripts</h2><p>Create, copy, move, drag and drop scripts in a separate workspace.</p></section></main>`);
  const story = selectStory(page, [{ onPage: true, alt: 'Copy and move scripts' }, { onPage: true, alt: 'Arrange voice tracks' }]);
  assert.equal(story.primary.heading, 'Organize voice tracks');
  assert.equal(story.secondary, undefined);
  assert.deepEqual(story.images.map(({ alt }) => alt), ['Arrange voice tracks']);
});

test('recognizes described list items and independent prose, but does not turn slogans into features', () => {
  const page = inspect(`<title>声轨</title><main><h1>适合创作者的在线音频编辑器</h1>
    <p>在共享工程中录制语音和环境音，随时回放并对比不同版本。</p>
    <ul><li><strong>隔离左右声道</strong><p>把左右声道拆成独立轨道，方便分别调整不同来源的录音。</p></li>
      <li><i></i>音量对齐</li><li>简单高效</li><li>精确</li><li><a href="/">查看更多功能</a></li></ul>
    <p>可对多个录音片段做音量对齐<br>让不同设备采集的声音响度保持一致。</p></main>`);
  assert.deepEqual(page.features.map(feature => feature.heading), ['隔离左右声道', '可对多个录音片段做音量对齐']);
  assert.match(page.features[1].detail, /保持一致/);
});

test('extracts inline and embedded CSS only from corroborated product visuals', () => {
  const page = inspect(`<title>Wave Lab</title><style>
    .tracker li > .screen-preview { background: url('/wave-preview.png') center / cover }
    .tracker li > .product-slogan-image { background-image: url('/marketing.png') }
    .missing .screen-preview { background-image: url('/missing.png') }
    .screen-preview::before { background-image: url('/pseudo.png') }
  </style><main><h1>Measure recordings</h1>
    <p>Analyze each audio recording and keep detailed waveform measurements.</p>
    <ul class="tracker"><li><strong>Compare waveform peaks</strong>
      <p>Compare waveform peaks across recordings to find clipped input levels.</p>
      <div class="screen-preview"></div><div class="product-slogan-image"></div>
      <div role="img" aria-label="Compare waveform peaks" style="background-image: url('/inline-preview.png')"></div>
      <div role="img" aria-label="Annual company party" style="background-image: url('/party.png')"></div>
    </li></ul><div role="img" aria-label="Unrelated chart" style="background-image: url('/chart.png')"></div></main>`);
  assert.deepEqual(page.assets.map(asset => new URL(asset.href).pathname).sort(), ['/inline-preview.png', '/wave-preview.png']);
  assert.ok(page.assets.every(asset => asset.onPage && asset.alt === 'Compare waveform peaks'));
});

test('fetches CSS through the bounded public fetcher and keeps the same decoded bitmap gate', async () => {
  const cssUrl = new URL('https://cdn.example.com/styles/product.css');
  const html = Buffer.from(`<title>Wave Lab</title><link rel="stylesheet" href="${cssUrl}"><main>
    <h1>Measure your recordings</h1><p>Analyze each audio recording and keep detailed waveform measurements.</p>
    <ul><li><strong>Compare waveform peaks</strong><p>Compare waveform peaks across recordings to find clipped input levels.</p>
    <div class="screen-preview"></div></li></ul></main>`);
  const stylesheet = Buffer.from(`@import url("https://ignored.example.com/never.css");
    .screen-preview { background-image: url('../img/wave.png') }
    .screen-preview::after { background-image: url('http://127.0.0.1/ignored.png') }`);
  async function run(size) {
    const calls = [];
    const story = collectSite(host.href, async (href, options) => {
      calls.push(href);
      if (href === host.href) return { bytes: html, url: host, contentType: 'text/html;charset=utf-8' };
      if (href === cssUrl.href) {
        assert.deepEqual(options, { maxBytes: 300_000, types: ['text/css'], timeout: 4000 });
        return { bytes: stylesheet, url: cssUrl };
      }
      assert.equal(href, 'https://cdn.example.com/img/wave.png');
      const bytes = await sharp({ create: { width: size, height: size, channels: 3, background: '#002266' } }).png().toBuffer();
      return { bytes, url: new URL(href) };
    });
    if (size === 499) await assert.rejects(story, { code: 'insufficient_evidence' });
    else assert.equal((await story).images[0].alt, 'Compare waveform peaks');
    assert.deepEqual(calls, [host.href, cssUrl.href, 'https://cdn.example.com/img/wave.png']);
  }
  await run(499);
  await run(600);
});

test('does not use an unrelated background to pass a missing visual requirement', async () => {
  const html = Buffer.from(`<title>Wave Lab</title><main>
    <h1>Measure recordings</h1><p>Analyze each audio recording and keep detailed waveform measurements.</p>
    <ul><li><strong>Compare waveform peaks</strong><p>Compare waveform peaks across recordings to find clipped input levels.</p></li>
      <li><strong>Share feedback</strong><p>Share feedback with teammates in a separate project log.</p><div class="screen-preview" style="background: url('/log.png')"></div></li></ul>
    </main>`);
  const calls = [];
  await assert.rejects(collectSite(host.href, async href => {
    calls.push(href);
    return { bytes: html, url: host, contentType: 'text/html;charset=utf-8' };
  }), { code: 'insufficient_evidence' });
  assert.deepEqual(calls, [host.href]);
});

test('classifies page timeout, asset retrieval failure and insufficient evidence without weakening the raster gate', async () => {
  const input = host.href;
  const html = Buffer.from(capturePage.replace('<h1>Capture your screen</h1>', '<h1>Screen and audio capture</h1>'));
  const response = { bytes: html, url: host, contentType: 'text/html; charset=utf-8' };
  const withImage = fn => async href => href === input ? response : fn();
  const image = size => sharp({ create: { width: size, height: size, channels: 3, background: '#004488' } }).png().toBuffer();
  await assert.rejects(collectSite(input, async () => { throw new DOMException('timed out', 'TimeoutError'); }), { code: 'site_timeout' });
  await assert.rejects(collectSite(input, withImage(() => { throw new InputError('request failed', 'fetch_unavailable'); })), { code: 'assets_unavailable' });
  await assert.rejects(collectSite(input, withImage(() => { throw new InputError('SVG', 'unsupported_asset'); })), { code: 'insufficient_evidence' });
  await assert.rejects(collectSite(input, withImage(async () => ({ bytes: await image(200) }))), { code: 'insufficient_evidence' });
  const story = await collectSite(input, withImage(async () => ({ bytes: await image(600) })));
  assert.deepEqual(story.images, []);
  assert.equal(story.primary.heading, 'Capture your screen');
});
