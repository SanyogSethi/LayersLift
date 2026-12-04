const RESTRICTED_PREFIXES = [
  'chrome://',
  'chrome-extension://',
  'devtools://',
  'edge://',
  'about:',
  'view-source:',
];

export const RESTRICTED_PAGE_MESSAGE =
  'Not available on this page. Browser settings pages and the Chrome Web Store block extensions.';

export const MISSING_ACTIVE_TAB_MESSAGE =
  'Access to this tab is not active. Click the LayersLift toolbar icon or right-click menu on the page to continue.';

export function isRestrictedUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) {
    return true;
  }
  const lower = rawUrl.toLowerCase();
  if (RESTRICTED_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return true;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.origin === 'https://chrome.google.com' && parsed.pathname.startsWith('/webstore')) {
      return true;
    }
    if (parsed.hostname === 'chromewebstore.google.com') {
      return true;
    }
    return (
      parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'file:'
    );
  } catch {
    return true;
  }
}

export function extractOriginPattern(rawUrl: string | undefined): string | null {
  if (!rawUrl || isRestrictedUrl(rawUrl)) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return `${parsed.origin}/*`;
  } catch {
    return null;
  }
}

export function isMissingAccessError(message: string | undefined): boolean {
  if (!message) {
    return false;
  }
  const lower = message.toLowerCase();
  return (
    lower.includes('activetab') ||
    lower.includes('<all_urls>') ||
    lower.includes('cannot access') ||
    lower.includes('permission')
  );
}
