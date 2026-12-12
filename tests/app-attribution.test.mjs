import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const source = await readFile(new URL('../src/lib/analytics.ts', import.meta.url), { encoding: 'utf8' });
const compiled = ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
}).outputText;
const handoffSource = await readFile(new URL('../src/lib/landing-handoff.ts', import.meta.url), { encoding: 'utf8' });
const handoffCompiled = ts.transpileModule(handoffSource, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
}).outputText;
const appLinksSource = await readFile(new URL('../src/lib/app-links.ts', import.meta.url), { encoding: 'utf8' });
const appLinks = vm.createContext({ exports: {}, URL, URLSearchParams });
vm.runInContext(ts.transpileModule(appLinksSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, appLinks);
const homepageAnalyticsSource = await readFile(new URL('../src/lib/homepage-analytics.ts', import.meta.url), { encoding: 'utf8' });
const homepageAnalyticsCompiled = ts.transpileModule(homepageAnalyticsSource, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
}).outputText;

function memoryStorage() {
  const storage = new Map();
  return {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key),
  };
}

function landing(search = '', consent = 'rejected', Element) {
  const window = Object.assign(new EventTarget(), {
    location: {search, origin: 'https://myaiphotoshoot.com', pathname: '/presets/anime/'},
    localStorage: memoryStorage(),
    sessionStorage: memoryStorage(),
  });
  if (consent !== null) window.localStorage.setItem('consent_choice', consent);
  const handoffContext = vm.createContext({window, exports: {}, URL, URLSearchParams, setTimeout, clearTimeout, Event});
  vm.runInContext(handoffCompiled, handoffContext);
  const context = vm.createContext({window, exports: {}, URL, URLSearchParams, Element,
    require: name => name === './app-links' ? appLinks.exports : handoffContext.exports});
  vm.runInContext(compiled, context);
  return {window, ...context.exports, ...handoffContext.exports};
}

test('Google Ads landing click survives navigation into the Android install referrer', () => {
  const app = landing('?gclid=google-click&utm_source=google&utm_medium=cpc&utm_campaign=anime&email=private');
  app.captureCurrentAttribution();
  app.window.location.search = '';
  const url = new URL(app.withCurrentAttribution('https://play.google.com/store/apps/details?id=com.myaiphotoshoot'));
  const referrer = new URLSearchParams(url.searchParams.get('referrer'));
  assert.equal(referrer.get('gclid'), 'google-click');
  assert.equal(referrer.get('utm_campaign'), 'anime');
  assert.equal(referrer.get('utm_medium'), 'cpc');
  assert.equal(url.searchParams.get('id'), 'com.myaiphotoshoot');
  assert.equal(url.toString().includes('private'), false);
});

test('preset assignments and mask genders survive repeated attribution without copying unrelated referrer data', () => {
  const app = landing(`?gclid=click&utm_campaign=${'x'.repeat(800)}`);
  const assignment = '12345678-1234-4123-8123-123456789abc';
  const mask = '87654321-4321-4321-8321-cba987654321';
  for (const destination of [
    appLinks.exports.buildPresetGooglePlayUrl(`https://app.myaiphotoshoot.com/#preset/anime~${assignment}`),
    appLinks.exports.buildMaskGooglePlayUrl(mask, 'male'),
  ]) {
    const input = new URL(destination);
    const expected = new URLSearchParams(input.searchParams.get('referrer'));
    const referrer = new URLSearchParams(expected);
    referrer.set('email', 'private');
    referrer.set('ga_handoff', 'stale-identity');
    input.searchParams.set('referrer', referrer.toString());
    const once = app.withCurrentAttribution(input.href);
    const twice = app.withCurrentAttribution(once);
    const actual = new URLSearchParams(new URL(twice).searchParams.get('referrer'));
    for (const [key, value] of expected) assert.equal(actual.get(key), value);
    assert.equal(actual.get('gclid'), 'click');
    assert.equal(actual.has('utm_campaign'), false);
    assert.equal(actual.has('email'), false);
    assert.equal(actual.has('ga_handoff'), false);
    assert.ok(actual.toString().length <= 512);
    assert.equal(twice, once);
  }
});

