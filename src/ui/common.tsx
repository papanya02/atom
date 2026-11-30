import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { LuX } from 'react-icons/lu';
import * as store from '../core/store';
import type { Viewport } from '../engine/viewport';

export const useStore = () => useSyncExternalStore(store.subscribe, store.getState);

export const viewportRef: { current: Viewport | null } = { current: null };

export function useMedia(query: string) {
  const [match, setMatch] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const fn = () => setMatch(m.matches);
    fn();
    m.addEventListener('change', fn);
    return () => m.removeEventListener('change', fn);
  }, [query]);
  return match;
}

export function IconButton({ icon, label, hint, active, text, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon: React.ReactNode; label: string; hint?: string; active?: boolean; text?: boolean }) {
  return (
    <button type="button" {...rest} className={`icon-btn ${text ? 'with-text' : ''} ${active ? 'active' : ''} ${rest.className ?? ''}`}
      aria-label={label} aria-pressed={active} title={hint ? `${label} (${hint})` : label}>
      {icon}{text && <span>{label}</span>}
    </button>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => previous?.focus();
  }, []);
  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
          if (e.key !== 'Tab') return;
          const items = [...ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled),input,select,a[href]')].filter((x) => x.offsetParent);
          const first = items[0], last = items[items.length - 1];
          if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last?.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
        }}>
        <header><h2>{title}</h2><IconButton icon={<LuX />} label="Close" onClick={onClose} /></header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

/** Text input that commits on Enter or blur, so each edit is a single undo step. */
export function CommitInput({ value, onCommit, numeric, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: string | number; onCommit: (v: string) => void; numeric?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  return (
    <input {...rest} inputMode={numeric ? 'decimal' : undefined} value={draft ?? String(value)}
      onFocus={(e) => { cancelled.current = false; e.currentTarget.select(); }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (!cancelled.current && draft !== null && draft !== String(value)) onCommit(draft); setDraft(null); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') { cancelled.current = true; setDraft(null); e.currentTarget.blur(); }
      }} />
  );
}

export function download(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const Logo = () => (
  <svg className="logo" viewBox="0 0 32 32" aria-hidden="true">
    <path d="M16 3.5 27 9.8v12.4L16 28.5 5 22.2V9.8Z" fill="none" stroke="#8b75f6" strokeWidth="1.8" strokeLinejoin="round" />
    <path d="M5 9.8 16 16l11-6.2M16 16v12.5" fill="none" stroke="#8b75f6" strokeWidth="1.2" opacity=".45" />
    <circle cx="16" cy="16" r="3.4" fill="#48d5d0" />
  </svg>
);
