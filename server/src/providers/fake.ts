import type {
  AiProvider,
  AssistantProviderInput,
  ExplainImageProviderInput,
  ProviderResult,
} from './types.ts';

export class FakeAiProvider implements AiProvider {
  readonly name = 'fake';
  private handler:
    ((input: AssistantProviderInput) => Promise<ProviderResult> | ProviderResult) | undefined;

  constructor(
    handler?: (input: AssistantProviderInput) => Promise<ProviderResult> | ProviderResult,
  ) {
    this.handler = handler;
  }

  async runAssistant(input: AssistantProviderInput): Promise<ProviderResult> {
    if (this.handler) {
      return this.handler(input);
    }
    return {
      ok: true,
      data: {
        answer: `[fake ${input.action}] Processed ${String(input.pageText.length)} chars.`,
        modelVersion: 'fake-model-v1',
        finishReason: 'STOP',
        truncated: false,
        usage: {
          promptTokens: 20,
          thoughtsTokens: 5,
          outputTokens: 12,
          totalTokens: 37,
        },
      },
    };
  }

  runExplainImage(input: ExplainImageProviderInput): Promise<ProviderResult> {
    return Promise.resolve({
      ok: true,
      data: {
        answer: `[fake vision] ${input.prompt}`,
        modelVersion: 'fake-model-v1',
        finishReason: 'STOP',
        truncated: false,
        usage: { promptTokens: 10, outputTokens: 8, totalTokens: 18 },
      },
    });
  }
}