test('ambiguous, malformed and foreign install selections are dropped while attribution remains usable', () => {
  const app = landing('?gclid=click');
  const mask = '87654321-4321-4321-8321-cba987654321';
  for (const value of [
    'preset=anime&preset=other', 'preset=anime~invalid', 'preset=anime%2Fother',
    `preset=anime&mask=${mask}`, `mask=${mask}&gender=other`, `mask=${mask}&gender=male&gender=female`,
    'mask=all&gender=male', 'mask=not-a-mask', `preset=anime&gender=male`,
  ]) {
    const input = new URL('https://play.google.com/store/apps/details?id=com.myaiphotoshoot');
    input.searchParams.set('referrer', value);
    const referrer = new URLSearchParams(new URL(app.withCurrentAttribution(input.href)).searchParams.get('referrer'));
    assert.equal(referrer.has('preset'), false, value);
    assert.equal(referrer.has('mask'), false, value);
    assert.equal(referrer.has('gender'), false, value);
    assert.equal(referrer.get('gclid'), 'click');
  }
  for (const input of [
    'https://play.google.com/store/apps/details?id=other.app&referrer=preset%3Danime',
    'http://play.google.com/store/apps/details?id=com.myaiphotoshoot&referrer=preset%3Danime',
    'https://play.google.com/store/apps/details?id=com.myaiphotoshoot&referrer=preset%3Danime&referrer=preset%3Dother',
  ]) {
    const referrer = new URLSearchParams(new URL(app.withCurrentAttribution(input)).searchParams.get('referrer'));
    assert.equal(referrer.has('preset'), false, input);
  }
});

test('consented browser identity survives native links and Play installation without leaking to the App Store', async () => {
  const app = landing('?gclid=click&utm_campaign=anime', 'accepted');
  app.window.gtag = (_command, _id, field, callback) => callback(field === 'client_id' ? '12345678.87654321' : Math.floor(Date.now() / 1000));
  await app.prepareLandingHandoff('G-test');
  const native = new URL(app.withCurrentAttribution('https://app.myaiphotoshoot.com/open/preset/anime/'));
  assert.match(native.searchParams.get('ga_handoff'), /^1~12345678\.87654321~/);
  assert.equal(native.searchParams.get('landing_path'), '/presets/anime/');
  const mask = '87654321-4321-4321-8321-cba987654321';
  const nativeMask = new URL(app.withCurrentAttribution(appLinks.exports.buildMaskNativeAppUrl(mask, 'en', 'male')));
  assert.equal(nativeMask.searchParams.get('ga_handoff'), native.searchParams.get('ga_handoff'));
  assert.equal(nativeMask.searchParams.get('gender'), 'male');
  const selectedPreset = 'anime~12345678-1234-4123-8123-123456789abc';
  const installUrl = new URL(appLinks.exports.buildPresetGooglePlayUrl(`https://app.myaiphotoshoot.com/#preset/${selectedPreset}`));
  installUrl.searchParams.set('ga_handoff', 'previous-identity');
  const play = new URL(app.withCurrentAttribution(installUrl.href));
  const selectedReferrer = new URLSearchParams(play.searchParams.get('referrer'));
  assert.equal(selectedReferrer.get('ga_handoff'), native.searchParams.get('ga_handoff'));
  assert.equal(selectedReferrer.get('preset'), selectedPreset);
  assert.equal(play.searchParams.has('ga_handoff'), false);
  assert.equal(new URL(app.withCurrentAttribution('https://apps.apple.com/app/id6744860178')).searchParams.has('ga_handoff'), false);
  app.window.localStorage.getItem = () => 'rejected';
  assert.equal(new URL(app.withCurrentAttribution(native.href)).searchParams.has('ga_handoff'), false);
  const revoked = new URLSearchParams(new URL(app.withCurrentAttribution(play.href)).searchParams.get('referrer'));
  assert.equal(revoked.has('ga_handoff'), false);
  assert.equal(revoked.get('preset'), selectedPreset);
});

