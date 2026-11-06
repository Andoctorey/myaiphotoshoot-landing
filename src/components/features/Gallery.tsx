'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { HomepageGalleryItem, GalleryRandomSession } from '@/types/gallery';
import { env } from '@/lib/env';
import { toHomepageGalleryItem } from '@/lib/homepage-gallery';
import { useLocale, useTranslations } from '@/lib/utils';
import PhotoCard from '@/components/features/PhotoCard';

const PAGE_SIZE = 20;
const HOME_PREVIEW_COUNT = 10;

type GallerySort = 'popular' | 'new' | 'random';

const ImagePlaceholder = () => (
  <div className="relative aspect-square overflow-hidden rounded-sm bg-gray-200 animate-pulse dark:bg-gray-800" />
);

function mergeUniqueItems(
  currentItems: HomepageGalleryItem[],
  newItems: HomepageGalleryItem[],
): HomepageGalleryItem[] {
  const existingIds = new Set(currentItems.map((item) => item.id));
  return [
    ...currentItems,
    ...newItems.filter((item) => !existingIds.has(item.id)),
  ];
}

function createRandomSession(): GalleryRandomSession {
  return {
    seed: Math.random().toString(36),
    asOf: new Date().toISOString(),
  };
}

function buildGalleryUrl(
  page: number,
  sort: GallerySort,
  randomSession: GalleryRandomSession | null,
  limit: number,
): string {
  const params = new URLSearchParams({
    page: page.toString(),
    limit: limit.toString(),
    sort,
    platform: 'web',
  });

  if (sort === 'random' && randomSession) {
    params.set('seed', randomSession.seed);
    params.set('asOf', randomSession.asOf);
  }

  return `${env.SUPABASE_FUNCTIONS_URL}/public-gallery?${params.toString()}`;
}

function buildGalleryItemAppHref(item: HomepageGalleryItem, locale: string): string {
  return `/photo/${encodeURIComponent(item.id)}/?lang=${encodeURIComponent(locale)}`;
}

