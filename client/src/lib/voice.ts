// Voice input and read-back helpers (SDS §7.9). Audio stays in memory and is never stored.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AMHARIC_VOICES, DEFAULT_AMHARIC_VOICE, STT_MAX_SECONDS, TTS_MAX_CHARS } from '@shared/voice';
import { api, ApiError } from './api';

export const VOICE_KEY = 'sb_voice_am';

export function preferredAmharicVoice(): (typeof AMHARIC_VOICES)[number] {
  try {
    const v = localStorage.getItem(VOICE_KEY);
    return (AMHARIC_VOICES as readonly string[]).includes(v ?? '') ? (v as (typeof AMHARIC_VOICES)[number]) : DEFAULT_AMHARIC_VOICE;
  } catch {
    return DEFAULT_AMHARIC_VOICE;
  }
}

/** Text in Ge'ez script is read with an Amharic voice, everything else with the English voice. */
export const textLanguage = (text: string): 'am' | 'en' => (/[ሀ-᎟ⶀ-⷟꬀-꬯]/.test(text) ? 'am' : 'en');

// ---------- Read-back (TTS) ----------

let current: { audio: HTMLAudioElement; url: string; abort: AbortController } | null = null;
const listeners = new Set<(playing: boolean) => void>();
const notify = (playing: boolean) => listeners.forEach((l) => l(playing));

export function stopSpeaking() {
  if (!current) return;
  current.abort.abort();
  current.audio.pause();
  URL.revokeObjectURL(current.url);
  current = null;
  notify(false);
}

/** Plays `text` through the server's Edge TTS. Throws ApiError('TTS_FAILED') when it cannot. */
export async function speak(text: string): Promise<void> {
  stopSpeaking();
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, TTS_MAX_CHARS);
  if (!clean) return;
  const language = textLanguage(clean);
  const abort = new AbortController();
  const res = await fetch('/api/voice/tts', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: clean, language, ...(language === 'am' ? { voice: preferredAmharicVoice() } : {}) }),
    signal: abort.signal,
  }).catch(() => null);
  if (!res || !res.ok) throw new ApiError(res?.status ?? 0, 'TTS_FAILED');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  current = { audio, url, abort };
  audio.onended = () => {
    if (current?.audio === audio) stopSpeaking();
  };
  notify(true);
  try {
    await audio.play();
  } catch {
    stopSpeaking();
    throw new ApiError(0, 'TTS_FAILED');
  }
}

/** True while any read-back is playing (one player for the whole app). */
export function useSpeaking() {
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    listeners.add(setPlaying);
    return () => {
      listeners.delete(setPlaying);
    };
  }, []);
  return playing;
}

// ---------- Voice input (STT) ----------

export type RecorderState = 'idle' | 'recording' | 'transcribing';

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/** Codes surfaced to the UI as short messages; typing always keeps working. */
export type VoiceErrorCode = 'MIC_UNSUPPORTED' | 'MIC_DENIED' | 'STT_UNAVAILABLE' | 'STT_FAILED' | 'NOTHING_HEARD';

/**
 * Records up to 60 s of WebM/Opus with MediaRecorder, then posts it to /api/voice/stt.
 * `onTranscript` receives the text for her to review and edit.
 */
export function useRecorder(opts: {
  language: 'am' | 'en';
  onTranscript: (text: string) => void;
  onError: (code: VoiceErrorCode) => void;
}) {
  const [state, setState] = useState<RecorderState>('idle');
  const [seconds, setSeconds] = useState(0);
  const rec = useRef<{ mr: MediaRecorder; stream: MediaStream; timer: number; tick: number } | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const cleanup = useCallback(() => {
    if (!rec.current) return;
    window.clearTimeout(rec.current.timer);
    window.clearInterval(rec.current.tick);
    rec.current.stream.getTracks().forEach((t) => t.stop());
    rec.current = null;
  }, []);

  const stop = useCallback(() => {
    if (rec.current?.mr.state === 'recording') rec.current.mr.stop();
  }, []);

  const start = useCallback(async () => {
    if (rec.current) return;
    stopSpeaking();
    const supported =
      window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm;codecs=opus');
    if (!supported) return optsRef.current.onError('MIC_UNSUPPORTED');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return optsRef.current.onError('MIC_DENIED');
    }
    const chunks: Blob[] = [];
    const mr = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 32000 });
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    mr.onstop = async () => {
      cleanup();
      const blob = new Blob(chunks, { type: 'audio/webm' });
      chunks.length = 0;
      if (blob.size < 1000) {
        setState('idle');
        return optsRef.current.onError('NOTHING_HEARD');
      }
      setState('transcribing');
      try {
        const audio = await toBase64(blob);
        const { transcript } = await api.post<{ transcript: string }>('/voice/stt', {
          audio,
          language: optsRef.current.language === 'am' ? 'am-ET' : 'en-US',
        });
        if (transcript) optsRef.current.onTranscript(transcript);
        else optsRef.current.onError('NOTHING_HEARD');
      } catch (err) {
        optsRef.current.onError(err instanceof ApiError && err.code === 'STT_UNAVAILABLE' ? 'STT_UNAVAILABLE' : 'STT_FAILED');
      } finally {
        setState('idle');
      }
    };
    setSeconds(0);
    const tick = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    const timer = window.setTimeout(() => mr.state === 'recording' && mr.stop(), STT_MAX_SECONDS * 1000);
    rec.current = { mr, stream, timer, tick };
    mr.start();
    setState('recording');
  }, [cleanup]);

  useEffect(() => () => {
    if (rec.current) {
      rec.current.mr.onstop = null;
      if (rec.current.mr.state === 'recording') rec.current.mr.stop();
      cleanup();
    }
  }, [cleanup]);

  return { state, seconds, start, stop, toggle: state === 'recording' ? stop : start };
}

/**
 * Inserts dictated text into an input or textarea so React and react-hook-form see the change:
 * appended after any existing text, then focused for her to review and edit.
 */
export function insertIntoField(id: string, text: string): boolean {
  const el = document.getElementById(id);
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  const next = el.value.trim() ? `${el.value.replace(/\s+$/, '')} ${text}` : text;
  const max = el.maxLength > 0 ? el.maxLength : Infinity;
  setter?.call(el, next.slice(0, max));
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.focus();
  return true;
}

/** Current text of an input or textarea, for read-back. */
export function fieldText(id: string): string {
  const el = document.getElementById(id);
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : '';
}
