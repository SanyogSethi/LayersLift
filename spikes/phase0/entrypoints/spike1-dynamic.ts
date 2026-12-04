import { CleanupScope } from '../src/shared/cleanup';

const BADGE_ID = 'layerslift-spike1-badge';

export default defineUnlistedScript(() => {
  if (document.getElementById(BADGE_ID)) {
    return;
  }

  const scope = new CleanupScope();

  const badge = scope.trackNode(document.createElement('div'));
  badge.id = BADGE_ID;
  badge.setAttribute('data-layerslift-spike1', 'active');
  badge.textContent = 'LayersLift Spike 1 Dynamic Script Active';
  Object.assign(badge.style, {
    position: 'fixed',
    right: '12px',
    bottom: '12px',
    zIndex: '2147483647',
    padding: '8px 12px',
    borderRadius: '8px',
    background: '#E6D8C3',
    color: '#2F2A24',
    border: '1px solid #8F755C',
    fontFamily: 'system-ui, sans-serif',
    fontSize: '12px',
    boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
  });
  document.documentElement.appendChild(badge);

  // Track counters on documentElement attributes so E2E tests can prove
  // listeners, MutationObserver, and timers all stop firing after cleanup.
  let eventCount = 0;
  let mutationCount = 0;
  let tickCount = 0;

  window.addEventListener(
    'layerslift-spike1-ping',
    () => {
      eventCount += 1;
      document.documentElement.setAttribute('data-spike1-pings', String(eventCount));
    },
    { signal: scope.signal },
  );

  const observer = scope.trackObserver(
    new MutationObserver(() => {
      mutationCount += 1;
      document.documentElement.setAttribute('data-spike1-mutations', String(mutationCount));
    }),
  );
  observer.observe(document.body, { childList: true });

  scope.trackInterval(() => {
    tickCount += 1;
    document.documentElement.setAttribute('data-spike1-ticks', String(tickCount));
  }, 50);

  const onMessage = (
    message: unknown,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: unknown) => void,
  ): boolean => {
    if (sender.id !== chrome.runtime.id) {
      return false;
    }
    if (
      typeof message === 'object' &&
      message !== null &&
      (message as Record<string, unknown>)['type'] === 'SPIKE1_CLEANUP'
    ) {
      scope.dispose();
      sendResponse({ cleaned: true });
      return false;
    }
    return false;
  };

  scope.onCleanup(() => {
    chrome.runtime.onMessage.removeListener(onMessage);
  });
  chrome.runtime.onMessage.addListener(onMessage);
});
