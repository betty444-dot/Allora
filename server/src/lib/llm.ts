// LLM adapter (SDS §3.2, §8.4, §14). Server-side only; the provider is swappable by environment:
// Anthropic (default, LLM_API_KEY / LLM_MODEL) or Google Gemini (GEMINI_API_KEY / GEMINI_MODEL).
// Never log prompts or model output: only error class and status.
import Anthropic from '@anthropic-ai/sdk';
import { env } from '../env';

export interface LlmJsonRequest {
  system: string;
  user: string;
  /** JSON Schema the response must follow. */
  jsonSchema: Record<string, unknown>;
  maxTokens?: number;
}

export interface LlmChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface LlmStreamRequest {
  system: string;
  messages: LlmChatMessage[];
  maxTokens?: number;
  /** Called with each text delta as it arrives. */
  onText: (delta: string) => void;
  /** Aborts the upstream call (e.g. when the browser disconnects). */
  signal?: AbortSignal;
}

export interface LlmClient {
  /** Returns the parsed JSON object, or throws LlmError. */
  generateJson(req: LlmJsonRequest): Promise<unknown>;
  /** Streams plain text. Resolves when the reply is complete; throws LlmError on failure. */
  streamText(req: LlmStreamRequest): Promise<void>;
}

export class LlmError extends Error {
  constructor(public code: 'UNAVAILABLE' | 'REFUSED' | 'TRUNCATED' | 'INVALID_OUTPUT' | 'API_ERROR') {
    super(code);
  }
}

export const DEFAULT_LLM_MODEL = 'claude-opus-5-5';

class AnthropicLlmClient implements LlmClient {
  private client: Anthropic;
  private model: string;

  constructor(apiKey: string, model: string) {
    this.client = new Anthropic({ apiKey, timeout: 60_000, maxRetries: 1 });
    this.model = model;
  }

  async generateJson(req: LlmJsonRequest): Promise<unknown> {
    let response: Anthropic.Message;
    try {
      response = await this.client.messages.create({
        model: this.model,
        max_tokens: req.maxTokens ?? 16000,
        system: req.system,
        messages: [{ role: 'user', content: req.user }],
        output_config: { format: { type: 'json_schema', schema: req.jsonSchema } },
      });
    } catch (err) {
      const status = err instanceof Anthropic.APIError ? err.status : undefined;
      const name = err instanceof Error ? err.constructor.name : 'unknown';
      console.error(`[llm] call failed: ${name}${status ? ` (${status})` : ''}`);
      throw new LlmError('API_ERROR');
    }
    if (response.stop_reason === 'refusal') throw new LlmError('REFUSED');
    if (response.stop_reason === 'max_tokens') throw new LlmError('TRUNCATED');
    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    try {
      return JSON.parse(text);
    } catch {
      throw new LlmError('INVALID_OUTPUT');
    }
  }

  async streamText(req: LlmStreamRequest): Promise<void> {
    const stream = this.client.messages.stream(
      {
        model: this.model,
        max_tokens: req.maxTokens ?? 1500,
        system: req.system,
        messages: req.messages,
      },
      { signal: req.signal },
    );
    stream.on('text', (delta) => req.onText(delta));
    let final: Anthropic.Message;
    try {
      final = await stream.finalMessage();
    } catch (err) {
      if (req.signal?.aborted) return;
      const status = err instanceof Anthropic.APIError ? err.status : undefined;
      const name = err instanceof Error ? err.constructor.name : 'unknown';
      console.error(`[llm] stream failed: ${name}${status ? ` (${status})` : ''}`);
      throw new LlmError('API_ERROR');
    }
    if (final.stop_reason === 'refusal') throw new LlmError('REFUSED');
    // max_tokens on a chat reply: the text already streamed stays; the client shows it as is.
  }
}

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const GEMINI_TIMEOUT_MS = 90_000;

interface GeminiPart {
  text?: string;
  thought?: boolean;
}
interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}

const GEMINI_REFUSALS = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION', 'IMAGE_SAFETY']);

/** Google Gemini through its REST API (no extra dependency). The key is sent in a header, never logged. */
class GeminiLlmClient implements LlmClient {
  constructor(
    private apiKey: string,
    private model: string,
  ) {}

  private generationConfig(maxTokens: number, extra: Record<string, unknown> = {}) {
    return {
      maxOutputTokens: maxTokens,
      // Gemini 3 models think by default; "low" keeps replies quick.
      ...(this.model.startsWith('gemini-3') ? { thinkingConfig: { thinkingLevel: 'low' } } : {}),
      ...extra,
    };
  }

