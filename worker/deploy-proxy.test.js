import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';

import worker from './deploy-proxy.js';

const originalFetch = globalThis.fetch;
const teamDomain = 'https://example.cloudflareaccess.com';
const keyId = 'test-key';
let privateKey;
let publicJwk;

const baseEnv = {
  DEPLOY_WEBHOOK_URL: 'https://api.cloudflare.com/deploy-hook',
  TEAM_DOMAIN: teamDomain,
  POLICY_AUD: 'admin-app-audience',
  DEPLOY_ALLOWED_EMAILS: 'admin@example.com',
};

before(async () => {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );

  privateKey = keyPair.privateKey;
  publicJwk = {
    ...await crypto.subtle.exportKey('jwk', keyPair.publicKey),
    alg: 'RS256',
    kid: keyId,
    use: 'sig',
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('rejects requests without a Cloudflare Access assertion before external calls', async () => {
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('fetch should not be called');
  };

  const response = await worker.fetch(deployRequest(), baseEnv, {});

  assert.equal(response.status, 401);
  assert.equal(await response.text(), 'Missing Cloudflare Access assertion');
  assert.equal(fetchCalls, 0);
});

test('rejects a correctly signed token with the wrong audience', async () => {
  const token = await accessToken({ aud: 'another-application' });
  globalThis.fetch = jwksOnlyFetch();

  const response = await worker.fetch(deployRequest(token), baseEnv, {});

  assert.equal(response.status, 401);
  assert.equal(await response.text(), 'Invalid Cloudflare Access assertion');
});

test('rejects an expired Access token', async () => {
  const token = await accessToken({ exp: Math.floor(Date.now() / 1000) - 120 });
  globalThis.fetch = jwksOnlyFetch();

  const response = await worker.fetch(deployRequest(token), baseEnv, {});

  assert.equal(response.status, 401);
});

test('rejects a token whose signed payload was tampered with', async () => {
  const token = await accessToken();
  const [header, , signature] = token.split('.');
  const tamperedPayload = encodeJson({
    aud: baseEnv.POLICY_AUD,
    email: 'admin@example.com',
    exp: Math.floor(Date.now() / 1000) + 300,
    iss: teamDomain,
    sub: 'different-user',
  });
  globalThis.fetch = jwksOnlyFetch();

  const response = await worker.fetch(
    deployRequest(`${header}.${tamperedPayload}.${signature}`),
    baseEnv,
    {}
  );

  assert.equal(response.status, 401);
});

test('rejects an Access user outside the deploy email allowlist', async () => {
  const token = await accessToken({ email: 'other@example.com' });
  globalThis.fetch = jwksOnlyFetch();

  const response = await worker.fetch(deployRequest(token), baseEnv, {});

  assert.equal(response.status, 403);
});

test('rejects cross-origin form posts and missing origins before calling any upstream', async () => {
  const token = await accessToken();
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('Unexpected fetch'); };
  for (const origin of [null, 'https://other.myaiphotoshoot.com', 'null']) {
    const request = new Request('https://admin.myaiphotoshoot.com/api/deploy', {
      method: 'POST',
      headers: {
        'Cf-Access-Jwt-Assertion': token,
        ...(origin ? { Origin: origin } : {}),
      },
      body: new URLSearchParams({ reason: 'Deploy' }),
    });
    assert.equal((await worker.fetch(request, baseEnv)).status, 403);
  }
  assert.equal(calls, 0);
});

