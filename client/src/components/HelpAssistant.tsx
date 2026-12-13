import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'framer-motion';
import { Bot, ExternalLink, MessageCircleQuestion, Scale, Send, Square, Volume2, X } from 'lucide-react';
import { ASSISTANT_MARKER, isNavTarget, type AssistantEvent, type AssistantLegalRef, type NavTarget } from '@shared/assistant';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useMe } from '@/lib/queries';
import { speak, stopSpeaking, useSpeaking } from '@/lib/voice';
import { useAssistant, type FieldRef } from './assistantContext';
import { VoiceMicButton, useVoiceErrorToast } from './VoiceField';
import { cn } from '@/lib/utils';

interface Msg {
  role: 'user' | 'assistant';
  text: string;
  /** Verified legal entries the server retrieved for this reply: the only ones that may be cited. */
  legal?: AssistantLegalRef[];
  error?: 'AI_UNAVAILABLE' | 'AI_FAILED' | 'RATE_LIMITED';
  streaming?: boolean;
}

/** Navigation link labels come from the UI's own strings, never from the model. */
const NAV_LABEL: Record<NavTarget, string> = {
  '/': 'common.goHome',
  '/get-started': 'landing.getStarted',
  '/services': 'services.title',
  '/dashboard': 'dashboard.title',
  '/report': 'services.reportTitle',
  '/connect/healthcare': 'services.healthTitle',
  '/connect/psychosocial': 'services.psychTitle',
  '/connect/protection': 'services.protectionTitle',
  '/partner/register': 'landing.partnerCta',
  '/partner': 'partner.inboxTitle',
  '/partner/listing': 'partner.listingTitle',
  '/admin': 'admin.queueTitle',
  '/admin/manual-referrals': 'admin.manualTitle',
};

/** Suggested question chips per page (SDS §7.8). */
function chipsFor(path: string): string[] {
  if (path === '/') return ['chipHowWorks', 'chipShared', 'chipQuickExit', 'chipPartner'];
  if (path.startsWith('/get-started')) return ['chipAlias', 'chipPasscode', 'chipShared'];
  if (path.startsWith('/onboarding')) return ['chipCaseIssue', 'chipWithhold', 'chipWhyProfile', 'chipOngoing'];
  if (path.startsWith('/services')) return ['chipWhichService', 'chipShared', 'chipWhereHelp'];
  if (path.startsWith('/dashboard')) return ['chipWithhold', 'chipWithdraw', 'chipDelete'];
  if (path.startsWith('/report')) return ['chipBriefVersions', 'chipDraft', 'chipLegalInfo', 'chipShared'];
  if (path.startsWith('/connect')) return ['chipConnect', 'chipManual', 'chipShared'];
  if (path.startsWith('/referrals')) return ['chipStatus', 'chipWithdraw'];
  if (path.startsWith('/partner/register')) return ['chipPartnerDocs', 'chipVerify'];
  if (path.startsWith('/partner')) return ['chipPartnerStatus', 'chipPartnerMessage'];
  if (path.startsWith('/admin')) return ['chipVerify', 'chipManualDesk'];
  return ['chipHowWorks', 'chipQuickExit'];
}

/** Route sent as context, with ids replaced. */
const sanitiseRoute = (p: string) => p.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id');

/** Plain text for read-aloud: links become their labels, citations their instrument. */
function plainText(text: string, legal: AssistantLegalRef[] | undefined, label: (p: NavTarget) => string) {
  return text.replace(ASSISTANT_MARKER, (_m, kind: string, value: string) => {
    if (kind === 'nav') return isNavTarget(value) ? label(value) : '';
    const ref = legal?.find((l) => l.id === value);
    return ref ? `${ref.instrument}${ref.article ? `, ${ref.article}` : ''}` : '';
  });
}

/**
 * Renders assistant text. Only whitelisted navigation targets become links and only legal entries the
 * server supplied become citations; any other marker is dropped, and so is a half-streamed one.
 */
