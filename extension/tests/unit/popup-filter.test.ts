import { describe, expect, it } from 'vitest';
import {
  filterAddedModules,
  getAvailablePopupCategories,
  resolvePopupCategory,
} from '../../core/popupFilter';
import type { ModuleCategory, RegisteredModule } from '../../core/types';

function makeFakeModule(id: string, name: string, category: ModuleCategory): RegisteredModule {
  return {
    def: {
      id,
      name,
      description: `${name} helper tool`,
      mark: id.slice(0, 2).toUpperCase(),
      category,
      level: 0,
      permissions: [],
      requiresSiteAccess: false,
      surfaces: ['popup'],
      enable: async () => {},
      disable: async () => {},
      remove: async () => {},
    },
  };
}

describe('Popup category filter helpers', () => {
  const notes = makeFakeModule('notes', 'Quick Notes', 'Daily Use');
  const pomo = makeFakeModule('pomodoro', 'Pomodoro Timer', 'Productivity');
  const reader = makeFakeModule('reader', 'Distraction-Free Reader', 'Reading');

  it('shows only categories that have at least one added module plus All in canonical order', () => {
    expect(getAvailablePopupCategories([])).toEqual([]);
    expect(getAvailablePopupCategories([reader, notes])).toEqual(['All', 'Daily Use', 'Reading']);
    expect(getAvailablePopupCategories([reader, pomo, notes])).toEqual([
      'All',
      'Daily Use',
      'Productivity',
      'Reading',
    ]);
  });

  it('falls back to All when the saved category no longer has any added module', () => {
    const available = getAvailablePopupCategories([notes, reader]);
    expect(resolvePopupCategory('Reading', available)).toBe('Reading');
    expect(resolvePopupCategory('Productivity', available)).toBe('All');
    expect(resolvePopupCategory('Developer', available)).toBe('All');
    expect(resolvePopupCategory(undefined, available)).toBe('All');
  });

  it('combines category filter and search query without modifying module list items', () => {
    const added = [notes, pomo, reader];
    expect(filterAddedModules(added, 'All', '')).toHaveLength(3);
    expect(filterAddedModules(added, 'Productivity', '')).toEqual([pomo]);
    expect(filterAddedModules(added, 'Productivity', 'timer')).toEqual([pomo]);
    expect(filterAddedModules(added, 'Productivity', 'notes')).toEqual([]);
    expect(filterAddedModules(added, 'Reading', 'reader')).toEqual([reader]);
  });
});
