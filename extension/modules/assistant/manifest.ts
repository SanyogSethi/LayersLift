import { createModuleSessionStorage } from '../../core/storage';
import type { ModuleContext, ModuleDef } from '../../core/types';
import { DEFAULT_ASSISTANT_SETTINGS, type AssistantSettings } from './model';

export const assistantModuleDef: ModuleDef = {
  id: 'assistant',
  name: 'AI Page Assistant',
  mark: 'AI',
  description:
    'Summarise, pull key points, explain simply, or ask questions about the active page through the local LayersLift server.',
  category: 'AI',
  level: 1,
  permissions: [],
  surfaces: ['sidepanel'],
  profiles: ['all', 'reading'],
  privacy: {
    reads:
      'Cleaned visible text on the active tab only when you click Read this page or send a request',
    stores:
      'Preview toggle and optional local conversation history (off by default) under mod:assistant:*',
    sends:
      'Your prompt and bounded page excerpt to the local LayersLift server (localhost:8787 -> Gemini API). On the Gemini free tier Google may use submitted content to improve its products.',
    addsToChrome: {
      sidePanel: true,
      contextMenu: false,
    },
  },
  enable(): Promise<void> {
    return Promise.resolve();
  },
  async disable(ctx: ModuleContext): Promise<void> {
    const settings = await ctx.storage.get<AssistantSettings>(
      'settings',
      DEFAULT_ASSISTANT_SETTINGS,
    );
    if (!settings.keepHistory) {
      await ctx.storage.remove('history');
    }
    await createModuleSessionStorage('assistant').clearAll();
  },
  async remove(ctx: ModuleContext): Promise<void> {
    await ctx.storage.clearAll();
    await createModuleSessionStorage('assistant').clearAll();
  },
};