test('denied consent never reads or forwards the browser identity', async () => {
  const app = landing('?utm_source=google');
  app.window.gtag = () => { throw new Error('Analytics identity must not be read'); };
  await app.prepareLandingHandoff('G-test');
  assert.equal(new URL(app.withCurrentAttribution('https://app.myaiphotoshoot.com/open/preset/anime/')).searchParams.has('ga_handoff'), false);
});

test('handoff has priority over optional campaign tags and stays on trusted HTTPS destinations', async () => {
  const app = landing(`?gclid=click&utm_campaign=${'x'.repeat(400)}`, 'accepted');
  app.window.gtag = (_command, _id, field, callback) => callback(field === 'client_id' ? '12345678.87654321' : Math.floor(Date.now() / 1000));
  await app.prepareLandingHandoff('G-test');
  const play = new URL(app.withCurrentAttribution('https://play.google.com/store/apps/details?id=com.myaiphotoshoot'));
  const referrer = new URLSearchParams(play.searchParams.get('referrer'));
  assert.equal(referrer.get('gclid'), 'click');
  assert.ok(referrer.get('ga_handoff'));
  assert.ok(referrer.toString().length <= 512);
  for (const destination of ['http://app.myaiphotoshoot.com/open/preset/anime/',
    'https://app.myaiphotoshoot.com/open/photo/', 'https://app.myaiphotoshoot.com/support/',
    'https://myaiphotoshoot.com/presets/anime/', 'https://www.myaiphotoshoot.com/',
    'https://example.com/', 'https://play.google.com/store/apps/details?id=another.app']) {
    const stale = new URL(destination);
    stale.searchParams.set('ga_handoff', 'previous-identity');
    assert.equal(app.withCurrentAttribution(stale.href).includes('ga_handoff'), false, destination);
  }
});

test('visitors keep the original landing page when navigating with or without campaign tags', () => {
  for (const search of ['', '?gclid=click&utm_source=google&utm_campaign=anime']) {
    const app = landing(search);
    app.captureCurrentAttribution();
    app.window.location.pathname = '/presets/another/';
    const native = new URL(app.withCurrentAttribution('https://app.myaiphotoshoot.com/open/preset/anime/'));
    assert.equal(native.searchParams.get('landing_path'), '/presets/anime/');
  }
});

test('a new ad click replaces the previous landing attribution', () => {
  const app = landing('?gclid=first&utm_campaign=anime');
  app.captureCurrentAttribution();
  app.window.location.search = '?gclid=second&utm_campaign=anime';
  app.window.location.pathname = '/presets/another/';
  const native = new URL(app.withCurrentAttribution('https://app.myaiphotoshoot.com/open/preset/anime/'));
  assert.equal(native.searchParams.get('gclid'), 'second');
  assert.equal(native.searchParams.get('landing_path'), '/presets/another/');
});

test('an unavailable Google tag cannot leave handoff preparation pending indefinitely', async () => {
  const app = landing('', 'accepted');
  app.window.gtag = () => {};
  await app.prepareLandingHandoff('G-test');
  assert.equal(app.readLandingHandoff(), null);
});

async function loadComponent(name, app, document, dependencies) {
  const source = await readFile(new URL(`../src/components/${name}.tsx`, import.meta.url), { encoding: 'utf8' });
  const compiled = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX},
  }).outputText;
  const context = vm.createContext({
    window: app.window, localStorage: app.window.localStorage, document, Event, exports: {},
    require: name => dependencies[name],
  });
  vm.runInContext(compiled, context);
  return context.exports.default;
}

async function mountGoogleAnalytics(app) {
  const effects = [];
  let script;
  const document = Object.assign(new EventTarget(), {
    title: 'Anime portraits',
    getElementById: () => script,
    createElement: () => new EventTarget(),
    head: {appendChild: element => { script = element; }},
  });
  const GoogleAnalytics = await loadComponent('GoogleAnalytics', app, document, {
    react: {useEffect: effect => effects.push(effect)},
    'react/jsx-runtime': {jsx: () => null},
    'next/navigation': {},
    '@/lib/analytics': app,
    '@/lib/landing-handoff': app,
  });
  GoogleAnalytics({measurementId: 'G-test'});
  const cleanups = effects.map(effect => effect());
  return { document, script, cleanup: () => cleanups.forEach(cleanup => cleanup?.()) };
}

