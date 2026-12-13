import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

/** Static UI text of a field: its label and help. Field values are never sent to the assistant. */
export interface FieldRef {
  id: string;
  label: string;
  help?: string;
}

interface AssistantState {
  open: boolean;
  setOpen: (open: boolean) => void;
  /** The field she last focused or asked about. */
  focusedField: FieldRef | null;
  setFocusedField: (f: FieldRef | null) => void;
  /** "Ask about this field": opens the panel and asks about it. */
  askAbout: (field: FieldRef) => void;
  /** A question waiting to be sent when the panel opens; consumed by HelpAssistant. */
  pending: { question: string; field: FieldRef } | null;
  clearPending: () => void;
  /** Fields mounted on the current page (label and help only). */
  registerField: (f: FieldRef) => () => void;
  pageFields: () => FieldRef[];
}

const AssistantContext = createContext<AssistantState | null>(null);

export function AssistantProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [focusedField, setFocusedField] = useState<FieldRef | null>(null);
  const [pending, setPending] = useState<{ question: string; field: FieldRef } | null>(null);
  const registry = useRef(new Map<string, FieldRef>());

  const askAbout = useCallback((field: FieldRef) => {
    setFocusedField(field);
    setPending({ question: field.label, field });
    setOpen(true);
  }, []);
  const clearPending = useCallback(() => setPending(null), []);
  const registerField = useCallback((f: FieldRef) => {
    registry.current.set(f.id, f);
    return () => {
      if (registry.current.get(f.id) === f) registry.current.delete(f.id);
    };
  }, []);
  const pageFields = useCallback(() => [...registry.current.values()], []);

  const value = useMemo(
    () => ({ open, setOpen, focusedField, setFocusedField, askAbout, pending, clearPending, registerField, pageFields }),
    [open, focusedField, askAbout, pending, clearPending, registerField, pageFields],
  );
  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}

export function useAssistant() {
  const ctx = useContext(AssistantContext);
  if (!ctx) throw new Error('useAssistant must be used inside AssistantProvider');
  return ctx;
}
