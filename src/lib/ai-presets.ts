import type { Metadata } from 'next';
import { defaultLocale, locales } from '@/i18n/request';
import {
  AI_PRESET_REVALIDATE_SECONDS,
  readAiPresetBuildSnapshot,
  storeAiPresetBuildSnapshot,
} from '@/lib/ai-preset-build-cache';
import {
  AI_PRESETS_PAGE_SIZE,
  type AiPresetsPage,
} from '@/lib/ai-presets-shared';
import type { AiPresetCatalogEntry } from '@/lib/ai-preset-catalog';
import { CREDIT_USD_REFERENCE_VALUE } from '@/lib/pricing';
import { presetVideoOrigins } from '@/lib/preset-video-origins.cjs';
import { postPublicSupabaseRpc } from '@/lib/public-supabase';
import { buildAlternates, canonicalUrl, ogAlternateLocales, ogLocaleFromAppLocale } from '@/lib/seo';
import { isAiPresetOutputType, type AiPreset, type AiPresetFaq, type AiPresetSeoSection } from '@/types/ai-preset';

export { AI_PRESETS_PAGE_SIZE, aiPresetsPagePath } from '@/lib/ai-presets-shared';
export type { AiPresetsPage } from '@/lib/ai-presets-shared';
const AI_PRESETS_MAX_PAGE_SIZE = 100;
export const AI_PRESETS_INDEX_TITLE = 'AI Photo Presets | My AI Photoshoot';
export const AI_PRESETS_INDEX_DESCRIPTION =
  'Browse quick AI photo presets for fun looks and shareable photo transformations.';

export function buildPresetAppUrl(slug: string): string {
  return `https://app.myaiphotoshoot.com/#preset/${encodeURIComponent(slug)}`;
}

function emptyAiPresetsPage(page: number, pageSize: number): AiPresetsPage {
  return {
    presets: [],
    totalCount: 0,
    page,
    pageSize,
    totalPages: 1,
    hasPreviousPage: page > 1,
    hasNextPage: false,
  };
}

function isAiPresetRow(item: unknown): item is AiPreset {
  if (!item || typeof item !== 'object') return false;
  const record = item as Record<string, unknown>;
  return typeof record.id === 'string'
    && typeof record.slug === 'string'
    && typeof record.name === 'string'
    && (record.output_type === undefined || isAiPresetOutputType(record.output_type));
}

function normalizePositiveInteger(value: number, fallback: number): number {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

async function readAiPresetsPageFromBuildSnapshot(
  locale: string,
  page: number,
  pageSize: number,
): Promise<AiPresetsPage | null> {
  if (process.env.NODE_ENV !== 'production') return null;

  const presets = await readAiPresetBuildSnapshot(locale);
  if (!presets) return null;

  const normalizedPage = normalizePositiveInteger(page, 1);
  const normalizedPageSize = Math.min(
    normalizePositiveInteger(pageSize, AI_PRESETS_PAGE_SIZE),
    AI_PRESETS_MAX_PAGE_SIZE,
  );
  const totalCount = presets.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / normalizedPageSize));
  const offset = (normalizedPage - 1) * normalizedPageSize;
  return {
    presets: presets.slice(offset, offset + normalizedPageSize),
    totalCount,
    page: normalizedPage,
    pageSize: normalizedPageSize,
    totalPages,
    hasPreviousPage: normalizedPage > 1,
    hasNextPage: normalizedPage < totalPages,
  };
}

async function postAiPresetsRpc(body: Record<string, unknown>): Promise<Response> {
  // Test flags belong to the same deployment snapshot as the routes. Starting or
  // ending a test requires a landing rebuild to refresh first-visit placeholders.
  return postPublicSupabaseRpc('list_ai_presets_for_landing', body, AI_PRESET_REVALIDATE_SECONDS);
}

async function postAiPresetLookupRpc(slug: string, locale: string): Promise<Response> {
  const args = { p_slug: slug, p_locale: locale };
  const response = await postPublicSupabaseRpc('get_ai_preset_page_for_landing', args, AI_PRESET_REVALIDATE_SECONDS);
  if (response.status === 404) {
    return postPublicSupabaseRpc('get_ai_preset_page', args, AI_PRESET_REVALIDATE_SECONDS);
  }
  return response;
}

async function postAiPresetPriceLookupRpc(
  slug: string,
  locale: string,
  includeInputPhotoCapability = true,
): Promise<Response> {
  return postPublicSupabaseRpc('get_ai_preset', {
    p_identifier: slug,
    p_locale: locale,
    ...(includeInputPhotoCapability ? { p_max_input_photos: 14 } : {}),
  }, AI_PRESET_REVALIDATE_SECONDS);
}

