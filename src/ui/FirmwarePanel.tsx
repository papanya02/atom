import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LuCode2, LuDownload, LuPlay, LuSave, LuUpload } from 'react-icons/lu';
import { compileSketch, DEFAULT_BLINK_SKETCH, evaluateSketch, serialMessagesBetween } from '../core/firmware';
import { getDef } from '../core/catalog';
import * as store from '../core/store';
import { useStore } from './common';

export function FirmwareRunner() {
  const s = useStore();
  useEffect(() => {
    if (!s.running) return;
    const boards = s.project.components.filter((c) => getDef(c.type)?.isBoard);
    const plans = boards.flatMap((board) => {
      const code = s.project.programs?.[board.id] ?? '';
      if (!code.trim()) return [];
      const result = compileSketch(code, s.project, board.id);
      if (!result.ok) {
        store.log(board.label + ': ' + result.error, 'error');
        return [];
      }
      result.plan.warnings.forEach((warning) => store.log(board.label + ': ' + warning, 'warning'));
      return [{ board, plan: result.plan }];
    });
    const started = performance.now();
    let last = -1;
    const tick = () => {
      const elapsed = performance.now() - started;
      const outputs: Record<string, boolean> = {};
      for (const { board, plan } of plans) {
        Object.assign(outputs, evaluateSketch(plan, elapsed).gpio);
        for (const message of serialMessagesBetween(plan, last, elapsed)) {
          store.log('[Serial · ' + board.label + ' · ' + plan.baudRate + ' baud] ' + message, 'info');
        }
      }
      if (Object.keys(outputs).length) store.set({ gpio: { ...store.getState().gpio, ...outputs } });
      last = elapsed;
    };
    tick();
    const timer = window.setInterval(tick, 40);
    return () => window.clearInterval(timer);
  }, [s.running, s.project]);
  return null;
}

export function FirmwarePanel() {
  const s = useStore();
  const boards = s.project.components.filter((c) => getDef(c.type)?.isBoard);
  const [selected, setSelected] = useState('');
  const boardId = boards.some((b) => b.id === selected) ? selected : boards[0]?.id ?? '';
  const board = boards.find((b) => b.id === boardId);
  const stored = boardId ? s.project.programs?.[boardId] : undefined;
  const [draft, setDraft] = useState(DEFAULT_BLINK_SKETCH);
  const [message, setMessage] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(boardId ? (s.project.programs?.[boardId] ?? (boardId === 'esp' ? DEFAULT_BLINK_SKETCH : '')) : '');
    setMessage('');
  }, [boardId, s.project.id]);

  const result = useMemo(() => boardId ? compileSketch(draft, s.project, boardId) : null, [boardId, draft, s.project]);
  const saved = !!boardId && stored === draft;

  const save = () => {
    if (!boardId || !board) return;
    store.commit('Save ' + board.label + ' firmware', {
      ...store.getState().project,
      programs: { ...(store.getState().project.programs ?? {}), [boardId]: draft },
    });
    setMessage('Sketch saved in this .atom project.');
    store.log('Saved firmware for ' + board.label + '.');
  };

  const download = () => {
    const blob = new Blob([draft], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (board?.label ?? 'prototype').toLowerCase().replace(/[^a-z0-9_-]+/g, '-') + '.ino';
    a.click();
    URL.revokeObjectURL(url);
    setMessage('Arduino sketch exported.');
  };

  const openFile = async (file?: File) => {
    if (!file) return;
    if (file.size > 80000) { setMessage('File is too large (80 KB maximum).'); return; }
    setDraft(await file.text());
    setMessage('Sketch loaded. Save it to keep it inside the project.');
  };

  const run = () => {
    if (!result?.ok) { setMessage(result?.error ?? 'Select a board first.'); return; }
    save();
    if (!store.getState().running) {
      store.set({ running: true, selection: null, wireStart: null, pressed: [], gpio: {} });
      store.log('Simulation started. Firmware is running on connected boards.');
    }
    setMessage('Simulation is running. Open the Serial tab to see output.');
  };

  return (
    <div className="firmware-panel">
      <div className="firmware-toolbar">
        <label className="firmware-board"><span>Target board</span>
          <select value={boardId} onChange={(e) => setSelected(e.target.value)}>
            {boards.map((b) => <option key={b.id} value={b.id}>{b.label} — {getDef(b.type)!.name}</option>)}
          </select>
        </label>
        <button className="code-action" onClick={save} disabled={!boardId || saved}><LuSave />Save</button>
        <button className="code-action" onClick={() => fileInput.current?.click()}><LuUpload />Open .ino</button>
        <button className="code-action" onClick={download} disabled={!boardId}><LuDownload />Export</button>
        <button className="code-action primary" onClick={run} disabled={!boardId || !result?.ok}><LuPlay />Run</button>
        <input ref={fileInput} className="visually-hidden" type="file" accept=".ino,.cpp,.h,.txt" onChange={(e) => { void openFile(e.target.files?.[0]); e.currentTarget.value = ''; }} />
      </div>

      {!boards.length ? <div className="firmware-empty"><LuCode2 /><b>No development board in this project</b><span>Add an ESP32, Arduino Uno or Pico from the Library to write firmware.</span></div> : (
        <>
          <textarea className="firmware-editor" spellCheck={false} autoCapitalize="off" autoCorrect="off" value={draft}
            aria-label="Arduino firmware editor" onChange={(e) => { setDraft(e.target.value); setMessage('Unsaved changes'); }} />
          <div className="firmware-footer">
            <span className={result?.ok ? 'firmware-valid' : 'firmware-invalid'}>
              {result?.ok ? '✓ Compiles in ATOM simulator' : '✕ ' + (result?.error ?? 'Select a board')}
            </span>
            <span>{draft.split('\n').length} lines · {draft.length} chars</span>
          </div>
          {result?.ok && result.plan.warnings.map((w, i) => <p key={i} className="firmware-warning">{w}</p>)}
          {message && <p className="firmware-message">{message}</p>}
        </>
      )}
      <p className="firmware-note">This is a safe, built-in Arduino sketch interpreter — not a C++ compiler. Supported now: setup(), loop(), pinMode(), digitalWrite(), analogWrite() as on/off, delay(), delayMicroseconds(), tone() and Serial.print/println(). Conditionals, for/while loops, libraries and flashing a physical board are not implemented yet.</p>
    </div>
  );
}
