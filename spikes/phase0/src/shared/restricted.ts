const RESTRICTED_PREFIXES = [
  'chrome://',
  'chrome-extension://',
  'devtools://',
  'edge://',
  'about:',
  'view-source:',
];

const RESTRICTED_STORE_ORIGINS = ['https://chrome.google.com', 'https://chromewebstore.google.com'];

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
    if (
      RESTRICTED_STORE_ORIGINS.includes(parsed.origin) &&
      parsed.hostname === 'chromewebstore.google.com'
    ) {
      return true;
    }
    return (
      parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'file:'
    );
  } catch {
    return true;
  }
}
