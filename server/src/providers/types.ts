export type AssistantAction = 'ask' | 'summarise' | 'key_points' | 'explain_simply';

export interface HistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AssistantProviderInput {
  action: AssistantAction;
  question: string;
  pageTitle: string;
  pageUrl: string;
  pageText: string;
  history: readonly HistoryTurn[];
}

export interface ExplainImageProviderInput {
  prompt: string;
  imageBase64: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
}

export interface UsageSummary {
  promptTokens?: number;
  thoughtsTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface ProviderSuccess {
  answer: string;
  modelVersion: string;
  finishReason: string;
  truncated: boolean;
  warning?: string;
  usage: UsageSummary;
}

export type ProviderFailureCode =
  | 'MISSING_KEY'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'EMPTY_RESPONSE'
  | 'TRUNCATED_EMPTY'
  | 'BLOCKED_RESPONSE'
  | 'UPSTREAM_ERROR';

export type ProviderResult =
  | { ok: true; data: ProviderSuccess }
  | { ok: false; status: number; code: ProviderFailureCode; message: string };

export interface AiProvider {
  readonly name: string;
  runAssistant(input: AssistantProviderInput, signal?: AbortSignal): Promise<ProviderResult>;
  runExplainImage(input: ExplainImageProviderInput, signal?: AbortSignal): Promise<ProviderResult>;
}
