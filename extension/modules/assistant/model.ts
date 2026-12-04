import type { AiServerError } from '../../core/aiClient';

export type AssistantAction = 'ask' | 'summarise' | 'key_points' | 'explain_simply';

export const MAX_ASSISTANT_PAGE_CHARS = 12_000;
export const MAX_ASSISTANT_QUESTION_CHARS = 2_000;

export interface AssistantSettings {
  previewBeforeSend: boolean;
  keepHistory: boolean;
}

export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = {
  previewBeforeSend: true,
  keepHistory: false,
};

export interface AssistantTurn {
  id: string;
  role: 'user' | 'assistant';
  action?: AssistantAction;
  text: string;
  truncated?: boolean;
  warning?: string;
  modelVersion?: string;
  createdAt: number;
}

export interface AssistantExtractedPage {
  title: string;
  url: string;
  text: string;
  wordCount: number;
  hostLabel: string;
}

export interface PreparedAssistantPayload {
  requestBody: {
    action: AssistantAction;
    question: string;
    pageTitle: string;
    pageUrl: string;
    pageText: string;
    history: Array<{ role: 'user' | 'assistant'; text: string }>;
  };
  wasTruncated: boolean;
  originalChars: number;
  sentChars: number;
  byteLength: number;
}

export function sanitizeAssistantSettings(raw: Partial<AssistantSettings>): AssistantSettings {
  return {
    previewBeforeSend:
      typeof raw.previewBeforeSend === 'boolean'
        ? raw.previewBeforeSend
        : DEFAULT_ASSISTANT_SETTINGS.previewBeforeSend,
    keepHistory:
      typeof raw.keepHistory === 'boolean'
        ? raw.keepHistory
        : DEFAULT_ASSISTANT_SETTINGS.keepHistory,
  };
}

export function assistantActionLabel(action: AssistantAction): string {
  switch (action) {
    case 'summarise':
      return 'Summarise';
    case 'key_points':
      return 'Key points';
    case 'explain_simply':
      return 'Explain simply';
    case 'ask':
      return 'Question';
  }
}

export function prepareAssistantPayload(params: {
  action: AssistantAction;
  question: string;
  pageTitle: string;
  pageUrl: string;
  pageText: string;
  history: readonly AssistantTurn[];
}): PreparedAssistantPayload {
  const cleanPageText = params.pageText.trim();
  const originalChars = cleanPageText.length;
  const sentPageText = cleanPageText.slice(0, MAX_ASSISTANT_PAGE_CHARS);
  const wasTruncated = originalChars > MAX_ASSISTANT_PAGE_CHARS;
  const trimmedQuestion = params.question.trim().slice(0, MAX_ASSISTANT_QUESTION_CHARS);

  const recentHistory = params.history.slice(-6).map((t) => ({
    role: t.role,
    text: t.text.slice(0, 2_000),
  }));

  const requestBody = {
    action: params.action,
    question: trimmedQuestion,
    pageTitle: params.pageTitle.trim().slice(0, 300),
    pageUrl: params.pageUrl.trim().slice(0, 2_000),
    pageText: sentPageText,
    history: recentHistory,
  };

  const byteLength = new TextEncoder().encode(JSON.stringify(requestBody)).byteLength;

  return {
    requestBody,
    wasTruncated,
    originalChars,
    sentChars: sentPageText.length,
    byteLength,
  };
}

export function formatAssistantErrorMessage(error: AiServerError): string {
  switch (error.code) {
    case 'NETWORK':
      return 'Could not reach the LayersLift server. Make sure it is running on localhost:8787. Your question was kept.';
    case 'TIMEOUT':
      return 'The AI server timed out before replying. Your question was kept.';
    case 'RATE_LIMITED':
      return error.message || 'Rate limit reached. Wait a moment and try again.';
    case 'MISSING_KEY':
      return 'Server has no GEMINI_API_KEY configured in server/.env.';
    case 'EMPTY_RESPONSE':
    case 'TRUNCATED_EMPTY':
    case 'BLOCKED_RESPONSE':
      return error.message;
    case 'ABORTED':
      return 'Request cancelled. Your question was kept.';
    default:
      return error.message;
  }
}
