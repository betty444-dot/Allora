import { useEffect, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpenText, CircleHelp, Loader2, Mic, Square, Volume2 } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { fieldText, insertIntoField, speak, useRecorder, type VoiceErrorCode } from '@/lib/voice';
import { useToast } from './Toast';
import { useAssistant } from './assistantContext';
import { cn } from '@/lib/utils';

interface VoiceFieldProps {
  id: string;
  label: string;
  help?: string;
  required?: boolean;
  error?: string;
  /** "text" fields get microphone and read-back; "choice" fields (and passcodes) get label read-back only. */
  kind?: 'text' | 'choice';
  /** Rendered to the right of the label, e.g. a WithholdToggle. */
  aside?: ReactNode;
  /** Render as a fieldset with legend (for radio/checkbox groups). */
  group?: boolean;
  children: ReactNode;
  className?: string;
}

export function IconAction({
  label,
  onClick,
  children,
  pressed,
  disabled,
  className,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  pressed?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="iconSm"
          aria-label={label}
          aria-pressed={pressed}
          disabled={disabled}
          onClick={onClick}
          className={cn('text-muted-foreground hover:text-primary', className)}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Short, neutral messages for voice problems; typing always keeps working. */
export function useVoiceErrorToast() {
  const { t } = useTranslation();
  const toast = useToast();
  return (code: VoiceErrorCode | 'TTS_FAILED' | 'NOTHING_TO_READ') => toast(t(`voice.err.${code}`), code === 'NOTHING_HEARD' || code === 'NOTHING_TO_READ' ? 'info' : 'error');
}

/** Microphone button: records, transcribes and inserts the text into the input with `targetId`. */
export function VoiceMicButton({ targetId, label, size = 'iconSm' }: { targetId: string; label: string; size?: 'iconSm' | 'icon' }) {
  const { t, i18n } = useTranslation();
  const voiceError = useVoiceErrorToast();
  const rec = useRecorder({
    language: i18n.language === 'am' ? 'am' : 'en',
    onTranscript: (text) => insertIntoField(targetId, text),
    onError: voiceError,
  });
  const recording = rec.state === 'recording';
  const busy = rec.state === 'transcribing';
  const actionLabel = recording ? t('voice.stop', { seconds: rec.seconds }) : busy ? t('voice.transcribing') : label;
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant={recording ? 'rose' : 'ghost'}
            size={size}
            aria-label={actionLabel}
            aria-pressed={recording}
            disabled={busy}
            onClick={rec.toggle}
            className={cn(!recording && 'text-muted-foreground hover:text-primary', recording && 'motion-safe:animate-pulse')}
          >
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : recording ? <Square aria-hidden /> : <Mic aria-hidden />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{actionLabel}</TooltipContent>
      </Tooltip>
      <span className="sr-only" aria-live="polite">
        {recording ? t('voice.recording') : busy ? t('voice.transcribing') : ''}
      </span>
    </>
  );
}

/** Speaker button: reads `getText()` aloud with the server's Edge TTS voices. */
export function VoiceSpeakButton({ label, getText, icon = 'volume' }: { label: string; getText: () => string; icon?: 'volume' | 'book' }) {
  const voiceError = useVoiceErrorToast();
  const read = async () => {
    const text = getText().trim();
    if (!text) return voiceError('NOTHING_TO_READ');
    try {
      await speak(text);
    } catch {
      voiceError('TTS_FAILED');
    }
  };
  return (
    <IconAction label={label} onClick={read}>
      {icon === 'book' ? <BookOpenText aria-hidden /> : <Volume2 aria-hidden />}
    </IconAction>
  );
}

/**
 * VoiceField (SDS §7.9): label, help text, "Ask about this field", microphone and read-back.
 * The control inside must carry `id` (see fieldAria) so dictation and read-back can reach it.
 */
export function VoiceField({ id, label, help, required, error, kind = 'text', aside, group, children, className }: VoiceFieldProps) {
  const { t } = useTranslation();
  const { askAbout, registerField, setFocusedField } = useAssistant();
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const ref = useMemo(() => ({ id, label, help }), [id, label, help]);

  // Lets the Help Assistant know which fields this page has (label and help only, never values).
  useEffect(() => registerField(ref), [ref, registerField]);

  const labelContent = (
    <>
      {label}
      {required ? (
        <span className="ml-1 text-danger" aria-hidden>
          *
        </span>
      ) : (
        <span className="ml-2 text-sm font-normal text-muted-foreground">({t('common.optional')})</span>
      )}
      {required && <span className="sr-only"> ({t('common.required')})</span>}
    </>
  );

  const Wrapper = group ? 'fieldset' : 'div';

  return (
    <Wrapper
      className={cn('space-y-2', className)}
      aria-describedby={group ? [helpId, errorId].filter(Boolean).join(' ') || undefined : undefined}
      onFocusCapture={() => setFocusedField(ref)}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 items-center gap-1">
          {group ? <legend className="text-base font-semibold leading-snug">{labelContent}</legend> : <Label htmlFor={id}>{labelContent}</Label>}
          <IconAction label={t('voice.ask', { field: label })} onClick={() => askAbout(ref)}>
            <CircleHelp aria-hidden />
          </IconAction>
        </div>
        <div className="flex items-center gap-0.5">
          {kind === 'text' && (
            <>
              <VoiceMicButton targetId={id} label={t('voice.mic', { field: label })} />
              <VoiceSpeakButton label={t('voice.readBack', { field: label })} getText={() => fieldText(id)} />
            </>
          )}
          <VoiceSpeakButton icon="book" label={t('voice.readLabel', { field: label })} getText={() => [label, help].filter(Boolean).join('. ')} />
          {aside}
        </div>
      </div>
      {help && (
        <p id={helpId} className="text-sm text-muted-foreground">
          {help}
        </p>
      )}
      {children}
      {error && (
        <p id={errorId} role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </Wrapper>
  );
}

/** aria attributes to spread onto the control inside a VoiceField. */
export function fieldAria(id: string, help?: string, error?: string) {
  return {
    id,
    'aria-describedby': [help ? `${id}-help` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined,
    'aria-invalid': error ? true : undefined,
  } as const;
}