async function fetchAiPresetCreditCost(
  slug: string,
  locale: string,
  expectedPreset: Pick<AiPreset, 'id' | 'slug'>,
): Promise<number> {
  let response = await postAiPresetPriceLookupRpc(slug, locale);
  if (!response.ok) {
    response = await postAiPresetPriceLookupRpc(slug, locale, false);
  }
  if (!response.ok) {
    throw new Error(`Preset price lookup RPC returned ${response.status}.`);
  }
  const data: unknown = await response.json();
  if (!Array.isArray(data) || data.length !== 1) {
    throw new Error('Preset price lookup RPC response was not a single preset.');
  }
  const pricedPreset = data[0];
  if (
    !isAiPresetRow(pricedPreset)
    || pricedPreset.id !== expectedPreset.id
    || pricedPreset.slug !== expectedPreset.slug
  ) {
    throw new Error('Preset price lookup RPC returned a different preset.');
  }
  const costCredits = normalizeCreditCost(pricedPreset.cost_credits);
  if (costCredits === null) {
    throw new Error('Preset price lookup RPC response omitted cost_credits.');
  }
  return costCredits;
}

async function fetchAiPresetsPageInternal(
  locale: string,
  page: number,
  pageSize: number,
  strict: boolean,
): Promise<AiPresetsPage> {
  const normalizedPage = normalizePositiveInteger(page, 1);
  const normalizedPageSize = Math.min(normalizePositiveInteger(pageSize, AI_PRESETS_PAGE_SIZE), AI_PRESETS_MAX_PAGE_SIZE);
  const offset = (normalizedPage - 1) * normalizedPageSize;

  try {
    const res = await postAiPresetsRpc({
      p_locale: locale,
      p_limit: normalizedPageSize,
      p_offset: offset,
      p_max_input_photos: 14,
    });
    if (!res.ok) {
      const hint = res.status === 404 ? ' Apply the landing preset test flags migration before building.' : '';
      throw new Error(`Landing preset RPC returned ${res.status}.${hint}`);
    }

    const data: unknown = await res.json();
    if (!Array.isArray(data)) {
      throw new Error('Preset RPC response was not an array.');
    }
    if (strict && data.some((item) => {
      if (!isAiPresetRow(item)) return true;
      return !item.id.trim() || !item.slug.trim() || !item.name.trim();
    })) {
      throw new Error('Preset RPC response contained an invalid route record.');
    }
    if (strict && data.some((item) => typeof item.has_active_test !== 'boolean')) {
      throw new Error('Landing preset RPC response omitted valid test flags.');
    }

    const presets = data.filter(isAiPresetRow).map(normalizeAiPreset);
    if (strict && normalizedPage === 1 && presets.length === 0) {
      throw new Error('Preset RPC response contained no published presets.');
    }
    if (normalizedPage > 1 && presets.length === 0) {
      const firstPage = await fetchAiPresetsPageInternal(locale, 1, normalizedPageSize, strict);
      if (strict && normalizedPage <= firstPage.totalPages) {
        throw new Error(`Preset RPC returned an empty page ${normalizedPage} of ${firstPage.totalPages}.`);
      }
      return {
        ...firstPage,
        presets: [],
        page: normalizedPage,
        hasPreviousPage: true,
        hasNextPage: false,
      };
    }

    const reportedTotalCount = presets[0]?.total_count;
    const hasValidReportedTotalCount = typeof reportedTotalCount === 'number'
      && Number.isInteger(reportedTotalCount)
      && reportedTotalCount >= offset + presets.length;
    if (strict && (
      !hasValidReportedTotalCount
      || presets.some((preset) => preset.total_count !== reportedTotalCount)
    )) {
      throw new Error('Paginated preset RPC response contained an invalid or inconsistent total_count.');
    }

    const totalCount = hasValidReportedTotalCount
      ? reportedTotalCount
      : normalizedPage === 1
        ? presets.length
        : offset + presets.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / normalizedPageSize));

    return {
      presets,
      totalCount,
      page: normalizedPage,
      pageSize: normalizedPageSize,
      totalPages,
      hasPreviousPage: normalizedPage > 1,
      hasNextPage: normalizedPage < totalPages,
    };
  } catch (error) {
    if (strict) {
      throw new Error(`Failed to fetch AI presets for locale "${locale}", page ${normalizedPage}.`, {
        cause: error,
      });
    }
    console.error(`Failed to load AI presets for locale "${locale}", page ${normalizedPage}.`, error);
    return emptyAiPresetsPage(normalizedPage, normalizedPageSize);
  }
}

