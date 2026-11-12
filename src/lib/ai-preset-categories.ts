import { AI_PRESET_REVALIDATE_SECONDS } from '@/lib/ai-preset-build-cache';
import { postPublicSupabaseRpc } from '@/lib/public-supabase';

export interface AiPresetCategory {
  name: string;
  display_name: string;
  kind: 'presets' | 'tools' | 'more';
  sort_order: number;
  preset_ids: string[];
}

let missingRpcLogged = false;

function isCategory(value: unknown): value is AiPresetCategory {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const category = value as Partial<AiPresetCategory>;
  return typeof category.name === 'string'
    && /^[a-z][a-z0-9_-]{0,59}$/.test(category.name)
    && typeof category.display_name === 'string'
    && Boolean(category.display_name.trim())
    && (category.kind === 'presets' || category.kind === 'tools' || category.kind === 'more')
    && Number.isInteger(category.sort_order)
    && (category.sort_order ?? -1) >= 0
    && Array.isArray(category.preset_ids)
    && category.preset_ids.length > 0
    && category.preset_ids.every((id) => typeof id === 'string' && id.length > 0)
    && new Set(category.preset_ids).size === category.preset_ids.length;
}

export function parseAiPresetCategories(value: unknown): AiPresetCategory[] {
  if (!Array.isArray(value) || !value.every(isCategory)) {
    throw new Error('Preset categories RPC returned invalid data.');
  }
  if (new Set(value.map((category) => category.name)).size !== value.length) {
    throw new Error('Preset categories RPC returned duplicate names.');
  }
  return [...value].sort((left, right) => (
    left.sort_order - right.sort_order || left.name.localeCompare(right.name)
  ));
}

export async function fetchAiPresetCategories(locale: string): Promise<AiPresetCategory[]> {
  const response = await postPublicSupabaseRpc(
    'list_preset_categories_for_landing',
    { p_locale: locale, p_max_input_photos: 14 },
    AI_PRESET_REVALIDATE_SECONDS,
  );
  if (!response.ok) {
    if (response.status === 404) {
      const body: unknown = await response.json().catch(() => null);
      if (body && typeof body === 'object' && 'code' in body && body.code === 'PGRST202') {
        if (process.env.NODE_ENV === 'production') {
          throw new Error(
            'Landing preset categories RPC is unavailable. Apply '
              + '20261112090000_list_landing_preset_categories.sql before building the landing site.',
          );
        }
        if (!missingRpcLogged) {
          console.warn('Landing preset categories RPC is unavailable; showing the full preset grid.');
          missingRpcLogged = true;
        }
        return [];
      }
    }
    throw new Error(`Landing preset categories RPC returned ${response.status} for locale "${locale}".`);
  }
  return parseAiPresetCategories(await response.json());
}
