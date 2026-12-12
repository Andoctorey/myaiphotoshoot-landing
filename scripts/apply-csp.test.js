const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  applyCsp,
  applyCspToFiles,
  buildPolicy,
  getApiOrigin,
  scriptHashes,
} = require('./apply-csp');

test('hashes each distinct inline script and injects CSP before page content', () => {
  const html = '<html lang="en"><head><script>alert(1)</script></head><body><script>alert(1)</script><script>ok()</script></body></html>';
  const hashes = scriptHashes(html);
  const result = applyCsp(html, 'https://api.example.com');

  assert.equal(hashes.length, 2);
  assert.equal(result.hashCount, 2);
  assert.match(result.html, /^<html lang="en"><head><meta http-equiv="Content-Security-Policy"/);
  for (const hash of hashes) {
    assert.equal(result.html.includes(hash), true);
  }
});

test('policy blocks arbitrary inline scripts and allows analytics endpoints', () => {
  const policy = buildPolicy('https://api.example.com', ["'sha256-test'"]);

  assert.doesNotMatch(policy, /script-src[^;]*'unsafe-inline'/);
  assert.match(policy, /script-src 'self' 'sha256-test'/);
  assert.match(policy, /media-src 'self' https:\/\/system-images\.b-cdn\.net[ ;]/);
  assert.match(policy, /https:\/\/\*\.google-analytics\.com/);
  assert.match(policy, /https:\/\/\*\.analytics\.google\.com/);
  assert.match(policy, /https:\/\/analytics\.google\.com/);
  assert.match(policy, /https:\/\/\*\.googletagmanager\.com/);
  assert.match(policy, /https:\/\/www\.google\.com/);
  assert.match(policy, /connect-src[^;]*https:\/\/analytics-ipv6\.tiktokw\.us/);
  assert.doesNotMatch(policy, /https:\/\/\*\.tiktokw\.us/);
  assert.match(policy, /https:\/\/static\.cloudflareinsights\.com/);
  assert.match(policy, /https:\/\/cloudflareinsights\.com/);
});

test('adds only the configured HTTPS CDN origin alongside existing preset video assets', (t) => {
  const previousCdn = process.env.BUNNY_SYSTEM_IMAGES_CDN_URL;
  t.after(() => {
    if (previousCdn === undefined) delete process.env.BUNNY_SYSTEM_IMAGES_CDN_URL;
    else process.env.BUNNY_SYSTEM_IMAGES_CDN_URL = previousCdn;
  });
  process.env.BUNNY_SYSTEM_IMAGES_CDN_URL = 'https://media.example.test/assets/';
  assert.match(buildPolicy('https://api.example.com', []),
    /media-src 'self' https:\/\/system-images\.b-cdn\.net https:\/\/media\.example\.test;/);

  for (const invalidCdn of ['http://media.example.test', 'https://*.example.test', 'https://me@media.example.test']) {
    process.env.BUNNY_SYSTEM_IMAGES_CDN_URL = invalidCdn;
    assert.throws(() => buildPolicy('https://api.example.com', []), /BUNNY_SYSTEM_IMAGES_CDN_URL/);
  }
});

test('rejects non-HTTPS API URLs', () => {
  assert.throws(
    () => getApiOrigin('http://api.example.com/functions/v1'),
    /must use HTTPS/,
  );
});

test('static HTML is protected while the sitemap can be compressed', () => {
  const headers = fs.readFileSync(path.join(__dirname, '../public/_headers'), 'utf8');
  const rules = headers.split(/\n(?=\S)/);
  const defaults = rules.filter(rule => rule.startsWith('/*\n'));

  assert.equal(defaults.length, 1);
  assert.match(defaults[0], /^ {2}X-Frame-Options: DENY$/m);
  assert.match(defaults[0], /^ {2}Content-Security-Policy: [^\n]*frame-ancestors 'none'/m);
  assert.match(defaults[0], /^ {2}Cache-Control: [^\n]*\bno-transform\b/m);

  const sitemap = rules.find(rule => rule.startsWith('/sitemap.xml\n')) ?? '';
  assert.match(sitemap, /^ {2}! Cache-Control\n {2}Cache-Control: /m);
  assert.doesNotMatch(sitemap, /\bno-transform\b/);
});

test('specific Landing cache policies replace the default and fingerprinted assets win over extensions', () => {
  const headers = fs.readFileSync(path.join(__dirname, '../public/_headers'), 'utf8');
  const rules = headers.split(/\n(?=\S)/);
  for (const rule of rules) {
    const [pattern] = rule.split('\n', 1);
    if (pattern.startsWith('/') && pattern !== '/*' && /^ {2}Cache-Control:/m.test(rule)) {
      assert.match(rule, /^ {2}! Cache-Control\n {2}Cache-Control: /m, pattern);
    }
  }

  const fingerprinted = rules.findIndex(rule => rule.startsWith('/_next/static/*\n'));
  for (const extension of ['jpg', 'png', 'svg']) {
    const byExtension = rules.findIndex(rule => rule.startsWith(`/*.${extension}\n`));
    assert.ok(byExtension >= 0 && fingerprinted > byExtension, `Fingerprint policy must follow *.${extension}`);
  }
  assert.match(rules[fingerprinted], /^ {2}Cache-Control: public, max-age=31536000, immutable$/m);
});

test('processes exported HTML across workers and reports aggregate progress', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-csp-test-'));
  const filePaths = Array.from({ length: 6 }, (_value, index) => {
    const filePath = path.join(tempDir, `page-${index}.html`);
    fs.writeFileSync(
      filePath,
      `<html lang="en"><head><script>shared()</script></head><body><script>page(${index})</script></body></html>`,
    );
    return filePath;
  });
  const progress = [];

  try {
    const result = await applyCspToFiles(filePaths, 'https://api.example.com', {
      workerCount: 2,
      onProgress: (completed, total) => progress.push([completed, total]),
    });

    assert.deepEqual(result, { fileCount: 6, hashCount: 12 });
    assert.deepEqual(progress.at(-1), [6, 6]);
    for (const filePath of filePaths) {
      assert.match(
        fs.readFileSync(filePath, 'utf8'),
        /<meta http-equiv="Content-Security-Policy"/,
      );
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
