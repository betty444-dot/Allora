// Help Assistant contract (SDS §7.8), shared by server and client.
import { z } from 'zod';

/**
 * Navigation targets the assistant may link to. The assistant writes `[[nav:PATH]]`; the client
 * renders a link only when PATH is one of these, so it can never produce any other URL or action.
 */
export const NAV_TARGETS = [
  '/',
  '/get-started',
  '/services',
  '/dashboard',
  '/report',
  '/connect/healthcare',
  '/connect/psychosocial',
  '/connect/protection',
  '/partner/register',
  '/partner',
  '/partner/listing',
  '/admin',
  '/admin/manual-referrals',
] as const;
export type NavTarget = (typeof NAV_TARGETS)[number];

export const isNavTarget = (p: string): p is NavTarget => (NAV_TARGETS as readonly string[]).includes(p);

/** Matches `[[nav:/path]]` and `[[legal:entry-id]]` markers in assistant text. */
export const ASSISTANT_MARKER = /\[\[(nav|legal):([^\]\s]{1,120})\]\]/g;

const fieldRef = z.object({
  label: z.string().trim().min(1).max(200),
  help: z.string().trim().max(800).optional(),
});

export const assistantChatSchema = z.object({
  /** Chat history kept in browser memory only; the server never stores it. */
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(4000) }))
    .min(1)
    .max(20)
    .refine((m) => m[m.length - 1].role === 'user', 'LAST_MESSAGE_MUST_BE_USER'),
  /** Current route with ids replaced by `:id`. */
  route: z.string().max(200).regex(/^\/[A-Za-z0-9\-_/:]*$/),
  language: z.enum(['am', 'en']),
  /** Static UI text (label and help) of the field she last focused or asked about. Never its value. */
  focusedField: fieldRef.optional(),
  /** Labels and help text of the fields on the current page. Never their values. */
  pageFields: z.array(fieldRef).max(40).default([]),
});
export type AssistantChatInput = z.input<typeof assistantChatSchema>;

export interface AssistantLegalRef {
  id: string;
  instrument: string;
  article: string;
  sourceUrl: string;
}

/** Server-sent events on `POST /api/assistant/chat`. */
export type AssistantEvent =
  | { type: 'meta'; legal: AssistantLegalRef[] }
  | { type: 'delta'; text: string }
  | { type: 'done' }
  | { type: 'error'; code: 'AI_UNAVAILABLE' | 'AI_FAILED' };
