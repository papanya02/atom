import React, { useEffect, useRef, useState } from 'react';
import { LuArrowUp, LuCheck, LuEye, LuSettings2, LuSparkles, LuSquare, LuTrash2, LuUndo2, LuX, LuTriangleAlert } from 'react-icons/lu';
import * as ai from '../ai/client';
import type { ChatMessage } from '../core/db';
import { IconButton, useStore } from './common';

const SUGGESTIONS = ['Explain the components in my current project.', 'Show me which pins are currently unused.', 'Add a push button to the breadboard.', 'Connect an LED to GPIO18 through a resistor.'];

function ProposalCard({ m, onReveal }: { m: ChatMessage; onReveal?: () => void }) {
  const a = ai.useAi();
  useStore(); // re-validate when the project changes
  const run = m.status === 'pending' ? ai.evaluate(m.proposal) : null;
  const steps = run && 'steps' in run ? run.steps : null;
  const previewing = a.previewing === m.id;
  return (
    <div className={`proposal ${m.status ?? ''}`}>
      <header><LuSparkles /><b>Proposed changes</b><span>{m.status === 'pending' ? (previewing ? 'Previewing' : 'Waiting') : m.status ?? 'Applied earlier'}</span></header>
      {steps && <ol>{steps.map((s, i) => <li key={i} className={s.error ? 'bad' : ''}>{s.text}{s.error && <em>{s.error}</em>}</li>)}</ol>}
      {run && 'issues' in run && run.issues.map((i, n) => <p key={n} className="issue warning"><LuTriangleAlert /><span>{i.message}</span></p>)}
      {run && !run.ok && <p className="issue error"><LuTriangleAlert /><span>{'error' in run ? run.error : 'This proposal cannot be applied to the current project. Ask the assistant to revise it.'}</span></p>}
      {m.status === 'pending' && (
        <footer>
          <button className="primary" disabled={!run?.ok} onClick={() => ai.apply(m.id)}><LuCheck />Apply changes</button>
          <button onClick={() => ai.cancel(m.id)}><LuX />Cancel</button>
          {run?.ok && <button onClick={() => { if (!previewing) ai.showPreview(m.id); onReveal?.(); }}><LuEye />{onReveal ? 'View in 3D' : previewing ? 'Shown in 3D' : 'Preview'}</button>}
        </footer>
      )}
      {m.status === 'applied' && ai.canUndo(m.id) && <footer><button onClick={() => ai.undoApplied(m.id)}><LuUndo2 />Undo</button></footer>}
    </div>
  );
}

export function AIPanel({ onClose, onSettings, onReveal }: { onClose: () => void; onSettings: () => void; onReveal?: () => void }) {
  const a = ai.useAi();
  const [text, setText] = useState('');
  const [confirm, setConfirm] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const ready = a.enabled && a.configured;
  useEffect(() => { void ai.refreshStatus(); }, []);
  useEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; }, [a.messages]);
  const submit = () => { if (!ready || a.busy || !text.trim()) return; void ai.send(text); setText(''); };

  return (
    <div className="ai">
      <header className="panel-head">
        <div><h2>Assistant</h2><button className="model" onClick={onSettings} title="AI settings"><i className={ready ? 'on' : ''} /><span className="mono">{ready ? a.model : a.enabled ? 'Not connected' : 'Disabled'}</span></button></div>
        <IconButton icon={<LuTrash2 />} label={confirm ? 'Click again to clear' : 'Clear conversation'} className={confirm ? 'danger' : ''} disabled={!a.messages.length}
          onClick={() => { if (confirm) { ai.clearChat(); setConfirm(false); } else { setConfirm(true); setTimeout(() => setConfirm(false), 2500); } }} />
        <IconButton icon={<LuSettings2 />} label="AI settings" onClick={onSettings} />
        <IconButton icon={<LuX />} label="Close assistant" onClick={onClose} />
      </header>
      <div className="messages" ref={list} aria-live="polite">
        {!a.messages.length && (
          <div className="ai-empty">
            <LuSparkles size={22} />
            <h3>Ask about this circuit, or have it changed</h3>
            <p>Every change is shown as a preview first. Nothing is applied without your approval.</p>
            {!ready && (
              <div className="connect-card">
                <p>{a.server === 'offline' ? 'The local ATOM server is not reachable, so AI is unavailable. Editing works as normal.' : a.enabled ? 'Connect a Gemini API key to start. Editing works without it.' : 'AI is switched off.'}</p>
                <button className="primary" onClick={onSettings}>Open AI settings</button>
              </div>
            )}
            {SUGGESTIONS.map((q) => <button key={q} className="suggestion" disabled={!ready} onClick={() => void ai.send(q)}>{q}</button>)}
          </div>
        )}
        {a.messages.map((m, i) => (
          <div key={m.id} className={`msg ${m.role} ${m.error ? 'error' : ''}`}>
            {m.text && <p>{m.text}</p>}
            {!m.text && a.busy && i === a.messages.length - 1 && <p className="thinking"><i /><i /><i /><span>Reading the project</span></p>}
            {!!m.proposal && <ProposalCard m={m} onReveal={onReveal} />}
          </div>
        ))}
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <textarea rows={2} value={text} maxLength={4000} placeholder={ready ? 'Ask ATOM to explain or change the circuit' : 'Connect Gemini in Settings to chat'} aria-label="Message"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
        {a.busy ? <button type="button" className="send" aria-label="Stop" onClick={ai.stop}><LuSquare /></button>
          : <button type="submit" className="send" aria-label="Send" disabled={!ready || !text.trim()}><LuArrowUp /></button>}
      </form>
      <p className="privacy">Messages and a description of this project are sent to Google.</p>
    </div>
  );
}
