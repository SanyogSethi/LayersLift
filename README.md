# LayersLift

Modular Chrome Manifest V3 extension where every tool ships locally inside the package, starts disabled on first install, and cleans up completely when switched off or removed.

## Prerequisites

- **Node.js** `20+` (recommended `22+`)
- **pnpm** `10+` / `12+` (repo uses `pnpm@12.25.1` via Corepack)
- **Google Chrome** `138+` (for loading the unpacked extension and Chrome Built-in Translation/Language Detector APIs)
- **Gemini API key** (only required if using the local AI proxy server for `AI Page Assistant`)

## Fresh Clone Setup

```bash
pnpm install
```

### 1. Build the Extension

```bash
# Build default production "all" profile (no test modules) -> extension/.output/chrome-mv3
pnpm build

# Or build a focused profile:
pnpm --filter @layerslift/extension build:reading
pnpm --filter @layerslift/extension build:developer
```

Load the extension in Google Chrome:

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select `extension/.output/chrome-mv3`

### 2. Configure & Start the Local AI Server (Optional — only for `AI Page Assistant`)

> **Warning:** Copying `.env.example` directly with `cp server/.env.example server/.env` will **overwrite** an existing `server/.env` and wipe any API key stored in it. Check first or use `-n` (`--no-clobber`):

```bash
# Safe on macOS/Linux (skips if server/.env already exists):
cp -n server/.env.example server/.env
```

Edit `server/.env` and set `GEMINI_API_KEY`:

```env
PORT=8787
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-3.6-flash
GEMINI_THINKING_LEVEL=LOW
ALLOWED_EXTENSION_IDS=
```

Start the server:

```bash
pnpm --filter @layerslift/server dev
# or without watch mode:
pnpm --filter @layerslift/server start
```

Check health:

```bash
curl http://localhost:8787/health
```

> Never commit `server/.env`. Only `server/.env.example` belongs in Git.

## Quality Checks & Tests

```bash
# Run lint + formatting check across all packages
pnpm lint

# Run TypeScript typechecking across all packages
pnpm typecheck

# Build all packages
pnpm build

# Run all unit tests + Playwright browser E2E tests (extension + server + spikes/phase0)
pnpm test
```

## Memory Measurement

```bash
pnpm --filter @layerslift/extension measure:memory
```

See [docs/memory-measurement.md](docs/memory-measurement.md) for measured Chrome DevTools Protocol metrics and Chrome Task Manager (`Shift+Esc`) steps.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Permissions per Module](docs/PERMISSIONS.md)
- [Test Summary](docs/TEST-SUMMARY.md)
- [Known Limitations](docs/KNOWN-LIMITATIONS.md)
- [Memory Measurement](docs/memory-measurement.md)