export async function fetchAiPresetsPage(
  locale: string = defaultLocale,
  page: number = 1,
  pageSize: number = AI_PRESETS_PAGE_SIZE,
): Promise<AiPresetsPage> {
  const cached = await readAiPresetsPageFromBuildSnapshot(locale, page, pageSize);
  if (cached) return cached;
  return fetchAiPresetsPageInternal(locale, page, pageSize, false);
}

export async function fetchAiPresetsPageStrict(
  locale: string = defaultLocale,
  page: number = 1,
  pageSize: number = AI_PRESETS_PAGE_SIZE,
): Promise<AiPresetsPage> {
  const cached = await readAiPresetsPageFromBuildSnapshot(locale, page, pageSize);
  if (cached) return cached;
  return fetchAiPresetsPageInternal(locale, page, pageSize, true);
}

async function fetchAiPresetsInternal(locale: string, strict: boolean): Promise<AiPreset[]> {
  const presets: AiPreset[] = [];
  let page = 1;
  let hasNextPage = true;
  let expectedTotalCount: number | null = null;

  while (hasNextPage) {
    const result = await fetchAiPresetsPageInternal(locale, page, AI_PRESETS_MAX_PAGE_SIZE, strict);
    if (page === 1) {
      expectedTotalCount = result.totalCount;
    } else if (strict && result.totalCount !== expectedTotalCount) {
      throw new Error(
        `AI preset total changed from ${expectedTotalCount} to ${result.totalCount} while fetching locale "${locale}".`,
      );
    }
    presets.push(...result.presets);
    hasNextPage = result.hasNextPage && result.presets.length > 0;
    page += 1;
  }

  if (strict && expectedTotalCount !== null && presets.length !== expectedTotalCount) {
    throw new Error(`Expected ${expectedTotalCount} AI presets for locale "${locale}", received ${presets.length}.`);
  }

  return presets;
}

export async function fetchAiPresets(locale: string = defaultLocale): Promise<AiPreset[]> {
  if (process.env.NODE_ENV === 'production') {
    const cached = await readAiPresetBuildSnapshot(locale);
    if (cached) return cached;
  }
  return fetchAiPresetsInternal(locale, false);
}

export async function fetchAiPresetsStrict(locale: string = defaultLocale): Promise<AiPreset[]> {
  if (process.env.NODE_ENV === 'production') {
    const cached = await readAiPresetBuildSnapshot(locale);
    if (cached) return cached;
  }
  return fetchAiPresetsInternal(locale, true);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function normalizeSeoSections(value: unknown): AiPresetSeoSection[] | null {
  if (!Array.isArray(value)) return null;
  const sections = value
    .map((section) => {
      if (!section || typeof section !== 'object') return null;
      const record = section as Record<string, unknown>;
      if (typeof record.heading !== 'string' || !isStringArray(record.body)) return null;
      const body = record.body.map((text) => text.trim()).filter(Boolean);
      return record.heading.trim() && body.length
        ? { heading: record.heading.trim(), body }
        : null;
    })
    .filter((section): section is AiPresetSeoSection => Boolean(section));
  return sections.length ? sections : null;
}

function normalizeFaqs(value: unknown): AiPresetFaq[] | null {
  if (!Array.isArray(value)) return null;
  const faqs = value
    .map((faq) => {
      if (!faq || typeof faq !== 'object') return null;
      const record = faq as Record<string, unknown>;
      const q = typeof record.q === 'string' ? record.q.trim() : '';
      const a = typeof record.a === 'string' ? record.a.trim() : '';
      return q && a ? { q, a } : null;
    })
    .filter((faq): faq is AiPresetFaq => Boolean(faq));
  return faqs.length ? faqs : null;
}

function normalizeCost(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.round(value * 100) / 100;
  }
  if (typeof value === 'string') {
    if (!value.trim()) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) / 100 : null;
  }
  return null;
}

function normalizeCreditCost(value: unknown): number | null {
  const normalized = typeof value === 'string' && value.trim()
    ? Number(value)
    : value;
  return typeof normalized === 'number'
    && Number.isSafeInteger(normalized)
    && normalized > 0
    ? normalized
    : null;
}

function deriveCreditCostFromUsd(costUsd: number | null): number | null {
  if (costUsd === null || costUsd <= 0) return null;
  return normalizeCreditCost(Math.ceil(costUsd / CREDIT_USD_REFERENCE_VALUE));
}

