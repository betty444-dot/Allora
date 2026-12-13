// Voice input and read-back (SDS §7.9).
// - POST /voice/stt: Google Cloud Speech-to-Text (am-ET / en-US), returns the transcript.
// - POST /voice/tts: Microsoft Edge TTS (msedge-tts), streams MP3.
// Audio is never stored. Transcripts and text sent to TTS are never logged: errors log class/code only.
import fs from 'node:fs';
import type { Readable } from 'node:stream';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { env } from '../../env';
import { asyncHandler, HttpError } from '../../lib/http';
import { AMHARIC_VOICES, DEFAULT_AMHARIC_VOICE, STT_MAX_AUDIO_BYTES, sttSchema, ttsSchema } from '../../shared/voice';

export const voiceRouter = Router();

const limiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });
const DEFAULT_EN_VOICE = 'en-US-AriaNeural';

const errName = (err: unknown) => {
  const code = (err as { code?: unknown })?.code;
  return `${err instanceof Error ? err.constructor.name : 'unknown'}${code !== undefined ? ` (${String(code)})` : ''}`;
};

// ---------- Speech-to-text ----------

type SpeechClient = import('@google-cloud/speech').SpeechClient;
let speech: SpeechClient | null | undefined;

/** Lazily creates the Google client; null when no credentials are configured. */
async function getSpeech(): Promise<SpeechClient | null> {
  if (speech === undefined) {
    const creds = env.GOOGLE_APPLICATION_CREDENTIALS;
    if (!creds || !fs.existsSync(creds)) {
      speech = null;
    } else {
      const { SpeechClient } = await import('@google-cloud/speech');
      speech = new SpeechClient();
    }
  }
  return speech;
}

voiceRouter.post(
  '/voice/stt',
  limiter,
  asyncHandler(async (req, res) => {
    const input = sttSchema.parse(req.body);
    const audio = Buffer.from(input.audio, 'base64');
    if (audio.length === 0 || audio.length > STT_MAX_AUDIO_BYTES) throw new HttpError(413, 'AUDIO_TOO_LARGE');

    const client = await getSpeech();
    if (!client) throw new HttpError(503, 'STT_UNAVAILABLE');
    try {
      const [response] = await client.recognize({
        config: {
          encoding: 'WEBM_OPUS',
          sampleRateHertz: 48000,
          languageCode: input.language,
          enableAutomaticPunctuation: true,
        },
        audio: { content: audio.toString('base64') },
      });
      const transcript = (response.results ?? [])
        .map((r) => r.alternatives?.[0]?.transcript ?? '')
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      res.json({ transcript });
    } catch (err) {
      console.error(`[voice] stt failed: ${errName(err)}`);
      throw new HttpError(502, 'STT_FAILED');
    }
  }),
);

// ---------- Text-to-speech ----------

/** msedge-tts wraps the input in SSML, so the text must be XML-escaped. */
const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/**
 * Starts synthesis and waits for the first audio chunk, so a failing voice can be detected before
 * any response bytes are sent and the next voice tried.
 */
async function startSynthesis(voice: string, text: string): Promise<{ first: Buffer; stream: Readable; tts: MsEdgeTTS }> {
  const tts = new MsEdgeTTS({ enableLogger: false, connectionTimeoutMs: 8000, synthesisTimeoutMs: 20000 });
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(xmlEscape(text));
    const first = await new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('TTS_TIMEOUT')), 15000);
      const done = (fn: () => void) => {
        clearTimeout(timer);
        audioStream.off('data', onData);
        audioStream.off('error', onError);
        audioStream.off('end', onEnd);
        fn();
      };
      const onData = (chunk: Buffer) => done(() => {
        audioStream.pause();
        resolve(chunk);
      });
      const onError = (err: Error) => done(() => reject(err));
      const onEnd = () => done(() => reject(new Error('TTS_EMPTY')));
      audioStream.on('data', onData);
      audioStream.once('error', onError);
      audioStream.once('end', onEnd);
    });
    return { first, stream: audioStream, tts };
  } catch (err) {
    tts.close();
    throw err;
  }
}

voiceRouter.post(
  '/voice/tts',
  limiter,
  asyncHandler(async (req, res) => {
    const input = ttsSchema.parse(req.body);
    // Fallback order: her chosen Amharic voice, then the other one. English: the configured voice.
    const voices =
      input.language === 'am'
        ? [input.voice ?? DEFAULT_AMHARIC_VOICE, ...AMHARIC_VOICES.filter((v) => v !== (input.voice ?? DEFAULT_AMHARIC_VOICE))]
        : [env.TTS_EN_VOICE || DEFAULT_EN_VOICE];

    for (const voice of voices) {
      let started: Awaited<ReturnType<typeof startSynthesis>>;
      try {
        started = await startSynthesis(voice, input.text);
      } catch (err) {
        console.error(`[voice] tts voice failed: ${errName(err)}`);
        continue;
      }
      const { first, stream, tts } = started;
      res.status(200);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('X-Voice', voice);
      res.write(first);
      stream.on('error', (err) => {
        console.error(`[voice] tts stream error: ${errName(err)}`);
        res.end();
        tts.close();
      });
      stream.on('end', () => {
        res.end();
        tts.close();
      });
      res.on('close', () => tts.close());
      stream.pipe(res, { end: false });
      stream.resume();
      return;
    }
    throw new HttpError(502, 'TTS_FAILED');
  }),
);