function AssistantText({ msg, onNavigate }: { msg: Msg; onNavigate: () => void }) {
  const { t } = useTranslation();
  const text = msg.streaming ? msg.text.replace(/\[\[[^\]]*$/, '') : msg.text;
  const out: ReactNode[] = [];
  let last = 0;
  let cited = false;
  for (const m of text.matchAll(ASSISTANT_MARKER)) {
    out.push(text.slice(last, m.index));
    last = (m.index ?? 0) + m[0].length;
    const [, kind, value] = m;
    if (kind === 'nav' && isNavTarget(value)) {
      out.push(
        <Link key={last} to={value} onClick={onNavigate} className="mx-0.5 inline-flex items-center rounded-full bg-primary px-3 py-0.5 text-sm font-medium text-white underline-offset-2 hover:underline">
          {t(NAV_LABEL[value])}
        </Link>,
      );
    } else if (kind === 'legal') {
      const ref = msg.legal?.find((l) => l.id === value);
      if (ref) {
        cited = true;
        const name = `${ref.instrument}${ref.article ? `, ${ref.article}` : ''}`;
        out.push(
          <span key={last} className="mx-0.5 inline-flex items-center gap-1 rounded-full border border-accent/40 bg-surface px-2 py-0.5 text-sm text-accent-dark">
            <Scale className="size-3.5" aria-hidden />
            {ref.sourceUrl ? (
              <a href={ref.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                {name}
                <ExternalLink className="ml-0.5 inline size-3" aria-hidden />
              </a>
            ) : (
              name
            )}
          </span>,
        );
      }
    }
  }
  out.push(text.slice(last));
  return (
    <>
      <p className="whitespace-pre-line">{out}</p>
      {cited && <p className="mt-2 text-sm text-muted-foreground">{t('report.legalDisclaimer')}</p>}
    </>
  );
}

/** Reads the SSE stream of POST /api/assistant/chat. */
async function streamChat(body: unknown, signal: AbortSignal, onEvent: (e: AssistantEvent) => void): Promise<number> {
  const res = await fetch('/api/assistant/chat', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) return res.status;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n\n')) >= 0) {
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      const data = chunk
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n');
      if (data) onEvent(JSON.parse(data) as AssistantEvent);
    }
  }
  return res.status;
}

/**
 * Help Assistant (SDS §7.8): on every page, streaming replies, suggested questions per page,
 * "Ask about this field", microphone input and read-aloud. It only explains and links; it never acts.
 * Chat history lives in this component's memory only and is never stored on the server.
 */
