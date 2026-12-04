import '../../ui/base.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createModuleContext } from '../../core/context';
import {
  closeOverlayFrame,
  reportOverlayReady,
  requestOverlayFrameSession,
} from '../../core/messaging';
import { bindOverlayEscapeHandler } from '../../core/overlay';
import { getModuleById } from '../../core/registry';
import { ErrorBoundary } from '../../ui/ErrorBoundary';

const moduleId = new URLSearchParams(window.location.search).get('moduleId') ?? '';
const entry = moduleId ? getModuleById(moduleId) : undefined;
const reactRootEl = document.getElementById('overlay-react-root');
const fallbackRootEl = document.getElementById('overlay-fallback-root');

const frameEscapeController = new AbortController();
bindOverlayEscapeHandler({
  target: window,
  signal: frameEscapeController.signal,
  shouldHandle: () => Boolean(moduleId),
  onClose: () => {
    if (moduleId) {
      void closeOverlayFrame(moduleId);
    }
  },
});

if (entry?.loadOverlayUi && reactRootEl && fallbackRootEl) {
  fallbackRootEl.remove();
  document.body.style.padding = '0';
  void entry
    .loadOverlayUi()
    .then((mod) => {
      const LoadedOverlayUi = mod.default;
      createRoot(reactRootEl).render(
        <StrictMode>
          <ErrorBoundary label={entry.def.name}>
            <LoadedOverlayUi
              ctx={createModuleContext(entry.def)}
              surface="overlay"
              activeTab={{ isRestricted: false }}
            />
          </ErrorBoundary>
        </StrictMode>,
      );
      void reportOverlayReady(moduleId, true);
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      reactRootEl.textContent = `Failed to load ${entry.def.name}: ${msg}`;
      void reportOverlayReady(moduleId, false, msg);
    });
} else {
  const selectionEl = document.getElementById('selection-preview') as HTMLDivElement | null;
  const inputEl = document.getElementById('frame-input') as HTMLInputElement | null;
  const closeBtn = document.getElementById('close-btn') as HTMLButtonElement | null;

  if (!moduleId && selectionEl) {
    selectionEl.textContent = '(missing module id)';
    void reportOverlayReady(moduleId, false, 'Missing overlay module id.');
  } else if (moduleId) {
    void requestOverlayFrameSession(moduleId)
      .then((res) => {
        if (res.ok) {
          if (selectionEl) selectionEl.textContent = res.selectionText || '(no selection)';
          inputEl?.focus();
          void reportOverlayReady(moduleId, true);
        } else {
          if (selectionEl) selectionEl.textContent = '(failed to load overlay state)';
          void reportOverlayReady(moduleId, false, res.error ?? 'Failed to load overlay state.');
        }
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (selectionEl) selectionEl.textContent = `Overlay error: ${msg}`;
        void reportOverlayReady(moduleId, false, msg);
      });
  }

  closeBtn?.addEventListener('click', () => {
    if (moduleId) {
      void closeOverlayFrame(moduleId);
    }
  });
}
