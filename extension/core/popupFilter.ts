import type { ModuleCategory, RegisteredModule } from './types';

export const POPUP_CATEGORY_STORAGE_KEY = 'shell:popupCategoryFilter';

export const POPUP_CATEGORY_FILTERS = [
  'All',
  'Daily Use',
  'Productivity',
  'Reading',
  'AI',
  'Developer',
] as const;

export type PopupCategoryFilter = (typeof POPUP_CATEGORY_FILTERS)[number];

const MODULE_CATEGORY_ORDER: readonly ModuleCategory[] = [
  'Daily Use',
  'Productivity',
  'Reading',
  'AI',
  'Developer',
];

/**
 * Returns the category buttons to render for the user's added modules.
 * Only uses each module's `category` metadata (never module IDs).
 */
export function getAvailablePopupCategories(
  addedModules: readonly RegisteredModule[],
): PopupCategoryFilter[] {
  if (addedModules.length === 0) {
    return [];
  }
  const present = new Set<ModuleCategory>();
  for (const mod of addedModules) {
    present.add(mod.def.category);
  }
  return ['All', ...MODULE_CATEGORY_ORDER.filter((cat) => present.has(cat))];
}

/**
 * Resolves a persisted popup category selection, falling back to `All`
 * if that category no longer has any added modules.
 */
export function resolvePopupCategory(
  saved: unknown,
  available: readonly PopupCategoryFilter[],
): PopupCategoryFilter {
  if (typeof saved === 'string' && available.includes(saved as PopupCategoryFilter)) {
    return saved as PopupCategoryFilter;
  }
  return 'All';
}

/**
 * Filters already-added module cards by category and search query without
 * mutating module state or altering counts.
 */
export function filterAddedModules(
  addedModules: readonly RegisteredModule[],
  category: PopupCategoryFilter,
  query: string,
): RegisteredModule[] {
  const q = query.trim().toLowerCase();
  return addedModules.filter((entry) => {
    if (category !== 'All' && entry.def.category !== category) {
      return false;
    }
    if (!q) {
      return true;
    }
    return (
      entry.def.name.toLowerCase().includes(q) || entry.def.description.toLowerCase().includes(q)
    );
  });
}