export function HelpAssistant() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const { open, setOpen, focusedField, setFocusedField, pending, clearPending, pageFields } = useAssistant();
  const { data: me } = useMe();
  const voiceError = useVoiceErrorToast();
  const speaking = useSpeaking();
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const navLabel = useCallback((p: NavTarget) => t(NAV_LABEL[p]), [t]);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
    else stopSpeaking();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  // A new page means a new context: forget the focused field from the previous page.
  useEffect(() => setFocusedField(null), [location.pathname, setFocusedField]);

  // Sign-out or a different account: the in-memory chat must not carry over.
  const who = me ? `${me.role}:${me.alias}` : 'visitor';
  useEffect(() => {
    abortRef.current?.abort();
    setMessages([]);
  }, [who]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const ask = useCallback(
    async (question: string, field?: FieldRef | null) => {
      const text = question.trim();
      if (!text || busy) return;
      setDraft('');
      const history = messages.filter((m) => !m.error && m.text.trim()).slice(-11);
      const userMsg: Msg = { role: 'user', text };
      setMessages((m) => [...m, userMsg, { role: 'assistant', text: '', streaming: true }]);
      setBusy(true);
      const update = (fn: (m: Msg) => Msg) => setMessages((all) => [...all.slice(0, -1), fn(all[all.length - 1])]);

      const abort = new AbortController();
      abortRef.current = abort;
      const ctxField = field ?? focusedField;
      try {
        const status = await streamChat(
          {
            messages: [...history, userMsg].map((m) => ({ role: m.role, content: m.text.slice(0, 4000) })),
            route: sanitiseRoute(location.pathname),
            language: i18n.language === 'am' ? 'am' : 'en',
            focusedField: ctxField ? { label: ctxField.label, help: ctxField.help } : undefined,
            pageFields: pageFields()
              .slice(0, 40)
              .map((f) => ({ label: f.label, help: f.help })),
          },
          abort.signal,
          (e) => {
            if (e.type === 'meta') update((m) => ({ ...m, legal: e.legal }));
            else if (e.type === 'delta') update((m) => ({ ...m, text: m.text + e.text }));
            else if (e.type === 'error') update((m) => ({ ...m, error: e.code }));
          },
        );
        if (status === 429) update((m) => ({ ...m, error: 'RATE_LIMITED' }));
        else if (status !== 200) update((m) => ({ ...m, error: 'AI_FAILED' }));
      } catch {
        if (!abort.signal.aborted) update((m) => ({ ...m, error: m.text ? undefined : 'AI_FAILED' }));
      } finally {
        if (abort.signal.aborted) {
          // Stopped before any text arrived: drop the empty bubble.
          setMessages((all) => {
            const lastMsg = all[all.length - 1];
            return lastMsg.text.trim() ? [...all.slice(0, -1), { ...lastMsg, streaming: false }] : all.slice(0, -1);
          });
        } else {
          update((m) => ({ ...m, streaming: false, error: m.error ?? (m.text.trim() ? undefined : 'AI_FAILED') }));
        }
        if (abortRef.current === abort) abortRef.current = null;
        setBusy(false);
      }
    },
    [busy, messages, focusedField, location.pathname, i18n.language, pageFields],
  );

  // "Ask about this field": ask as soon as the panel is ready.
  useEffect(() => {
    if (!open || !pending || busy) return;
    clearPending();
    void ask(t('assistant.askField', { field: pending.field.label }), pending.field);
  }, [open, pending, busy, clearPending, ask, t]);

  const readAloud = async (m: Msg) => {
    if (speaking) return stopSpeaking();
    try {
      await speak(plainText(m.text, m.legal, navLabel));
    } catch {
      voiceError('TTS_FAILED');
    }
  };

  const closeOnSmallScreens = () => {
    if (window.matchMedia('(max-width: 639px)').matches) setOpen(false);
  };

  return (
    <>
      <AnimatePresence>
        {!open && (
          <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }} className="fixed bottom-5 right-5 z-40">
            <Button variant="ai" size="lg" className="border-[1.5px] border-white/60 bg-gradient-to-br from-accent to-primary shadow-frost" onClick={() => setOpen(true)} aria-haspopup="dialog">
              <MessageCircleQuestion aria-hidden />
              <span>{t('assistant.open')}</span>
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {open && (
          <motion.aside
            role="dialog"
            aria-modal="false"
            aria-labelledby="assistant-title"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'tween', duration: 0.22 }}
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col overflow-hidden border-[1.5px] border-border bg-surface/95 shadow-frost backdrop-blur-md sm:inset-y-3 sm:right-3 sm:rounded-card sm:rounded-tl-blob"
          >
            <div className="flex items-center justify-between gap-2 border-b-[1.5px] border-border/70 bg-gradient-to-br from-panel-light to-accent-soft px-6 py-5 sm:pl-12">
              <div className="flex items-center gap-2">
                <span className="flex size-10 items-center justify-center rounded-full bg-gradient-to-br from-accent to-primary text-white shadow-soft">
                  <Bot className="size-5" aria-hidden />
                </span>
                <h2 id="assistant-title" className="text-xl font-light">
                  {t('assistant.title')}
                </h2>
              </div>
              <Button variant="ghost" size="icon" aria-label={t('common.close')} onClick={() => setOpen(false)}>
                <X aria-hidden />
              </Button>
            </div>

            <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
              <div className="rounded-3xl rounded-tl-md border-[1.5px] border-accent/20 bg-accent-soft p-4">{t('assistant.intro')}</div>
              <div className="space-y-3" aria-live="polite" aria-busy={busy}>
                {messages.map((m, i) => (
                  <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex flex-col items-start gap-1'}>
                    <div
                      className={cn(
                        'max-w-[88%] rounded-3xl px-4 py-3',
                        m.role === 'user' ? 'rounded-tr-md bg-primary text-white' : 'rounded-tl-md bg-muted',
                        m.error && 'border-[1.5px] border-warning/40 bg-warning-soft',
                      )}
                    >
                      {m.role === 'user' ? (
                        <p className="whitespace-pre-line">{m.text}</p>
                      ) : m.error && !m.text ? (
                        <p>{t(`assistant.err.${m.error}`)}</p>
                      ) : m.text ? (
                        <AssistantText msg={m} onNavigate={closeOnSmallScreens} />
                      ) : (
                        <p className="text-muted-foreground">
                          <span className="sr-only">{t('assistant.thinking')}</span>
                          <span aria-hidden className="inline-flex gap-1">
                            <span className="size-2 rounded-full bg-current motion-safe:animate-bounce" />
                            <span className="size-2 rounded-full bg-current [animation-delay:150ms] motion-safe:animate-bounce" />
                            <span className="size-2 rounded-full bg-current [animation-delay:300ms] motion-safe:animate-bounce" />
                          </span>
                        </p>
                      )}
                    </div>
                    {m.role === 'assistant' && m.text && !m.streaming && (
                      <Button variant="ghost" size="sm" onClick={() => readAloud(m)}>
                        {speaking ? <Square aria-hidden /> : <Volume2 aria-hidden />}
                        {speaking ? t('assistant.stopReading') : t('assistant.readAloud')}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2 pt-2">
                {chipsFor(location.pathname).map((c) => (
                  <button
                    key={c}
                    type="button"
                    disabled={busy}
                    onClick={() => ask(t(`assistant.${c}`))}
                    className="min-h-10 rounded-full border-[1.5px] border-accent/35 bg-surface px-4 py-1.5 text-left text-sm font-medium text-accent-dark transition-colors hover:bg-accent-soft disabled:opacity-50"
                  >
                    {t(`assistant.${c}`)}
                  </button>
                ))}
              </div>
            </div>

            <form
              className="space-y-2 border-t-[1.5px] border-border/70 p-4 sm:px-6"
              onSubmit={(e) => {
                e.preventDefault();
                void ask(draft);
              }}
            >
              {focusedField && (
                <p className="flex items-center gap-1 text-sm font-medium text-accent-dark">
                  <span className="min-w-0 truncate">{t('assistant.askingAbout', { field: focusedField.label })}</span>
                  <Button type="button" variant="ghost" size="iconSm" aria-label={t('assistant.clearField')} onClick={() => setFocusedField(null)}>
                    <X aria-hidden />
                  </Button>
                </p>
              )}
              <div className="flex items-center gap-2">
                <VoiceMicButton targetId="assistant-input" label={t('assistant.mic')} size="icon" />
                <label htmlFor="assistant-input" className="sr-only">
                  {t('assistant.placeholder')}
                </label>
                <Input
                  id="assistant-input"
                  ref={inputRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={t('assistant.placeholder')}
                  autoComplete="off"
                  maxLength={4000}
                />
                {busy ? (
                  <Button type="button" variant="outline" size="icon" aria-label={t('assistant.stop')} onClick={() => abortRef.current?.abort()}>
                    <Square aria-hidden />
                  </Button>
                ) : (
                  <Button type="submit" variant="ai" size="icon" aria-label={t('assistant.send')} disabled={!draft.trim()}>
                    <Send aria-hidden />
                  </Button>
                )}
              </div>
              <p className="text-sm text-muted-foreground">{t('assistant.historyNote')}</p>
            </form>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  );
}
