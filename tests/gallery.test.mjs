import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import ts from 'typescript';

const dom = new JSDOM();
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
after(() => {
  dom.window.close();
  delete globalThis.window;
  delete globalThis.document;
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});
const { createRoot } = await import('react-dom/client');
const messages = JSON.parse(readFileSync(new URL('../messages/de/index.json', import.meta.url), 'utf8'));

function loadModule(path, dependencies) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } });
  const exports = {};
  new Function('exports', 'require', outputText)(exports, name => dependencies[name]);
  return exports;
}

const Gallery = loadModule('../src/components/features/Gallery.tsx', {
  react: React,
  'react/jsx-runtime': jsxRuntime,
  '@/lib/utils': { useLocale: () => 'de', useTranslations: namespace => key => messages[namespace][key] },
  '@/lib/env': { env: { SUPABASE_FUNCTIONS_URL: 'https://offline.invalid' } },
  '@/lib/homepage-gallery': loadModule('../src/lib/homepage-gallery.ts', {}),
  '@/components/features/PhotoCard': { default: props => React.createElement('a', { href: props.linkHref }, props.alt) },
}).default;

async function mountGallery(t, preview = false) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', url => {
    const response = Promise.withResolvers();
    requests.push({ url: new URL(url), resolve: response.resolve });
    return response.promise;
  });
  const container = document.createElement('div');
  const root = createRoot(container);
  t.after(() => React.act(() => root.unmount()));
  await React.act(() => root.render(React.createElement(Gallery, { preview })));
  return {
    container,
    clickButton(label) {
      const button = container.querySelector(`button[aria-label="${label}"]`);
      assert.ok(button, `missing button: ${label}`);
      return React.act(() => button.click());
    },
    async respond(page, data, status = 200) {
      const request = requests.shift();
      assert.equal(request?.url.searchParams.get('page'), String(page));
      await React.act(async () => request.resolve(Response.json(data, { status })));
    },
  };
}

for (const preview of [true, false]) {
  test(`${preview ? 'homepage preview' : 'public gallery'} announces an empty first page only after it loads`, async t => {
    const gallery = await mountGallery(t, preview);
    const status = gallery.container.querySelector('[role="status"]');
    assert.ok(status);
    assert.equal(status.textContent, '');
    assert.ok(gallery.container.querySelector('li:not([hidden], [hidden] *)'));

    await gallery.respond(1, []);
    assert.equal(gallery.container.querySelector('[role="status"]'), status);
    assert.equal(status.textContent, messages.gallery.empty);
    assert.equal(gallery.container.querySelector('ul:not([hidden], [hidden] *)'), null);
    assert.equal(gallery.container.querySelector('[role="alert"]'), null);
  });
}

test('a failed request shows an error until a retry confirms that the first page is empty', async t => {
  const gallery = await mountGallery(t);
  await gallery.respond(1, {}, 503);
  assert.ok(gallery.container.querySelector('[role="alert"]'));
  assert.ok(!gallery.container.textContent.includes(messages.gallery.empty));
  await gallery.clickButton(messages.gallery.tryAgain);
  await gallery.respond(1, []);
  assert.equal(gallery.container.querySelector('[role="status"]').textContent, messages.gallery.empty);
});

test('an empty next page ends pagination and keeps the loaded photos', async t => {
  const gallery = await mountGallery(t);
  const photos = Array.from({ length: 20 }, (_, index) => ({
    id: String(index), public_url: `https://offline.invalid/${index}`, prompt: `Photo ${index}`,
  }));
  await gallery.respond(1, photos);
  const links = () => [...gallery.container.querySelectorAll('li a')].map(link => link.href);
  const firstPage = links();
  assert.equal(firstPage.length, photos.length);
  await gallery.clickButton(messages.gallery.loadMore);
  await gallery.respond(2, []);
  assert.deepEqual(links(), firstPage);
  assert.equal(gallery.container.querySelector('button'), null);
  assert.ok(!gallery.container.textContent.includes(messages.gallery.empty));
});