test('a slow Google script still prepares the browser identity when it finishes loading', {timeout: 2_000}, async () => {
  const app = landing('', 'accepted');
  const { script, cleanup } = await mountGoogleAnalytics(app);
  try {
    await app.prepareLandingHandoff('G-test');
    assert.equal(app.readLandingHandoff(), null);
    app.window.gtag = (_command, _id, field, callback) => callback(field === 'client_id' ? '12345678.87654321' : Math.floor(Date.now() / 1000));
    const identityReady = once(app.window, app.LANDING_HANDOFF_UPDATED);
    script.dispatchEvent(new Event('load'));
    await identityReady;
    const native = new URL(app.withCurrentAttribution('https://app.myaiphotoshoot.com/open/preset/anime/'));
    assert.match(native.searchParams.get('ga_handoff'), /^1~12345678\.87654321~/);
  } finally {
    cleanup();
  }
});

test('the consent banner updates the loaded tag before handoff listeners handle either choice', {timeout: 2_000}, async (t) => {
  const app = landing('', null);
  const { document, cleanup } = await mountGoogleAnalytics(app);
  t.after(cleanup);
  let granted = false;
  app.window.gtag = (command, action, field, callback) => {
    if (command === 'consent' && action === 'update') granted = field.analytics_storage === 'granted';
    if (command === 'get') {
      const value = field === 'client_id' ? '12345678.87654321' : Math.floor(Date.now() / 1000);
      callback(granted ? value : undefined);
    }
  };
  const buttons = new Map();
  const consentAtNotification = [];
  const homepageAnalyticsConsent = [];
  app.window.addEventListener('consent-choice-changed', () => consentAtNotification.push(granted));
  const render = (type, props) => {
    if (type === 'button') buttons.set(props.children, props.onClick);
    return null;
  };
  const ConsentBanner = await loadComponent('ConsentBanner', app, document, {
    react: {useState: () => [true, () => {}], useEffect: () => {}},
    'react/jsx-runtime': {jsx: render, jsxs: render},
    'next/navigation': {usePathname: () => '/'},
    '@/lib/analytics': app,
    '@/lib/homepage-analytics': { updateHomepageAnalyticsConsent: choice => homepageAnalyticsConsent.push(choice) },
  });
  ConsentBanner();
  const handoffReady = once(app.window, app.LANDING_HANDOFF_UPDATED);
  buttons.get('Accept all')();
  assert.deepEqual(consentAtNotification, [true], 'Acceptance must reach the tag before listeners request IDs');
  await handoffReady;
  const native = 'https://app.myaiphotoshoot.com/open/preset/anime/';
  const accepted = new URL(app.withCurrentAttribution(native));
  assert.match(accepted.searchParams.get('ga_handoff') ?? '', /^1~12345678\.87654321~/);
  buttons.get('Reject optional')();
  assert.deepEqual(consentAtNotification, [true, false], 'Rejection must reach the tag before listeners clear the handoff');
  assert.deepEqual(homepageAnalyticsConsent, ['accepted', 'rejected']);
  assert.equal(new URL(app.withCurrentAttribution(accepted.href)).searchParams.has('ga_handoff'), false);
});

function homepageAnalytics(t, url) {
  const dom = new JSDOM('', { url });
  t.after(() => dom.window.close());
  const { window } = dom;
  window.performance.getEntriesByType = () => [{ name: url }];
  const context = vm.createContext({ window, document: window.document, URL, exports: {} });
  vm.runInContext(homepageAnalyticsCompiled, context);
  return {
    window,
    updateConsent: context.exports.updateHomepageAnalyticsConsent,
    stop: context.exports.stopHomepageAnalytics,
  };
}