function normalizePresetMediaUrl(value: unknown, extension: RegExp): string | null {
  if (typeof value !== 'string') return null;
  const url = URL.parse(value);
  return url?.protocol === 'https:'
    && !url.username && !url.password
    && extension.test(url.pathname)
    && presetVideoOrigins().includes(url.origin)
    ? url.href : null;
}

export function normalizeAiPreset(preset: AiPreset): AiPreset {
  const cost = normalizeCost(preset.cost);
  return {
    ...preset,
    output_type: preset.output_type ?? 'photo',
    video_preview_url: preset.output_type === 'video' ? normalizePresetMediaUrl(preset.video_preview_url, /\.mp4$/i) : null,
    featured_example_input_url: normalizePresetMediaUrl(preset.featured_example_input_url, /\.(?:jpe?g|png|webp)$/i),
    cost,
    cost_credits: normalizeCreditCost(preset.cost_credits)
      ?? deriveCreditCostFromUsd(cost),
    min_input_photos: normalizePositiveInteger(
      typeof preset.min_input_photos === 'number' ? preset.min_input_photos : 1,
      1,
    ),
    max_input_photos: normalizePositiveInteger(
      typeof preset.max_input_photos === 'number' ? preset.max_input_photos : 1,
      1,
    ),
    seo_sections: normalizeSeoSections(preset.seo_sections),
    faqs: normalizeFaqs(preset.faqs),
  };
}

const pendingBuildSnapshots = new Map<string, Promise<Map<string, AiPreset[]>>>();

async function prepareAiPresetBuildSnapshots(
  requestedLocales: readonly string[],
): Promise<Map<string, AiPreset[]>> {
  const snapshotLocales = Array.from(new Set(requestedLocales));
  const requestKey = snapshotLocales.slice().sort().join(',');
  const pending = pendingBuildSnapshots.get(requestKey);
  if (pending) return pending;

  const request = (async () => {
    const entries: Array<readonly [string, AiPreset[]]> = [];
    for (const locale of snapshotLocales) {
      entries.push([locale, await fetchAiPresetsInternal(locale, true)] as const);
    }
    const snapshots = new Map(entries);
    const defaultPresets = snapshots.get(defaultLocale);
    if (!defaultPresets) {
      throw new Error(`AI preset build snapshot omitted the default locale "${defaultLocale}".`);
    }

    const defaultSlugs = new Set(defaultPresets.map((preset) => preset.slug));
    for (const [locale, presets] of entries) {
      const localeSlugs = new Set(presets.map((preset) => preset.slug));
      if (
        localeSlugs.size !== defaultSlugs.size
        || Array.from(defaultSlugs).some((slug) => !localeSlugs.has(slug))
      ) {
        throw new Error(`AI preset route inventory for locale "${locale}" does not match English.`);
      }
    }

    const cacheResults = await Promise.all(entries.map(([locale, presets]) => (
      storeAiPresetBuildSnapshot(locale, presets)
    )));
    const reusedCount = cacheResults.filter((result) => result === 'reused').length;
    console.log(
      `Prepared AI preset build snapshots for ${entries.length} locales `
        + `(${reusedCount} reused, ${entries.length - reusedCount} refreshed).`,
    );
    return snapshots;
  })();

  pendingBuildSnapshots.set(requestKey, request);
  void request.catch(() => {
    pendingBuildSnapshots.delete(requestKey);
  });
  return request;
}

export async function fetchAiPreset(slug: string, locale: string): Promise<AiPreset | undefined> {
  if (process.env.NODE_ENV === 'production') {
    const snapshot = await readAiPresetBuildSnapshot(locale);
    if (snapshot) {
      return snapshot.find((preset) => preset.slug === slug);
    }
  }

  try {
    const res = await postAiPresetLookupRpc(slug, locale);
    if (!res.ok) {
      throw new Error(`Preset lookup RPC returned ${res.status}.`);
    }

    const data: unknown = await res.json();
    if (!Array.isArray(data) || data.length > 1) {
      throw new Error('Preset lookup RPC response was not a valid preset array.');
    }

    const preset = data[0];
    if (!preset) return undefined;
    if (
      !isAiPresetRow(preset)
      || !preset.id.trim()
      || preset.slug !== slug
      || !preset.name.trim()
    ) {
      throw new Error('Preset lookup RPC response contained an invalid route record.');
    }
    const normalizedPreset = normalizeAiPreset(preset);
    if (normalizedPreset.cost_credits != null) {
      return normalizedPreset;
    }

    // Keep the legacy lookup for partially deployed or rolled-back environments.
    return {
      ...normalizedPreset,
      cost_credits: await fetchAiPresetCreditCost(slug, locale, normalizedPreset),
    };
  } catch (error) {
    throw new Error(`Failed to fetch AI preset "${slug}" for locale "${locale}".`, {
      cause: error,
    });
  }
}

