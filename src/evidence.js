import * as cheerio from 'cheerio';
import sharp from 'sharp';
import { fetchPublic, InputError, publicUrl } from './public-fetch.js';

const htmlTypes = ['text/html', 'application/xhtml+xml'];
const imageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif'];
const clean = value => String(value || '').replace(/[\s\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim();
const boilerplate = /^(?:about(?: us)?|features|products?|resources|pricing|plans|testimonials|reviews|trusted by|customers|faqs?|get started|learn more|read more|contact(?: us)?|sign (?:in|up)|log in|try (?:it|now|for free)|cookies?|features and benefits|关于我们|功能|产品|定价|常见问题|联系我们|开始使用)(?:\b|$)/i;
const rejectedImage = /(?:^|[\W_])(?:icon|icons|logo|avatar|avatars|favicon|tracking|badge|pixel|emoji|background|texture|testimonial|placeholder)(?:$|[\W_])/i;
const label = (value, min, max) => {
  const text = clean(value);
  return text.length >= min && text.length <= max && !/^https?:\/\//i.test(text) ? text : '';
};

function getUrl(value, base) {
  try { return publicUrl(new URL(value, base).href); } catch { return null; }
}

function imageSource($img) {
  const sets = [$img.attr('data-srcset'), $img.attr('srcset'), ...$img.parent('picture').find('source').map((_, el) => el.attribs.srcset).get()];
  const best = sets.filter(Boolean).flatMap(set => set.split(',')).map(entry => entry.trim().split(/\s+/))
    .filter(([src, size]) => src && !src.startsWith('data:') && (parseInt(size) || 900) <= 2000)
    .sort((a, b) => (parseInt(b[1]) || 900) - (parseInt(a[1]) || 900))[0]?.[0];
  return [$img.attr('data-src'), $img.attr('data-lazy-src'), best, $img.attr('src')]
    .find(src => src && !/^(?:data:|blob:|#)/i.test(src));
}

export function inspectPage(bytes, url, contentType = '') {
  const $ = cheerio.loadBuffer(bytes, { encoding: { transportLayerEncodingLabel: /charset\s*=\s*([\w-]+)/i.exec(contentType)?.[1] } });
  const meta = name => $( `meta[property="${name}"], meta[name="${name}"]`).first().attr('content');
  const title = clean($('title').first().text());
  const product = label(meta('og:site_name'), 2, 46) || label(title.split(/\s(?:[|–—·]|-)\s/)[0], 2, 46) || url.hostname.replace(/^www\./, '').split('.')[0];
  const theme = /^#[\da-f]{6}$/i.test(meta('theme-color') || '') ? meta('theme-color') : null;
  $('script, style, template, noscript, [hidden], [aria-hidden=true], dialog').remove();
  const more = $('a[href]').toArray().slice(0, 160).map(el => ({ url: getUrl(el.attribs.href, url), text: clean($(el).text()) }))
    .find(entry => entry.url && entry.url.origin === url.origin && entry.url.pathname !== url.pathname &&
      /^(?:features?|products?|overview|how it works|产品|功能)$/i.test(entry.text) && !entry.url.search)?.url;
  $('nav, footer, aside, form, [role=navigation]').remove();
  const root = $('main, [role=main]').first().length ? $('main, [role=main]').first() : $('body');
  const h1 = root.find('h1').first();
  const headline = label(h1.text(), 5, 110) || label(meta('og:title'), 5, 110) || label(title, 5, 110);
  const nearby = h1.length ? h1.parent().parent().find('p').first().text() : '';
  const intro = [nearby, meta('description'), meta('og:description'), root.find('p').first().text()]
    .map(value => label(value, 24, 185)).find(value => value && !boilerplate.test(value)) || '';
  const features = root.find('h2,h3').toArray().slice(0, 45).flatMap(el => {
    const element = $(el);
    const heading = label(element.text(), 5, 82);
    if (!heading || boilerplate.test(heading)) return [];
    let body = element.next().filter('p').text();
    if (!body) {
      const container = element.parent();
      if (container.find('h2,h3').length === 1) body = container.find('p').first().text();
    }
    const detail = label(clean(body).replace(/\s+(?:learn more|read more|了解更多)[.!。]?$/i, ''), 25, 156);
    if (!detail || /(?:^|\s)(?:cookies?|latest blog|subscribe to|terms of use|privacy policy)(?:\s|$)/i.test(detail)) return [];
    return [{ heading, detail, source: url.origin + url.pathname }];
  });
  const assets = root.find('img').toArray().slice(0, 60).flatMap((el, index) => {
    const alt = label($(el).attr('alt'), 3, 125);
    const source = imageSource($(el));
    const image = source && getUrl(source, url);
    const width = Number(el.attribs.width);
    const height = Number(el.attribs.height);
    if (!image || (width && width < 300) || (height && height < 160) || rejectedImage.test(`${image.pathname} ${alt}`)) return [];
    const semantic = /product|screenshot|dashboard|editor|preview|interface|hero|studio|demo|产品|截图|页面/i.test(`${image.pathname} ${alt}`);
    return [{ href: image.href, alt, signature: image.origin + image.pathname, score: (semantic ? 7 : 0) + (alt ? 4 : 0) + (index < 4 ? 3 : 0), onPage: true }];
  });
  const og = getUrl(meta('og:image') || '', url);
  if (meta('og:image') && og && !rejectedImage.test(og.pathname)) {
    assets.push({ href: og.href, alt: label(meta('og:image:alt'), 3, 125), signature: og.origin + og.pathname, score: 2, onPage: false });
  }
  const lang = clean($('html').attr('lang')).split('-')[0].toLowerCase();
  const links = root.find('a[href]').toArray().slice(0, 50);
  const actions = links.flatMap(el => {
    const text = label($(el).text(), 3, 38);
    const href = getUrl(el.attribs.href, url);
    return href?.origin === url.origin && /^(?:try\b|start\b|get started\b|download\b|explore\b|view demo\b|request (?:a )?demo|开始|试用|下载|免费体验|查看演示)/i.test(text)
      ? [{ text, path: href.pathname }] : [];
  });
  return { product, headline, intro, features, assets, more, lang, actions, theme };
}

const canonical = value => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function distinctFeatures(features, headline, intro) {
  const set = new Set([headline, intro].map(canonical));
  return features.filter(feature => {
    const key = canonical(feature.heading);
    const body = canonical(feature.detail);
    if (!key || !body || set.has(key) || set.has(body) || body === key) return false;
    set.add(key);
    set.add(body);
    return true;
  });
}

function evidenceRole({ heading, detail }) {
  const learningHeading = /^(?:learn\b|how to (?:begin|get started)\b|getting started\b|quick[ -]?start\b|tutorials?\b|documentation\b|help center\b|(?:入门|快速上手|教程|帮助文档))/i;
  const learningResource = /\b(?:documentation|tutorials?|getting[ -]started guides?|user guides?|quick[ -]?start guides?|help center)\b|教程|入门指南|帮助文档/i;
  const learningInstruction = /^(?:(?:install|download|read|watch|follow|open|visit)\b|查看|阅读|按步骤|观看)/i;
  if (learningHeading.test(heading) && learningResource.test(detail)) return 'onboarding';
  if (/^(?:join (?:the|our) community|(?:support|contribute to) (?:the|this|our) project|download and (?:start|get started))(?:\b|$)|^(?:加入社区|贡献项目|下载安装)/i.test(heading) ||
      (learningInstruction.test(detail) && /^(?:start(?: here| now| designing)?[?!]?|ready to start.*|getting started.*)$/i.test(heading))) return 'peripheral';
  const userAction = /^(?:(?:you can|lets you|let users|helps you)\s+)?(?:create|design|edit|build|model|draw|prepare|generate|organize|automate|import|export|track|manage|annotate|publish|share|search|convert|connect|collaborate|visualize|customize|practice|capture|record|sync|compare|transform|produce|centralize)\b|^(?:用.{1,12})?(?:创建|设计|编辑|建模|绘制|生成|整理|自动化|导入|导出|追踪|管理|标记|发布|分享|转换|连接|可视化|练习|截图|录制|同步|对比|制作)/i;
  return userAction.test(detail) || userAction.test(heading) ? 'capability' : 'context';
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
const filler = /^(?:the|for|and|with|your|that|this|from|more|into|what|when|them|will|have|make|create|build|use|using|add|copy|move|drag|drop|delete|remove|select|change|tool|app|product|software|feature|image|screenshot|preview|interface|workspace|editor|video|edit|open|view|learn|explore|download|start|get|online|可以|使用|用户|功能|软件|产品|工具|截图|页面|预览|支持|开始)$/;

function topicMatcher(primary, product) {
  const words = text => [...segmenter.segment(text.toLowerCase().normalize('NFKC'))]
    .filter(({ segment, isWordLike }) => isWordLike && /\p{L}/u.test(segment) && (segment.length >= 3 || /[^\x00-\x7f]/.test(segment)))
    .map(({ segment }) => segment.replace(/([a-z]{3,})ies$/, '$1y').replace(/([a-z]{4,})ing$/, '$1').replace(/([a-z]{3,}[^sui])s$/, '$1'));
  const brand = new Set(words(product));
  const terms = text => new Set(words(text).filter(word => !brand.has(word) && !filler.test(word)));
  const heading = terms(primary.heading);
  const detail = terms(primary.detail);
  const relevant = new Set([...heading, ...detail]);
  return text => {
    const hits = [...terms(text)].filter(word => relevant.has(word));
    return hits.length >= 2 || hits.some(word => heading.has(word) && detail.has(word));
  };
}

function repeatsCopy(a, b) {
  const [short, long] = [canonical(a), canonical(b)].sort((a, b) => a.length - b.length);
  return Boolean(short && long.includes(short) && short.length >= 0.65 * long.length);
}

function closingAction(page, supports) {
  const specific = page.actions.find(({ text }) => supports(text));
  if (specific) return specific.text;
  const general = page.actions.find(({ text, path }) => {
    if (!/^\/(?:downloads?|demo|try|get-started|signup|sign-up)(?:\.[a-z]+)?\/?$/i.test(path)) return false;
    return /^(?:download|try|start|get started|view demo|request (?:a )?demo|下载|开始|试用|免费体验|查看演示)$/i.test(text) ||
      /^(?:download|try|start|下载|试用)\s*/i.test(text) && canonical(text.replace(/^(?:download|try|start|下载|试用)\s*/i, '')) === canonical(page.product);
  });
  return general?.text || '';
}

const insufficientError = () => new InputError('Not enough product evidence: use a public product page with a clear description, a distinct feature, and a usable product image.', 'insufficient_evidence');

function rankProductEvidence(page) {
  const features = distinctFeatures(page.features, page.headline, page.intro);
  const matchWords = text => new Set((text.toLowerCase().match(/[a-z\d]{4,}|\p{Script=Han}{2}/gu) || [])
    .filter(word => !/^(?:with|your|that|this|from|more|into|what|when|them|will|have)$/.test(word)));
  const focus = matchWords(`${page.headline} ${page.intro}`);
  const relevance = feature => [...matchWords(`${feature.heading} ${feature.detail}`)].filter(word => focus.has(word)).length;
  const candidates = features.map(feature => ({ feature, role: evidenceRole(feature), relevance: relevance(feature) }))
    .sort((a, b) => b.relevance - a.relevance);
  const productEvidence = [...candidates.filter(item => item.role === 'capability'), ...candidates.filter(item => item.role === 'context')];
  return { candidates, productEvidence };
}

export function selectStory(page, images) {
  const { candidates, productEvidence } = rankProductEvidence(page);
  const [lead] = productEvidence;
  if (!page.headline || !page.intro || !lead || !images.length ||
      (!images.some(image => image.onPage) && productEvidence.length < 2)) throw insufficientError();
  const primary = lead.feature;
  const supports = topicMatcher(primary, page.product);
  const secondary = [
    ...(lead.role === 'capability' ? candidates.filter(item => item.role === 'onboarding') : []),
    ...productEvidence.slice(1),
  ].map(item => item.feature).find(({ heading, detail }) => supports(`${heading} ${detail}`) &&
    !repeatsCopy(primary.heading, heading) && !repeatsCopy(primary.detail, detail));
  const signal = [page.headline, page.intro, primary.heading, primary.detail].join(' ');
  const music = /\b(?:low.latency|real.time|developers?|terminal|runtime|deploy|throughput|code|automation|automate|observability|alerting|monitoring)\b|开发者|实时|部署|自动化/i.test(signal) ? 'driving' :
    /\b(?:calm|focus|mindful|meditation|relax|slow|quiet|journal|interior|portfolio)\b|专注|冥想|放松|静心|生活方式/i.test(signal) ? 'chill' : 'upbeat';
  const language = /[\u3040-\u30ff]/.test(signal) ? 'ja' : /[\uac00-\ud7af]/.test(signal) ? 'ko' : /\p{Script=Han}/u.test(signal) ? 'zh' : page.lang || 'en';
  const domain = page.source;
  const headline = page.headline;
  const fragments = /\b(?:and|for|with|by|from|to)\s*$/i.test(headline);
  const shallow = language === 'en' && headline.split(/\s+/).length < 4 &&
    !/\b(?:app|tool|editor|engine|notes|design|tracker|search|platform|manager|browser|studio)\b/i.test(headline);
  const useIntro = !headline || fragments || shallow || headline.toLowerCase() === page.product.toLowerCase();
  const opening = useIntro ? page.intro : headline;
  const hook = opening.length <= 100 && !boilerplate.test(opening) && supports(opening) && !repeatsCopy(opening, primary.detail)
    ? opening : primary.heading;
  const bodyHeading = repeatsCopy(hook, primary.heading) ? '' : primary.heading;
  const captionLine = value => /[.!?。！？]$/.test(value) ? value : value + (['zh', 'ja'].includes(language) ? '。' : '.');
  const caption = [captionLine(hook), captionLine(primary.detail), domain].join('\n') + '\n';
  return { product: page.product, hook, bodyHeading, primary, secondary, language, domain,
    action: closingAction(page, supports), music, theme: page.theme, caption, images: images.filter(image => supports(image.alt || '')) };
}

export async function collectSite(input, fetchPage = fetchPublic) {
  const first = publicUrl(input);
  first.search = '';
  let pageResponse;
  try {
    pageResponse = await fetchPage(first.href, { maxBytes: 2_000_000, types: htmlTypes });
  } catch (error) {
    if (['AbortError', 'TimeoutError'].includes(error.name) || error.code === 'ETIMEDOUT') {
      throw new InputError('The product page fetch timed out. Try again or use another public URL.', 'site_timeout');
    }
    throw new InputError('The product page could not be fetched as supported public HTML.', 'site_unavailable');
  }
  const page = inspectPage(pageResponse.bytes, pageResponse.url, pageResponse.contentType);
  page.source = pageResponse.url.origin + pageResponse.url.pathname;
  if ((page.features.length < 2 || page.assets.filter(image => image.onPage).length < 2) && page.more) {
    try {
      const extra = await fetchPage(page.more.href, { maxBytes: 1_500_000, types: htmlTypes, timeout: 6000 });
      if (extra.url.origin === pageResponse.url.origin) {
        const detail = inspectPage(extra.bytes, extra.url, extra.contentType);
        page.features.push(...detail.features);
        page.assets.push(...detail.assets);
      }
    } catch { /* The original page may already carry sufficient evidence. */ }
  }
  const { productEvidence } = rankProductEvidence(page);
  if (!page.assets.length || !page.headline || !page.intro || !productEvidence.length) throw insufficientError();
  const supports = topicMatcher(productEvidence[0].feature, page.product);
  const images = [];
  let unavailable = false;
  const unique = new Set();
  const candidates = page.assets.sort((a, b) => b.score - a.score).slice(0, 8)
    .sort((a, b) => Number(supports(b.alt)) - Number(supports(a.alt)));
  for (const candidate of candidates) {
    if (unique.has(candidate.signature)) continue;
    unique.add(candidate.signature);
    let file;
    try {
      file = await fetchPage(candidate.href, { maxBytes: 5_000_000, types: imageTypes, timeout: 4500 });
    } catch (error) {
      if (error.code !== 'unsupported_asset') unavailable = true;
      continue;
    }
    try {
      const image = sharp(file.bytes, { limitInputPixels: 12_000_000 });
      const { width, height, format } = await image.metadata();
      if (!['jpeg', 'png', 'webp', 'gif', 'heif'].includes(format) || width < 500 || height < 280 || width / height > 4) continue;
      const normalized = await image.autoOrient().resize({ width: 1250, height: 800, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#f1f2f3' }).jpeg({ quality: 84 }).toBuffer({ resolveWithObject: true });
      if (images.some(previous => previous.bytes.equals(normalized.data))) continue;
      images.push({ bytes: normalized.data, width: normalized.info.width, height: normalized.info.height, onPage: candidate.onPage, alt: candidate.alt });
      if (images.length >= 2) break;
    } catch { /* The downloaded bytes are not a usable bitmap. */ }
  }
  if (unavailable && (!images.length || (!images.some(image => image.onPage) && productEvidence.length < 2))) {
    throw new InputError('Image candidates were found, but the needed assets could not be downloaded. Try again or use another public product page.', 'assets_unavailable');
  }
  return selectStory(page, images);
}
