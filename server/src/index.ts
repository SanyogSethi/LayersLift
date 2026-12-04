import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createServerApp } from './app.ts';
import { loadServerConfig } from './config.ts';
import { GeminiProvider } from './providers/gemini.ts';

const envPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.env');
dotenv.config({ path: envPath });

const config = loadServerConfig();
const provider = new GeminiProvider({ config });
const app = createServerApp({ config, provider });

app.listen(config.port, '127.0.0.1', () => {
  console.info(
    `LayersLift server listening on http://localhost:${String(config.port)} (provider=gemini, model=${config.geminiModel}, thinkingLevel=${config.thinkingLevel}, keyConfigured=${String(Boolean(config.geminiApiKey))})`,
  );
});