export async function fetchAiPresetCount(): Promise<number> {
  return (await fetchAiPresetsPageStrict(defaultLocale, 1, 1)).totalCount;
}

export async function fetchAiPresetSlugs(
  snapshotLocales: readonly string[] = locales,
): Promise<string[]> {
  const presets = process.env.NODE_ENV === 'production'
    ? (await prepareAiPresetBuildSnapshots(snapshotLocales)).get(defaultLocale) ?? []
    : await fetchAiPresetsStrict(defaultLocale);
  const slugs = presets.map((preset) => preset.slug.trim());
  const uniqueSlugs = Array.from(new Set(slugs));
  if (uniqueSlugs.length !== presets.length) {
    throw new Error('AI preset route inventory contained duplicate slugs.');
  }
  return uniqueSlugs;
}

export function toAiPresetCard(preset: AiPreset): Omit<AiPresetCatalogEntry, 'created_at'> {
  return {
    id: preset.id,
    slug: preset.slug,
    name: preset.name,
    featured_graphics: preset.featured_graphics ?? null,
    featured_graphics_alt: preset.featured_graphics_alt ?? null,
    output_type: preset.output_type,
    has_video_preview: preset.output_type === 'video' && Boolean(preset.video_preview_url),
    has_active_test: preset.has_active_test === true,
  };
}

export async function fetchAiPresetCatalog(locale: string): Promise<AiPresetCatalogEntry[]> {
  const presets = (await prepareAiPresetBuildSnapshots(locales)).get(locale);
  if (!presets) {
    throw new Error(`AI preset build snapshot omitted locale "${locale}".`);
  }

  return presets.map((preset) => {
    const createdAt = preset.created_at?.trim();
    if (!createdAt || !Number.isFinite(Date.parse(createdAt))) {
      throw new Error(`AI preset "${preset.slug}" has no valid creation date.`);
    }
    return {
      ...toAiPresetCard(preset),
      created_at: createdAt,
    };
  });
}

export function buildPresetProvidedDescription(preset: Pick<AiPreset, 'subtitle' | 'meta_description'>): string | null {
  const metaDescription = preset.meta_description?.trim();
  if (metaDescription) {
    return metaDescription.length <= 160 ? metaDescription : `${metaDescription.slice(0, 157).trim()}...`;
  }

  const subtitle = preset.subtitle?.trim();
  if (subtitle) {
    return subtitle.length <= 155 ? subtitle : `${subtitle.slice(0, 152).trim()}...`;
  }

  return null;
}

export function buildPresetDescription(preset: Pick<AiPreset, 'name' | 'subtitle' | 'meta_description'>): string {
  return buildPresetProvidedDescription(preset) || preset.name;
}

export async function generateAiPresetMetadata(slug: string, locale: string): Promise<Metadata> {
  const preset = await fetchAiPreset(slug, locale);
  if (!preset) {
    return {
      title: 'AI Photo Preset',
      description: 'Explore quick AI photo presets from My AI Photoshoot.',
      robots: { index: false, follow: true },
    };
  }

  const description = buildPresetDescription(preset);
  const title = preset.meta_title?.trim() || `${preset.name} AI Preset | My AI Photoshoot`;
  const url = canonicalUrl(locale, `/presets/${slug}/`);
  const imageUrl = preset.featured_graphics || 'https://myaiphotoshoot.com/og-image-v2.jpg?v=8';
  const imageAlt = preset.featured_graphics_alt?.trim() || preset.name;

  return {
    title: { absolute: title },
    description,
    alternates: buildAlternates(locale, `/presets/${slug}/`, locales),
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        'max-image-preview': 'large',
        'max-snippet': -1,
        'max-video-preview': -1,
      },
    },
    openGraph: {
      title,
      description,
      url,
      siteName: 'My AI Photoshoot',
      type: 'website',
      images: [{ url: imageUrl, alt: imageAlt }],
      locale: ogLocaleFromAppLocale(locale),
      alternateLocale: ogAlternateLocales(locales, locale),
    },
    twitter: { card: 'summary_large_image', title, description, images: [{ url: imageUrl, alt: imageAlt }] },
  };
}
