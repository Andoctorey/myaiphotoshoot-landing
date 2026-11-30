'use client';

import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { usePresetExperiment } from './PresetExperiment';
import type { AiPreset } from '@/types/ai-preset';

export function PresetExampleInput({ src, resultImage }: { src: string; resultImage?: string }) {
  const t = useTranslations('presets.preview');
  const experiment = usePresetExperiment();
  if (resultImage && (!experiment?.resolved || experiment.image !== resultImage)) return null;

  return (
    <figure className="flex w-20 shrink-0 flex-col items-center justify-center gap-1.5 self-center sm:w-28">
      <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-gray-100 dark:bg-gray-900">
        <Image src={src} alt="" fill sizes="(min-width: 640px) 112px, 80px" className="object-contain" />
      </div>
      <figcaption className="text-xs font-medium text-gray-700 dark:text-gray-200">{t('exampleInput')}</figcaption>
    </figure>
  );
}

export function PresetFacts({ output_type = 'photo', min_input_photos, max_input_photos, video_duration_seconds, video_resolution }: Pick<AiPreset,
  'output_type' | 'min_input_photos' | 'max_input_photos' | 'video_duration_seconds' | 'video_resolution'
>) {
  const t = useTranslations('presets.preview');
  const experiment = usePresetExperiment();
  const credits = experiment?.resolved ? experiment.costCredits : null;
  const photos = min_input_photos && max_input_photos
    ? min_input_photos === max_input_photos
      ? t('photos', { count: min_input_photos })
      : t('photoRange', { min: min_input_photos, max: max_input_photos })
    : null;
  const duration = output_type === 'video' && typeof video_duration_seconds === 'number'
    && Number.isInteger(video_duration_seconds) && video_duration_seconds > 0
    ? t('duration', { seconds: video_duration_seconds })
    : null;
  const resolution = output_type === 'video' && video_resolution && /^(?:[1-9]\d{2,3}p|4k)$/.test(video_resolution)
    ? video_resolution === '4k' ? '4K' : video_resolution
    : null;
  const facts = [
    t(output_type),
    photos,
    duration,
    resolution,
    credits != null ? t('credits', { count: credits }) : null,
  ].filter((fact) => fact !== null);

  return (
    <ul className="flex flex-wrap justify-center gap-x-1.5 gap-y-1 pb-1 text-xs text-gray-700 dark:text-gray-200">
      {facts.map((fact) => (
        <li className="rounded-full bg-gray-100 px-2.5 py-1 dark:bg-gray-800" key={fact}>{fact}</li>
      ))}
    </ul>
  );
}