test('the Cloudflare beacon stays off before consent and on a rejected homepage', (t) => {
  const { window, updateConsent } = homepageAnalytics(t, 'https://myaiphotoshoot.com/');
  assert.equal(window.document.scripts.length, 0);

  window.localStorage.setItem('consent_choice', 'rejected');
  updateConsent('rejected');
  // A late decision from the country lookup cannot override a newer rejection.
  updateConsent('outside-consent-region');
  assert.equal(window.document.scripts.length, 0);
  assert.equal(window.__cfBeacon, undefined);
});

test('the beacon stops reporting when the visitor leaves the homepage document for Presets', (t) => {
  const { window, updateConsent, stop } = homepageAnalytics(t, 'https://myaiphotoshoot.com/?utm_source=test');
  updateConsent('outside-consent-region');
  updateConsent('outside-consent-region');
  assert.equal(window.document.scripts.length, 1);
  assert.equal(window.document.scripts[0].type, 'module');
  assert.equal(window.document.scripts[0].src, 'https://static.cloudflareinsights.com/beacon.min.js');
  assert.equal(window.__cfBeacon.spa, false);

  window.history.pushState({}, '', '/presets/');
  assert.equal(window.__cfBeacon, undefined, 'a report during the route transition must already be blocked');
  stop();
  window.history.pushState({}, '', '/');
  assert.equal(window.__cfBeacon, undefined, 'going back must not report timings from the shared document');
});

test('the beacon stops reporting after rejection in another tab', (t) => {
  const { window, updateConsent } = homepageAnalytics(t, 'https://myaiphotoshoot.com/');
  updateConsent('outside-consent-region');
  assert.ok(window.__cfBeacon);
  window.localStorage.setItem('consent_choice', 'rejected');
  assert.equal(window.__cfBeacon, undefined);
});

test('clearing required acceptance disables delayed homepage reports', (t) => {
  const { window, updateConsent } = homepageAnalytics(t, 'https://myaiphotoshoot.com/');
  window.localStorage.setItem('consent_choice', 'accepted');
  updateConsent('accepted');
  assert.ok(window.__cfBeacon);

  window.localStorage.removeItem('consent_choice');
  assert.equal(window.__cfBeacon, undefined);
});

test('the beacon only starts in a document originally loaded at the canonical homepage', (t) => {
  for (const url of ['https://myaiphotoshoot.com/presets/', 'https://myaiphotoshoot.com/fr/',
    'https://myaiphotoshoot-landing2.pages.dev/']) {
    const { window, updateConsent } = homepageAnalytics(t, url);
    updateConsent('outside-consent-region');
    window.history.pushState({}, '', '/');
    updateConsent('outside-consent-region');
    assert.equal(window.document.scripts.length, 0, url);
  }
});

test('consent revocation during identity loading cannot publish a late handoff', async () => {
  const app = landing('', 'accepted');
  const callbacks = [];
  app.window.gtag = (_command, _id, _field, callback) => callbacks.push(callback);
  const pending = app.prepareLandingHandoff('G-test');
  app.window.localStorage.getItem = () => 'rejected';
  callbacks[0]('12345678.87654321');
  callbacks[1](Math.floor(Date.now() / 1000));
  await pending;
  assert.equal(app.readLandingHandoff(), null);
});

test('long optional tags do not erase the click ID needed for purchase attribution', () => {
  const app = landing(`?gclid=google-click&utm_campaign=${'x'.repeat(800)}&utm_source=google`);
  const url = new URL(app.withCurrentAttribution('https://play.google.com/store/apps/details?id=com.myaiphotoshoot'));
  const referrer = new URLSearchParams(url.searchParams.get('referrer'));
  assert.equal(referrer.get('gclid'), 'google-click');
  assert.equal(referrer.get('utm_source'), 'google');
  assert.equal(referrer.has('utm_campaign'), false);
  assert.ok(referrer.toString().length <= 512);
});

test('outbound preset URLs retain Google braid parameters and their destination', () => {
  const app = landing('?gbraid=braid-value&utm_campaign=anime');
  for (const destination of [
    'https://myaiphotoshoot.com/presets/what-anime-character-do-i-look-like/',
    'https://app.myaiphotoshoot.com/#preset/what-anime-character-do-i-look-like',
  ]) {
    const url = new URL(app.withCurrentAttribution(destination));
    assert.equal(url.searchParams.get('gbraid'), 'braid-value');
    assert.equal(url.searchParams.get('utm_campaign'), 'anime');
    assert.equal(url.hash, new URL(destination).hash);
    assert.equal(url.pathname, new URL(destination).pathname);
  }
});

