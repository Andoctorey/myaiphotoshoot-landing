import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { JSDOM } from 'jsdom';
import { onRequest } from '../functions/index.js';
import { scriptHashes } from '../scripts/apply-csp.js';

test('the precompressed homepage contains the final HTML and its CSP script hashes', async () => {
  const [homepage, compressed] = await Promise.all([
    readFile(new URL('../out/index.html', import.meta.url)),
    readFile(new URL('../out/landing-homepage.html.gz', import.meta.url)),
  ]);
  const decoded = gunzipSync(compressed);
  assert.deepEqual(decoded, homepage);

  const html = decoded.toString('utf8');
  const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/i)?.[1];
  const scriptPolicy = policy?.split('; ').find((directive) => directive.startsWith('script-src '));
  assert.ok(scriptPolicy, 'Expected an exported script-src policy');
  const hashes = scriptHashes(html);
  assert.ok(hashes.length > 0, 'Expected inline scripts in the homepage');
  const allowedSources = new Set(scriptPolicy.split(' '));
  for (const hash of hashes) assert.ok(allowedSources.has(hash), `Missing CSP hash ${hash}`);
});

test('the homepage falls back when the visitor rejects gzip despite Cloudflare offering it', async () => {
  const request = new Request('https://myaiphotoshoot.com/', {
    headers: { 'accept-encoding': 'br, gzip' },
  });
  Object.defineProperty(request, 'cf', { value: { clientAcceptEncoding: '*;q=1, gzip;q=0' } });
  const fallback = new Response('identity');
  const response = await onRequest({ request, next: () => fallback });
  assert.equal(response, fallback);
});

test('both homepage responses preload the hero image referenced by the export', async (t) => {
  const [html, headers] = await Promise.all([
    readFile(new URL('../out/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../out/_headers', import.meta.url), 'utf8'),
  ]);
  const { window } = new JSDOM(html);
  t.after(() => window.close());
  const hero = window.document.head.querySelector('link[rel="preload"][as="image"][fetchpriority="high"]')?.getAttribute('href');
  assert.ok(hero);
  const preload = `<${hero}>; rel=preload; as=image`;
  const homepageHeaders = headers.split(/\n(?=\S)/).find((rule) => rule.startsWith('https://myaiphotoshoot.com/\n'));
  assert.ok(homepageHeaders?.split('\n').includes(`  Link: ${preload}`));

  const request = new Request('https://myaiphotoshoot.com/', { headers: { 'accept-encoding': 'gzip' } });
  const response = await onRequest({
    request,
    env: { ASSETS: { fetch: () => new Response('compressed', { headers: { 'content-type': 'application/gzip' } }) } },
  });
  assert.equal(response.headers.get('link'), preload);
});
