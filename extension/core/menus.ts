import type { ModuleContextMenuDef } from './types';

export const MENU_PREFIX = 'mod:';

export function moduleMenuId(moduleId: string, itemId: string): string {
  return `${MENU_PREFIX}${moduleId}:${itemId}`;
}

export function parseModuleMenuId(fullId: string): { moduleId: string; itemId: string } | null {
  if (!fullId.startsWith(MENU_PREFIX)) {
    return null;
  }
  const rest = fullId.slice(MENU_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep <= 0 || sep === rest.length - 1) {
    return null;
  }
  return {
    moduleId: rest.slice(0, sep),
    itemId: rest.slice(sep + 1),
  };
}

export interface MenuSyncEntry {
  moduleId: string;
  items: ModuleContextMenuDef[];
}

export async function syncContextMenus(enabledEntries: MenuSyncEntry[]): Promise<void> {
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  if (!chromeGlobal?.contextMenus) {
    return;
  }
  await new Promise<void>((resolve) => {
    chromeGlobal.contextMenus.removeAll(() => {
      for (const entry of enabledEntries) {
        for (const item of entry.items) {
          chromeGlobal.contextMenus.create({
            id: moduleMenuId(entry.moduleId, item.id),
            title: item.title,
            contexts: item.contexts as [
              `${chrome.contextMenus.ContextType}`,
              ...`${chrome.contextMenus.ContextType}`[],
            ],
          });
        }
      }
      resolve();
    });
  });
}