test('a new campaign replaces an already decorated web CTA without losing destination parameters', () => {
  const app = landing('?gclid=first&utm_source=google');
  const destination = 'https://app.myaiphotoshoot.com/?lang=ja&tab=portrait#preset/anime';
  const old = app.withCurrentAttribution(destination);
  app.window.location.search = '?gbraid=second';
  const updated = new URL(app.withCurrentAttribution(old));
  assert.equal(updated.searchParams.has('gclid'), false);
  assert.equal(updated.searchParams.has('utm_source'), false);
  assert.equal(updated.searchParams.get('gbraid'), 'second');
  assert.equal(updated.searchParams.get('lang'), 'ja');
  assert.equal(updated.searchParams.get('tab'), 'portrait');
  assert.equal(updated.hash, '#preset/anime');
  assert.equal(app.withCurrentAttribution(updated.href), updated.href);

  const organic = landing();
  const explicit = new URL(organic.withCurrentAttribution(destination.replace('lang=ja', 'utm_source=article&lang=ja')));
  assert.equal(explicit.searchParams.get('utm_source'), 'article');
});

test('a web CTA keeps its selection and campaign but omits browser identity on click and context menu', async (t) => {
  const dom = new JSDOM('<a><span>Open</span></a>', { url: 'https://myaiphotoshoot.com' });
  t.after(() => dom.window.close());
  const { document, Element, MouseEvent } = dom.window;
  const anchor = document.querySelector('a');
  const target = anchor.firstElementChild;
  const app = landing('?gclid=first&utm_source=google', 'accepted', Element);
  app.window.gtag = (_command, _id, field, callback) => callback(field === 'client_id' ? '12345678.87654321' : Math.floor(Date.now() / 1000));
  await app.prepareLandingHandoff('G-test');
  assert.ok(app.readLandingHandoff(), 'exercise a consented visitor with a valid handoff');
  const stop = app.prepareWebAppLinksOnInteraction(document);
  const gestureOnChild = (type) => {
    target.addEventListener(type, (event) => { event.preventDefault(); event.stopPropagation(); }, { once: true });
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    return new URL(anchor.href);
  };
  const appOrigin = 'https://app.myaiphotoshoot.com';
  const id = '12345678-1234-4123-8123-123456789abc';
  for (const [gesture, hash] of [
    ['click', `#preset/anime~${id}`],
    ['pointerdown', `#masks/${id}/gender/female`],
    ['auxclick', `#generate/${id}`],
    ['contextmenu', '#masks'],
  ]) {
    anchor.href = `${appOrigin}/?lang=ja&ga_handoff=stale-token${hash}`;
    const url = gestureOnChild(gesture);
    assert.equal(url.hash, hash);
    assert.equal(url.searchParams.get('gclid'), 'first');
    assert.equal(url.searchParams.get('utm_source'), 'google');
    assert.equal(url.searchParams.get('landing_path'), '/presets/anime/');
    assert.equal(url.searchParams.get('lang'), 'ja');
    assert.equal(url.searchParams.has('ga_handoff'), false);
  }

  app.window.localStorage.getItem = () => 'rejected';
  app.window.location.search = '?gbraid=second';
  const updated = gestureOnChild('click');
  assert.equal(updated.searchParams.has('ga_handoff'), false);
  assert.equal(updated.searchParams.has('gclid'), false);
  assert.equal(updated.searchParams.get('gbraid'), 'second');
  assert.equal(updated.hash, '#masks');
  for (const url of ['https://example.com/#preset/anime', `${appOrigin}/open/photo/`]) {
    anchor.href = url;
    gestureOnChild('click');
    assert.equal(anchor.href, url);
  }
  stop();
  anchor.href = `${appOrigin}/#ideas`;
  assert.equal(gestureOnChild('click').search, '');
});
