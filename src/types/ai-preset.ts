// Public subset of admin Preset plus public.list_ai_presets_for_landing and
// public.get_ai_preset_page_for_landing output.
// Keep in sync with myaiphotoshoot-admin/src/lib/presetService.ts and
// myaiphotoshoot-functions migrations/RPCs that expose ai_presets to the landing site.
export type AiPresetOutputType = 'photo' | 'gif' | 'video';

export function isAiPresetOutputType(value: unknown): value is AiPresetOutputType {
  return value === 'photo' || value === 'gif' || value === 'video';
}

export interface AiPreset {
  id: string;
  slug: string;
  name: string;
  subtitle?: string | null;
  featured_graphics?: string | null;
  featured_graphics_alt?: string | null;
  output_type?: AiPresetOutputType;
  video_preview_url?: string | null;
  video_duration_seconds?: number | null;
  video_resolution?: string | null;
  featured_example_input_url?: string | null;
  has_active_test?: boolean;
  cost?: number | null;
  cost_credits?: number | null;
  min_input_photos?: number | null;
  max_input_photos?: number | null;
  meta_title?: string | null;
  meta_description?: string | null;
  seo_intro?: string | null;
  seo_sections?: AiPresetSeoSection[] | null;
  faqs?: AiPresetFaq[] | null;
  volume?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
  total_count?: number | null;
}

export function isPhotoPreset({ output_type }: Pick<AiPreset, 'output_type'>): boolean {
  return output_type === undefined || output_type === 'photo';
}

export interface AiPresetSeoSection {
  heading: string;
  body: string[];
}

export interface AiPresetFaq {
  q: string;
  a: string;
}
