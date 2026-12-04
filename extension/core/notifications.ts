const NOTIF_PREFIX = 'mod:';

export function moduleNotificationId(moduleId: string, tag: string): string {
  return `${NOTIF_PREFIX}${moduleId}:${tag}`;
}

export function parseModuleNotificationId(id: string): { moduleId: string; tag: string } | null {
  if (!id.startsWith(NOTIF_PREFIX)) {
    return null;
  }
  const rest = id.slice(NOTIF_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep <= 0 || sep === rest.length - 1) {
    return null;
  }
  return {
    moduleId: rest.slice(0, sep),
    tag: rest.slice(sep + 1),
  };
}

export async function showModuleNotification(options: {
  moduleId: string;
  tag: string;
  title: string;
  message: string;
  buttons?: string[];
}): Promise<boolean> {
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  const notifs = (chromeGlobal as { notifications?: typeof chrome.notifications } | undefined)
    ?.notifications;
  const perms = (chromeGlobal as { permissions?: typeof chrome.permissions } | undefined)
    ?.permissions;
  if (!notifs || !perms) {
    return false;
  }
  const granted = await perms.contains({ permissions: ['notifications'] });
  if (!granted) {
    return false;
  }
  const iconUrl = chromeGlobal?.runtime.getURL('/icon-128.png') ?? '';
  await notifs.create(moduleNotificationId(options.moduleId, options.tag), {
    type: 'basic',
    iconUrl:
      iconUrl ||
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    title: options.title,
    message: options.message,
    ...(options.buttons && options.buttons.length > 0
      ? { buttons: options.buttons.map((title) => ({ title })) }
      : {}),
  });
  return true;
}

export async function requestNotificationPermissionFromGesture(): Promise<boolean> {
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  const perms = (chromeGlobal as { permissions?: typeof chrome.permissions } | undefined)
    ?.permissions;
  if (!perms) {
    return false;
  }
  return perms.request({ permissions: ['notifications'] });
}

export async function hasNotificationPermission(): Promise<boolean> {
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  const perms = (chromeGlobal as { permissions?: typeof chrome.permissions } | undefined)
    ?.permissions;
  if (!perms) {
    return false;
  }
  return perms.contains({ permissions: ['notifications'] });
}

export async function setRunningActionBadge(text: string): Promise<void> {
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  if (!chromeGlobal?.action) {
    return;
  }
  await chromeGlobal.action.setBadgeText({ text });
  if (text) {
    await chromeGlobal.action.setBadgeBackgroundColor({ color: '#5D866C' });
  }
}