test('repeated publications use fresh hook URLs and dispatch their own deployment IDs', async () => {
  const token = await accessToken();
  const hookUrls = [];
  const dispatches = [];
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const env = { ...baseEnv, GITHUB_ACTIONS_TRIGGER_TOKEN: 'workflow-test-token' };
  globalThis.fetch = async (url, init = {}) => {
    if (url === `${teamDomain}/cdn-cgi/access/certs`) {
      return Response.json({ keys: [publicJwk] });
    }
    if (url instanceof URL && url.origin + url.pathname === env.DEPLOY_WEBHOOK_URL) {
      assert.equal(init.method, 'POST');
      assert.equal(init.headers['Cache-Control'], 'no-store');
      assert.ok(url.searchParams.get('attempt'));
      hookUrls.push(url.href);
      return Response.json({ success: true, result: { id: ids[hookUrls.length - 1] } });
    }
    if (String(url).endsWith('/workflows/submit-sitemap.yml/dispatches')) {
      dispatches.push(JSON.parse(init.body));
      return new Response(null, { status: dispatches.length === 1 ? 204 : 200 });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  for (const id of ids) {
    const response = await worker.fetch(deployRequest(token, 'Publish article'), env);
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(result.success, true);
    assert.equal(result.reason, 'Publish article');
    assert.equal(result.searchUpdates.triggered, true);
    assert.deepEqual(dispatches.at(-1), { ref: 'main', inputs: { deployment_id: id } });
  }
  assert.equal(new Set(hookUrls).size, 2);
});

test('hook rejection and accepted rebuilds without IDs never dispatch a search workflow', async () => {
  const token = await accessToken();
  const env = { ...baseEnv, GITHUB_ACTIONS_TRIGGER_TOKEN: 'workflow-test-token' };
  for (const [hookResponse, status] of [
    [new Response(null, { status: 304 }), 502],
    [Response.json({ success: false }), 502],
    [Response.json({ success: true }), 200],
    [new Response(null, { status: 202 }), 200],
  ]) {
    let hookCalls = 0;
    globalThis.fetch = async (url) => {
      if (url === `${teamDomain}/cdn-cgi/access/certs`) return Response.json({ keys: [publicJwk] });
      assert.ok(url instanceof URL && url.origin + url.pathname === env.DEPLOY_WEBHOOK_URL);
      hookCalls++;
      return hookResponse;
    };
    const response = await worker.fetch(deployRequest(token), env);
    assert.equal(response.status, status);
    assert.equal(hookCalls, 1);
    if (status === 200) {
      const result = await response.json();
      assert.equal(result.success, true);
      assert.equal(result.searchUpdates.triggered, false);
      assert.match(result.message, /Search updates skipped/);
    }
  }
});

test('rejects methods other than POST before authentication', async () => {
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('fetch should not be called');
  };

  const response = await worker.fetch(
    new Request('https://admin.myaiphotoshoot.com/api/deploy'),
    baseEnv,
    {}
  );

  assert.equal(response.status, 405);
  assert.equal(fetchCalls, 0);
});

function jwksOnlyFetch() {
  return async (url) => {
    assert.equal(url, `${teamDomain}/cdn-cgi/access/certs`);
    return Response.json({ keys: [publicJwk] });
  };
}

async function accessToken(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = encodeJson({ alg: 'RS256', kid: keyId, typ: 'JWT' });
  const payload = encodeJson({
    aud: baseEnv.POLICY_AUD,
    email: 'admin@example.com',
    exp: now + 300,
    iat: now,
    iss: teamDomain,
    sub: 'access-user-id',
    ...overrides,
  });
  const signedData = new TextEncoder().encode(`${header}.${payload}`);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, signedData);

  return `${header}.${payload}.${base64Url(new Uint8Array(signature))}`;
}

function encodeJson(value) {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * @param {string} [token]
 * @param {string} [reason]
 */
function deployRequest(token, reason = 'Test deploy') {
  const headers = {
    'Content-Type': 'application/json',
    Origin: 'https://admin.myaiphotoshoot.com',
  };
  if (token) {
    headers['Cf-Access-Jwt-Assertion'] = token;
  }

  return new Request('https://admin.myaiphotoshoot.com/api/deploy', {
    method: 'POST',
    headers,
    body: JSON.stringify({ reason }),
  });
}
