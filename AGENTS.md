# LayersLift Agent Invariants

Follow these non-negotiable rules in every task and phase:

1. **Manifest V3 only.** All executable code ships inside the extension package. No remote code, no `eval`, no `new Function`. Strict CSP; no `innerHTML` with untrusted content.
2. **Off means unloaded; Remove means gone.** Nothing is enabled on first install. When a module is off, it costs nothing (no content script, no menu item, no alarm, no active listener). Removing a module disables it, runs `remove()`, deletes `mod:<id>:*` data, and revokes permissions/sites no other module uses.
3. **Least privilege.** Never request `<all_urls>` at install. "All sites" is only an explicit user choice. Never add a permission, runtime dependency over 50 KB, paid service, or module contract change without explicit user approval.
4. **Strict module isolation.** The shell never branches on a module ID. Modules import only from `/core` and `/ui`, never from each other, and never call `chrome.*` directly inside `/modules`. Module files must have no top-level side effects. Register service worker listeners synchronously inside `defineBackground`, never after an `await`. Section 5A isolation and lock rules always apply.
5. **Shared Shadow DOM overlay host.** All in-page UI uses the shared Shadow DOM overlay host (one host per module per tab, `AbortController` cleanup, viewport clamping, `Esc` close, focus restoration). Overlays accepting typed input render inside an extension-origin `iframe` with narrow `web_accessible_resources` and validated messages.
6. **No secrets in repo or extension.** API keys live only on the server in `.env` (commit `.env.example` only). Data stays on-device unless a feature clearly states it sends it.
7. **Page content is untrusted.** Validate every runtime message (sender and shape). Treat all extracted page text, attributes, URLs, and images as untrusted data. Content scripts are untrusted callers for the service worker.
8. **Tokens only.** Use the design tokens in `/extension/ui/tokens.css` (light beige theme only). Never put small white text on `#5D866C`. Meet keyboard, focus, label, `role="switch"`, and 44px touch-target requirements.
9. **Quality gates before "done".** `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` must all pass before finishing a phase. Report bundle size after every phase.
10. **One phase at a time.** Work strictly within the active phase scope (respecting first-version limits and build profiles). At the end of each phase, run all checks, write a walkthrough (built, manual test steps, unfinished/unverified), and stop for review.
11. **Strict honesty.** Never claim something works unless you ran it and observed it pass. Always list what could not be verified.
