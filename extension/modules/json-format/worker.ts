import { processJsonText, type JsonFormatSettings } from './model';

interface JsonWorkerRequest {
  id: number;
  rawJson: string;
  mode: 'format' | 'minify' | 'validate';
  settings: JsonFormatSettings;
}

self.addEventListener('message', (event: MessageEvent<JsonWorkerRequest>) => {
  const { id, rawJson, mode, settings } = event.data;
  const result = processJsonText(rawJson, mode, settings);
  self.postMessage({ id, result });
});
