import { probeBuiltInAi } from '../../src/shared/translator';

const selectionEl = document.getElementById('selection-preview') as HTMLDivElement;
const inputEl = document.getElementById('isolated-input') as HTMLInputElement;
const closeBtn = document.getElementById('close-btn') as HTMLButtonElement;
const probeBtn = document.getElementById('probe-ai-btn') as HTMLButtonElement;
const aiOutputEl = document.getElementById('ai-output') as HTMLPreElement;

// Sensitive/initial data is fetched via extension messaging (chrome.runtime.sendMessage),
// never via window.postMessage, so the host page cannot spoof or intercept it.
void chrome.runtime
  .sendMessage<unknown, { ok: boolean; selectionText?: string; error?: string }>({
    type: 'SPIKE2_FRAME_INIT',
  })
  .then((response) => {
    if (response.ok) {
      selectionEl.textContent = response.selectionText || '(empty selection)';
      inputEl.focus();
    } else {
      selectionEl.textContent = `(failed: ${response.error ?? 'unknown'})`;
    }
  });

function requestClose(): void {
  void chrome.runtime.sendMessage({ type: 'SPIKE2_FRAME_CLOSE' });
}

closeBtn.addEventListener('click', requestClose);

window.addEventListener('keydown', (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    requestClose();
  }
});

probeBtn.addEventListener('click', () => {
  void probeBuiltInAi('extension-iframe').then((result) => {
    aiOutputEl.textContent = JSON.stringify(result);
  });
});
