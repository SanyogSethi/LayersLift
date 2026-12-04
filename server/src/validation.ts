import { z } from 'zod';

export const MAX_PAGE_TEXT_CHARS = 24_000;
export const MAX_QUESTION_CHARS = 2_000;

export const assistantRequestSchema = z
  .object({
    action: z.enum(['ask', 'summarise', 'key_points', 'explain_simply']),
    question: z.string().trim().max(MAX_QUESTION_CHARS).default(''),
    pageTitle: z.string().max(300).default(''),
    pageUrl: z.string().max(2_000).default(''),
    pageText: z.string().trim().min(1, 'Page text is required.').max(MAX_PAGE_TEXT_CHARS),
    history: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          text: z.string().max(4_000),
        }),
      )
      .max(10)
      .default([]),
  })
  .superRefine((val, ctx) => {
    if (val.action === 'ask' && val.question.trim().length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['question'],
        message: 'Enter a question about this page.',
      });
    }
  });

export const explainImageRequestSchema = z.object({
  prompt: z.string().trim().min(1).max(2_000),
  imageBase64: z.string().min(1).max(4_000_000),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
});
