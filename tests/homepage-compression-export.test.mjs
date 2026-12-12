import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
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
