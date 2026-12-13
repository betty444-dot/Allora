// Help Assistant (SDS §7.8): POST /assistant/chat streams the reply as server-sent events.
// No tools are given to the model, so it cannot act; the history lives in the browser only and
// nothing here is stored or logged (no bodies, prompts or model output).
import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { asyncHandler } from '../../lib/http';
import { getLlm, type LlmChatMessage } from '../../lib/llm';
import { retrieveLegal, systemGuide } from '../../lib/knowledge';
import { assistantChatSchema, type AssistantEvent } from '../../shared/assistant';
import { buildSystemPrompt } from './prompt';
import { survivorSummary } from './context';

export const assistantRouter = Router();

const limiter = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false });

/** The Messages API expects user/assistant turns to alternate, starting with the user. */
function normalise(messages: LlmChatMessage[]): LlmChatMessage[] {
  const out: LlmChatMessage[] = [];
  for (const m of messages) {
    if (out.length === 0 && m.role !== 'user') continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += `\n\n${m.content}`;
    else out.push({ ...m });
  }
  return out;
}

function send(res: Response, event: AssistantEvent) {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

assistantRouter.post(
  '/assistant/chat',
  limiter,
  asyncHandler(async (req, res) => {
    const input = assistantChatSchema.parse(req.body);
    const role = req.user?.role;
    const lastUser = input.messages[input.messages.length - 1].content;

    // Retrieval (SDS §8.1): only IN_FORCE entries are ever returned, so only those can be cited.
    const legal = retrieveLegal([lastUser, input.focusedField?.label ?? '', input.route], 4);
    // Survivor context only when signed in as a survivor (SDS §9).
    const survivor = role === 'SURVIVOR' && req.user ? await survivorSummary(req.user.id) : null;

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    send(res, {
      type: 'meta',
      legal: legal.map((e) => ({ id: e.id, instrument: e.instrument, article: e.article, sourceUrl: e.sourceUrl })),
    });

    const llm = getLlm();
    if (!llm) {
      send(res, { type: 'error', code: 'AI_UNAVAILABLE' });
      return res.end();
    }

    const abort = new AbortController();
    res.on('close', () => abort.abort());

    try {
      await llm.streamText({
        system: buildSystemPrompt({
          route: input.route,
          language: input.language,
          role,
          focusedField: input.focusedField,
          pageFields: input.pageFields,
          survivor,
          legal,
          guide: systemGuide(),
        }),
        messages: normalise(input.messages),
        maxTokens: 1200,
        signal: abort.signal,
        onText: (text) => send(res, { type: 'delta', text }),
      });
      if (!abort.signal.aborted) send(res, { type: 'done' });
    } catch {
      if (!abort.signal.aborted) send(res, { type: 'error', code: 'AI_FAILED' });
    }
    res.end();
  }),
);
