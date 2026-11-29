import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputRoot = path.join(projectRoot, 'out');

test('the static export omits gallery snapshots and visit-specific random sessions', async () => {
  const localeCodes = (await readdir(path.join(projectRoot, 'messages'), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const homepageBases = [
    path.join(outputRoot, 'index'),
    ...localeCodes.map((locale) => path.join(outputRoot, locale, 'index')),
  ];

  for (const homepageBase of homepageBases) {
    const htmlPath = `${homepageBase}.html`;
    const rscPath = `${homepageBase}.txt`;
    const [html, rsc] = await Promise.all([
      readFile(htmlPath, { encoding: 'utf8' }),
      readFile(rscPath, { encoding: 'utf8' }),
    ]);
    const relativeHtmlPath = path.relative(projectRoot, htmlPath);
    const relativeRscPath = path.relative(projectRoot, rscPath);

    assert.doesNotMatch(
      html,
      /(?:"prompt"|\\"prompt\\"|&quot;prompt&quot;)\s*:/,
      `${relativeHtmlPath} contains a serialized full prompt field`,
    );

    assert.doesNotMatch(
      rsc,
      /"(?:prompt|promptSummary|public_url|publicUrl|asOf)"\s*:/,
      `${relativeRscPath} contains gallery data or a build-time gallery session`,
    );
    const snapshot = path.join(path.dirname(homepageBase), 'gallery-data');
    await assert.rejects(access(snapshot), { code: 'ENOENT' }, `${snapshot} must not be public`);
  }
});

test('the production export copies llms.txt without adding robots directives', async () => {
  const [source, exported] = await Promise.all([
    readFile(path.join(projectRoot, 'public', 'llms.txt'), { encoding: 'utf8' }),
    readFile(path.join(outputRoot, 'llms.txt'), { encoding: 'utf8' }),
  ]);

  assert.equal(exported, source);

  const robots = await readFile(path.join(outputRoot, 'robots.txt'), { encoding: 'utf8' });
  assert.doesNotMatch(robots, /llms\.txt/i);
});

test('the production export keeps photo pages noindex and publishes the image sitemap', async () => {
  const [
    photoHtml,
    imageSitemap,
    regularSitemap,
    robots,
    redirects,
    routesSource,
    headers,
  ] = await Promise.all([
    readFile(path.join(outputRoot, 'photo', 'index.html'), { encoding: 'utf8' }),
    readFile(path.join(outputRoot, 'image-sitemap.xml'), { encoding: 'utf8' }),
    readFile(path.join(outputRoot, 'sitemap.xml'), { encoding: 'utf8' }),
    readFile(path.join(outputRoot, 'robots.txt'), { encoding: 'utf8' }),
    readFile(path.join(outputRoot, '_redirects'), { encoding: 'utf8' }),
    readFile(path.join(outputRoot, '_routes.json'), { encoding: 'utf8' }),
    readFile(path.join(outputRoot, '_headers'), { encoding: 'utf8' }),
  ]);
  const routes = JSON.parse(routesSource);
  const imageCount = (imageSitemap.match(/<image:image>/g) ?? []).length;

  assert.match(photoHtml, /<meta name="robots" content="noindex, follow"\/>/);
  assert.match(redirects, /^\/photo\/\* \/photo\/ 200$/m);
  assert.equal(routes.include.includes('/photo'), false);
  assert.equal(routes.include.includes('/photo/*'), false);
  assert.equal(routes.include.includes('/image-sitemap.xml'), false);

  assert.match(
    imageSitemap,
    /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset [^>]*xmlns:image="http:\/\/www\.google\.com\/schemas\/sitemap-image\/1\.1"/,
  );
  assert.match(imageSitemap, /<loc>https:\/\/myaiphotoshoot\.com\/gallery\/<\/loc>/);
  assert.ok(imageCount > 0 && imageCount <= 1000, `invalid image sitemap count: ${imageCount}`);
  assert.doesNotMatch(regularSitemap, /<loc>https:\/\/myaiphotoshoot\.com\/photo\//);
  assert.match(robots, /^Sitemap: https:\/\/myaiphotoshoot\.com\/image-sitemap\.xml$/m);
  assert.doesNotMatch(robots, /^Disallow: \/photo/m);
  assert.match(headers, /^\/image-sitemap\.xml[\s\S]*?Content-Type: application\/xml; charset=utf-8/m);
  assert.doesNotMatch(headers, /^\/photo(?:\/\*)?$/m);
});

test('every exported preset catalog entry has a matching static detail page', async () => {
  const localeCodes = (await readdir(path.join(projectRoot, 'messages'), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const expectedKeys = [
    'created_at',
    'featured_graphics',
    'featured_graphics_alt',
    'has_active_test',
    'has_video_preview',
    'id',
    'name',
    'output_type',
    'slug',
  ];

  for (const locale of localeCodes) {
    const catalogPath = path.join(outputRoot, 'preset-catalog', locale);
    const catalog = JSON.parse(await readFile(catalogPath, { encoding: 'utf8' }));
    assert.ok(catalog.length > 0, `${locale} preset catalog is empty`);
    const catalogSlugs = catalog.map((preset) => preset.slug).sort();
    const localizedPresetsRoot = path.join(outputRoot, locale, 'presets');
    const exportedSlugs = (await readdir(localizedPresetsRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    assert.deepEqual(exportedSlugs, catalogSlugs, `${locale} preset inventory drifted`);

    for (const preset of catalog) {
      assert.deepEqual(Object.keys(preset).sort(), expectedKeys);
      assert.equal(typeof preset.has_active_test, 'boolean');
      assert.equal(typeof preset.has_video_preview, 'boolean');
      assert.ok(['photo', 'gif', 'video'].includes(preset.output_type));
      const localizedDetailPath = path.join(
        outputRoot,
        locale,
        'presets',
        preset.slug,
        'index.html',
      );
      const detail = await readFile(localizedDetailPath, { encoding: 'utf8' });
      assert.equal(/<video\b/.test(detail), preset.has_video_preview, `${locale}/${preset.slug} video preview differs from its catalog card`);
      if (locale === 'en') {
        await readFile(path.join(outputRoot, 'presets', preset.slug, 'index.html'), { encoding: 'utf8' });
      }
    }

    if (locale === 'en') {
      const rootExportedSlugs = (await readdir(path.join(outputRoot, 'presets'), { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      assert.deepEqual(rootExportedSlugs, catalogSlugs, 'root English preset inventory drifted');
    }
  }

  const headers = await readFile(path.join(outputRoot, '_headers'), { encoding: 'utf8' });
  assert.match(headers, /^\/preset-catalog\/\*[\s\S]*?X-Robots-Tag: noindex, follow/m);
});