  /**
   * POSTs to the model. Retries once on a transient failure (5xx, dropped connection); nothing
   * has been streamed to her yet at this point, so a retry can never duplicate text.
   */
  private async post(method: string, body: unknown, signal?: AbortSignal): Promise<Response> {
    // 429 is a quota limit (often per day on the free tier): retrying cannot help.
    const transient = (status: number) => status >= 500;
    for (let attempt = 1; ; attempt++) {
      const timeout = AbortSignal.timeout(GEMINI_TIMEOUT_MS);
      let res: Response;
      try {
        res = await fetch(`${GEMINI_BASE}/${encodeURIComponent(this.model)}:${method}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
          body: JSON.stringify(body),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch (err) {
        if (signal?.aborted) throw new LlmError('API_ERROR');
        const name = err instanceof Error ? err.name : 'unknown';
        if (attempt < 2 && name !== 'TimeoutError') {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        console.error(`[llm] gemini call failed: ${name}`);
        throw new LlmError('API_ERROR');
      }
      if (res.ok) return res;
      await res.body?.cancel().catch(() => undefined);
      if (attempt < 2 && transient(res.status)) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      console.error(`[llm] gemini call failed (${res.status})`);
      throw new LlmError('API_ERROR');
    }
  }

  /** Throws for blocked or truncated output; returns the visible text (thought parts excluded). */
  private static text(data: GeminiResponse, allowTruncated: boolean): string {
    if (data.promptFeedback?.blockReason) throw new LlmError('REFUSED');
    const candidate = data.candidates?.[0];
    const reason = candidate?.finishReason;
    if (reason && GEMINI_REFUSALS.has(reason)) throw new LlmError('REFUSED');
    if (reason === 'MAX_TOKENS' && !allowTruncated) throw new LlmError('TRUNCATED');
    return (candidate?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');
  }

  async generateJson(req: LlmJsonRequest): Promise<unknown> {
    const res = await this.post('generateContent', {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: 'user', parts: [{ text: req.user }] }],
      generationConfig: this.generationConfig(req.maxTokens ?? 16000, {
        responseMimeType: 'application/json',
        responseJsonSchema: req.jsonSchema,
      }),
    });
    const text = GeminiLlmClient.text((await res.json()) as GeminiResponse, false);
    try {
      return JSON.parse(text);
    } catch {
      throw new LlmError('INVALID_OUTPUT');
    }
  }

  async streamText(req: LlmStreamRequest): Promise<void> {
    const res = await this.post(
      'streamGenerateContent?alt=sse',
      {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: req.messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        generationConfig: this.generationConfig(Math.max(req.maxTokens ?? 1500, 4096)),
      },
      req.signal,
    );
    if (!res.body) throw new LlmError('API_ERROR');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
        let idx;
        while ((idx = buffer.indexOf('\n\n')) >= 0) {
          const event = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          const data = event
            .split('\n')
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trim())
            .join('');
          if (!data) continue;
          let parsed: GeminiResponse;
          try {
            parsed = JSON.parse(data) as GeminiResponse;
          } catch {
            throw new LlmError('INVALID_OUTPUT');
          }
          // A chat reply cut at the token limit keeps what already streamed.
          const delta = GeminiLlmClient.text(parsed, true);
          if (delta) req.onText(delta);
        }
      }
    } catch (err) {
      if (req.signal?.aborted) return;
      if (err instanceof LlmError) throw err;
      console.error(`[llm] gemini stream failed: ${err instanceof Error ? err.name : 'unknown'}`);
      throw new LlmError('API_ERROR');
    }
  }
}

let client: LlmClient | null | undefined;

/**
 * Returns null when no LLM key is configured: every AI feature is optional (SDS §8.4).
 * Provider: LLM_PROVIDER when set; otherwise Anthropic when LLM_API_KEY is set, else Gemini.
 */
export function getLlm(): LlmClient | null {
  if (client === undefined) {
    const provider = env.LLM_PROVIDER ?? (env.LLM_API_KEY ? 'anthropic' : env.GEMINI_API_KEY ? 'gemini' : null);
    if (provider === 'anthropic' && env.LLM_API_KEY) {
      client = new AnthropicLlmClient(env.LLM_API_KEY, env.LLM_MODEL || DEFAULT_LLM_MODEL);
    } else if (provider === 'gemini' && env.GEMINI_API_KEY) {
      client = new GeminiLlmClient(env.GEMINI_API_KEY, env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL);
    } else {
      client = null;
    }
    console.log(`[llm] provider: ${client ? provider : 'none (AI features fall back)'}`);
  }
  return client;
}
