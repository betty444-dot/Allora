// Voice input and read-back contract (SDS §7.9), shared by server and client.
import { z } from 'zod';

export const STT_LANGUAGES = ['am-ET', 'en-US'] as const;
export const AMHARIC_VOICES = ['am-ET-MekdesNeural', 'am-ET-AmehaNeural'] as const;
export const DEFAULT_AMHARIC_VOICE = AMHARIC_VOICES[0];

/** Up to 60 s of WebM/Opus: ~32 kbit/s is ~240 KB; allow headroom for the browser's own bitrate. */
export const STT_MAX_AUDIO_BYTES = 1_000_000;
export const STT_MAX_SECONDS = 60;
export const TTS_MAX_CHARS = 5000;

export const sttSchema = z.object({
  /** Base64 WebM/Opus recording. */
  audio: z.string().min(16).max(Math.ceil((STT_MAX_AUDIO_BYTES * 4) / 3) + 8),
  language: z.enum(STT_LANGUAGES),
});

export const ttsSchema = z.object({
  text: z.string().trim().min(1).max(TTS_MAX_CHARS),
  language: z.enum(['am', 'en']),
  /** Amharic voice choice from the Voice popover; English uses TTS_EN_VOICE. */
  voice: z.enum(AMHARIC_VOICES).optional(),
});
