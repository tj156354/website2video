import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

export class InputError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

export function publicUrl(input) {
  if (typeof input !== 'string' || input.length > 2048) throw new InputError('Enter a public product page URL.');
  let url;
  try { url = new URL(input); } catch { throw new InputError('Enter a complete URL starting with https:// or http://.'); }
  const host = url.hostname;
  if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password ||
      !/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(host) ||
      isIP(host) || /(?:^|\.)(?:localhost|local|internal|test|invalid|home|lan|onion)$/i.test(host)) {
    throw new InputError('Only public HTTP(S) domains on standard ports are supported.');
  }
  url.hash = '';
  return url;
}

const v6Global = ipaddr.parseCIDR('2000::/3');
const v6Excluded = ['2001::/23', '2002::/16', '2001:db8::/32', '3fff::/20'].map(ipaddr.parseCIDR);

export function isPublicAddress(address) {
  try {
    const ip = ipaddr.process(address);
    if (ip.range() !== 'unicast') return false;
    return ip.kind() === 'ipv4' || (ip.match(v6Global) && !v6Excluded.some(range => ip.match(range)));
  } catch { return false; }
}

function abortable(promise, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

function request(url, address, signal, maxBytes, types) {
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = transport.request(url, {
      agent: false,
      autoSelectFamily: false,
      lookup: (_host, _options, callback) => callback(null, address.address, address.family),
      signal,
      headers: { 'User-Agent': 'Website2Video/0.1', Accept: types.join(', '), 'Accept-Encoding': 'identity' },
    }, res => {
      const type = (res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const encoding = res.headers['content-encoding'];
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        resolve({ redirect: res.headers.location });
        res.destroy();
      } else if (res.statusCode !== 200 || !types.includes(type) ||
          (encoding && encoding.toLowerCase() !== 'identity') || Number(res.headers['content-length']) > maxBytes) {
        const code = res.statusCode !== 200 || (encoding && encoding.toLowerCase() !== 'identity') ? 'fetch_unavailable' : 'unsupported_asset';
        reject(new InputError('The page or asset is unavailable, unsupported, or too large.', code));
        res.destroy();
      } else {
        const chunks = [];
        let size = 0;
        res.on('error', reject);
        res.on('data', chunk => {
          size += chunk.length;
          if (size > maxBytes) {
            res.destroy(new InputError('The page or asset is too large.', 'unsupported_asset'));
          } else chunks.push(chunk);
        });
        res.on('end', () => resolve({ bytes: Buffer.concat(chunks), contentType: res.headers['content-type'] }));
      }
    });
    req.on('error', reject);
    req.end();
  });
}

export async function fetchPublic(input, { maxBytes, types, timeout = 8000 }) {
  let url = publicUrl(input);
  const deadline = AbortSignal.timeout(timeout);
  for (let hop = 0; hop <= 3; hop++) {
    const addresses = await abortable(dns.lookup(url.hostname, { all: true, order: 'ipv4first' }), deadline);
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
      throw new InputError('The domain does not resolve exclusively to public addresses.');
    }
    const result = await request(url, addresses[0], deadline, maxBytes, types);
    if (!result.redirect) return { ...result, url };
    url = publicUrl(new URL(result.redirect, url).href);
  }
  throw new InputError('The site redirected too many times.');
}
