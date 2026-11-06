import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const output = new URL('../out/', import.meta.url);

test('the English preset catalog links through every published page with the site navigation', async () => {
  const sitemap = await readFile(new URL('sitemap.xml', output), 'utf8');
  const publishedPages = sitemap.matchAll(/<loc>https:\/\/myaiphotoshoot\.com(\/ai-presets\/browse\/\d+\/)<\/loc>/g);
  const unvisited = new Set(['/presets/', ...Array.from(publishedPages, (match) => match[1])]);

  let route = '/presets/';
  while (route) {
    assert.ok(unvisited.delete(route), `Unexpected or repeated catalog page: ${route}`);
    const html = await readFile(new URL(`.${route}index.html`, output), 'utf8');
    const page = JSDOM.fragment(html);
    assert.ok(page.querySelector('header nav'), `Missing site navigation on ${route}`);
    assert.ok(page.querySelector('main#main-content'), `Missing skip link target on ${route}`);
    assert.ok(page.querySelector('footer a[href^="https://app.myaiphotoshoot.com/"]'), `Missing app link on ${route}`);
    route = page.querySelector('a[rel~="next"]')?.getAttribute('href');
  }
  assert.deepEqual([...unvisited], [], 'Every published catalog page should be reachable from /presets/');
});