export default function Gallery({ preview = false }: { preview?: boolean }) {
  const t = useTranslations('gallery');
  const locale = useLocale();
  const initialSort = preview ? 'random' : 'popular';
  const [sort, setSort] = useState<GallerySort>(initialSort);
  const randomSessionRef = useRef<GalleryRandomSession | null>(null);
  const [galleryItems, setGalleryItems] = useState<HomepageGalleryItem[]>([]);
  const pageSize = preview ? HOME_PREVIEW_COUNT : PAGE_SIZE;
  const [nextPage, setNextPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [hasError, setHasError] = useState(false);
  const isLoadingRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const fetchPage = useCallback(async (pageNumber: number, requestedSort: GallerySort) => {
    if (isLoadingRef.current) return;

    isLoadingRef.current = true;
    setIsLoading(true);
    setHasError(false);

    try {
      if (requestedSort === 'random') randomSessionRef.current ??= createRandomSession();
      const response = await fetch(buildGalleryUrl(pageNumber, requestedSort, randomSessionRef.current, pageSize));
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}`.trim());
      }

      const data: unknown = await response.json();
      if (!Array.isArray(data)) {
        throw new Error('Gallery response was not an array.');
      }
      const newItems = data.map(toHomepageGalleryItem);

      setGalleryItems((currentItems) => (
        pageNumber === 1 ? newItems : mergeUniqueItems(currentItems, newItems)
      ));
      setHasMore(newItems.length >= pageSize);
      setNextPage(pageNumber + 1);
    } catch (fetchError) {
      console.error('Error fetching gallery items:', fetchError);
      setHasError(true);
    } finally {
      isLoadingRef.current = false;
      setIsLoading(false);
    }
  }, [pageSize]);

  useEffect(() => {
    void fetchPage(1, initialSort);
  }, [fetchPage, initialSort]);

  useEffect(() => {
    if (preview || !hasMore || isLoading || hasError || !sentinelRef.current
      || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void fetchPage(nextPage, sort);
    }, { rootMargin: '400px' });
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [fetchPage, hasError, hasMore, isLoading, nextPage, preview, sort]);

  const selectSort = (nextSort: GallerySort) => {
    if (isLoadingRef.current || (nextSort === sort && nextSort !== 'random')) return;

    randomSessionRef.current = null;
    setSort(nextSort);
    setGalleryItems([]);
    setNextPage(1);
    setHasMore(true);
    void fetchPage(1, nextSort);
  };

  if (hasError && galleryItems.length === 0) {
    return (
      <div className="mt-12 rounded-lg bg-error-container p-8 text-center" role="alert" aria-live="polite">
        <p className="text-on-error-container">{t('error')}</p>
        <button
          onClick={() => void fetchPage(1, sort)}
          className="mt-4 rounded-lg bg-primary px-4 py-2 text-on-primary transition hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 dark:focus:ring-offset-gray-900"
          aria-label={t('tryAgain')}
        >
          {t('tryAgain')}
        </button>
      </div>
    );
  }

  const isEmpty = galleryItems.length === 0 && !hasMore;
  return (
    <div className={preview ? 'mt-6' : ''} aria-label={t('seoHeading')}>

      {!preview && (
        <header className="mb-8">
          <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
            <h1 className="text-3xl font-bold tracking-tight text-gray-950 dark:text-white sm:text-4xl">
              {t('title')}
            </h1>
            <label>
              <span className="sr-only">{t('sortAriaLabel')}</span>
              <select
                value={sort}
                onChange={(event) => selectSort(event.target.value as GallerySort)}
                disabled={isLoading}
                className="min-h-11 cursor-pointer rounded-full border border-gray-300 bg-white px-4 py-2 text-base font-semibold text-gray-800 shadow-sm outline-none transition hover:border-primary focus:border-primary focus:ring-2 focus:ring-primary/30 disabled:cursor-wait disabled:opacity-60 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
              >
                <option value="popular">{t('popularSort')}</option>
                <option value="new">{t('newestSort')}</option>
                <option value="random">{t('randomSort')}</option>
              </select>
            </label>
          </div>
          <p className="mt-3 max-w-3xl text-lg leading-7 text-gray-600 dark:text-gray-300 sm:text-xl sm:leading-8">
            {t('description')}
          </p>
        </header>
      )}

      <p role="status" className="text-center text-gray-600 dark:text-gray-300">
        {isEmpty ? t('empty') : null}
      </p>

      <div
        hidden={isEmpty}
        className={preview ? '-mx-4 overflow-x-auto px-4 pb-3 sm:-mx-6 sm:px-6 lg:mx-0 lg:overflow-visible lg:px-0 lg:pb-0' : ''}
      >
        <ul
          className={preview
            ? 'flex w-max snap-x snap-mandatory gap-4 lg:grid lg:w-full lg:grid-cols-5'
            : 'grid grid-cols-2 gap-px min-[830px]:grid-cols-3 min-[1100px]:grid-cols-4'}
          aria-label={t('ariaLabel')}
        >
          {galleryItems.length === 0 && hasMore ? (
            Array.from({ length: preview ? HOME_PREVIEW_COUNT : 10 }).map((_, index) => (
              <li
                key={`placeholder-${index}`}
                className={preview ? 'w-[68vw] max-w-[280px] shrink-0 snap-center lg:w-auto lg:max-w-none' : undefined}
              >
                <ImagePlaceholder />
              </li>
            ))
          ) : (
            galleryItems.map((item) => {
              return (
                <li
                  key={item.id}
                  className={preview ? 'w-[68vw] max-w-[280px] shrink-0 snap-center lg:w-auto lg:max-w-none' : undefined}
                >
                  <figure className="relative isolate overflow-hidden bg-gray-200 dark:bg-gray-800">
                    <PhotoCard
                      src={item.publicUrl}
                      alt={`${t('altPrefix')}: ${item.promptSummary}`}
                      mode="fill"
                      sizes={preview
                        ? '(max-width: 1023px) 68vw, 20vw'
                        : '(min-width: 1280px) 304px, (min-width: 1100px) calc((100vw - 67px) / 4), (min-width: 830px) calc((100vw - 50px) / 3), calc((100vw - 33px) / 2)'}
                      containerClassName={preview ? 'aspect-square rounded-sm cursor-pointer' : 'aspect-square cursor-pointer'}
                      linkHref={buildGalleryItemAppHref(item, locale)}
                      linkDocument
                      ariaLabel={`${t('captionPrefix')}: ${item.promptSummary}`}
                    />
                    {!preview && (
                      <>
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-48% via-black/20 to-black/80"
                        />
                        <figcaption className="pointer-events-none absolute inset-x-0 bottom-0 p-2 text-sm font-semibold leading-tight text-white sm:text-base">
                          <span className="line-clamp-2 [overflow-wrap:anywhere]">
                            {item.promptSummary}
                          </span>
                        </figcaption>
                      </>
                    )}
                  </figure>
                </li>
              );
            })
          )}
        </ul>
      </div>

      {hasError && galleryItems.length > 0 && (
        <div className="mt-4 rounded-lg bg-error-container p-3 text-center" role="alert" aria-live="polite">
          <p className="text-sm text-on-error-container">{t('error')}</p>
        </div>
      )}

      {!preview && galleryItems.length > 0 && hasMore && (
        <div ref={sentinelRef} className="mt-8 flex flex-col items-center gap-3">
          <p aria-live="polite" className="sr-only">
            {isLoading ? t('loading') : ''}
          </p>
          <button
            onClick={() => void fetchPage(nextPage, sort)}
            disabled={isLoading}
            className="inline-flex min-h-11 items-center justify-center rounded-full border border-gray-300 px-6 py-2 font-semibold text-gray-800 hover:border-primary hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary disabled:cursor-wait disabled:opacity-50 dark:border-gray-700 dark:text-gray-200"
            aria-label={isLoading ? t('loading') : t('loadMore')}
            aria-busy={isLoading}
          >
            {isLoading ? t('loading') : t('loadMore')}
          </button>
        </div>
      )}
    </div>
  );
}
