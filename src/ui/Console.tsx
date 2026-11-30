import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LuChevronDown, LuChevronUp, LuTriangleAlert } from 'react-icons/lu';
import * as store from '../core/store';
import { getDef } from '../core/catalog';
import { checkCircuit, connectivity, netSummary } from '../core/nets';
import { simulateCircuit } from '../core/physics';
import { FirmwarePanel } from './FirmwarePanel';
import { useAi } from '../ai/client';
import { useStore } from './common';

export function RunControls() {
  const s = useStore();
  const [, tick] = useState(0);
  const [blink, setBlink] = useState<string[]>([]);
  useEffect(() => {
    if (!blink.length) return;
    const t = setInterval(() => {
      const gpio = { ...store.getState().gpio };
      const next = !gpio[blink[0]];
      for (const k of blink) gpio[k] = next;
      store.set({ gpio });
      tick((n) => n + 1);
    }, 500);
    return () => clearInterval(t);
  }, [blink]);

  const conn = useMemo(() => connectivity(s.project), [s.project.components, s.project.wires]);
  const sim = simulateCircuit(s.project, { gpio: s.gpio, pressed: s.pressed }, conn);
  const boards = s.project.components.filter((c) => getDef(c.type)!.isBoard);
  const buttons = s.project.components.filter((c) => c.type === 'button');
  const lit = s.project.components.filter((c) => sim.lit[c.id]);
  const burnt = s.project.components.filter((c) => sim.burnt[c.id]);

  return (
    <div className="run-controls">
      <p className="muted">Electrical preview is live. Saved board sketches execute while Run is active; unpowered circuits stay off.</p>
      {boards.map((b) => {
        const wired = getDef(b.type)!.pins.filter((p) => {
          if (p.kind !== 'gpio' && p.kind !== 'analog') return false;
          const net = conn.nets.find((n) => n.id === conn.netOf.get(b.id + ':' + p.id));
          return !!net && net.members.some((m) => m.component.id !== b.id && !getDef(m.component.type)!.breadboardColumns);
        });
        return (
          <div key={b.id} className="gpio-group">
            <b>{b.label}</b>
            {wired.map((p) => {
              const k = b.id + ':' + p.id;
              const high = s.gpio[k] === true;
              return (
                <span key={k} className="gpio">
                  <button className={high ? 'high' : ''} aria-pressed={high} onClick={() => { setBlink(blink.filter((x) => x !== k)); store.set({ gpio: { ...store.getState().gpio, [k]: !high } }); }}>
                    <span className="mono">{p.id}</span><i>{high ? 'HIGH' : 'LOW'}</i>
                  </button>
                  <button className={'blink ' + (blink.includes(k) ? 'high' : '')} aria-pressed={blink.includes(k)} onClick={() => setBlink(blink.includes(k) ? blink.filter((x) => x !== k) : [...blink, k])}>Blink</button>
                </span>
              );
            })}
            {!wired.length && <span className="muted">No GPIO pins are connected to another component.</span>}
          </div>
        );
      })}
      {buttons.map((b) => (
        <div key={b.id} className="gpio-group">
          <b>{b.label}</b>
          <button className={'hold ' + (s.pressed.includes(b.id) ? 'high' : '')}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); if (!store.getState().pressed.includes(b.id)) store.set({ pressed: [...store.getState().pressed, b.id] }); }}
            onPointerUp={() => store.set({ pressed: store.getState().pressed.filter((x) => x !== b.id) })}
            onPointerCancel={() => store.set({ pressed: store.getState().pressed.filter((x) => x !== b.id) })}
            onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !store.getState().pressed.includes(b.id)) store.set({ pressed: [...store.getState().pressed, b.id] }); }}
            onKeyUp={() => store.set({ pressed: store.getState().pressed.filter((x) => x !== b.id) })}>
            {s.pressed.includes(b.id) ? 'Pressed' : 'Hold to press'}
          </button>
        </div>
      ))}
      <p className="lit-line">{lit.length ? 'Active: ' + lit.map((item) => item.label + (sim.currents[item.id] ? ' · ' + sim.currents[item.id].toFixed(1) + ' mA' : '')).join(', ') : 'No outputs are active.'}</p>
      {burnt.map((item) => <p key={item.id} className="issue error"><LuTriangleAlert /><span>{sim.burnt[item.id]}</span></p>)}
      {sim.warnings.map((w, i) => <p key={i} className={'issue ' + w.level}><LuTriangleAlert /><span>{w.message}</span></p>)}
    </div>
  );
}

type Tab = 'console' | 'connections' | 'checks' | 'ai' | 'run' | 'firmware' | 'serial';

export function BottomPanel({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const s = useStore();
  const ai = useAi();
  const [tab, setTab] = useState<Tab>('console');
  useEffect(() => { if (s.running) { setTab('run'); setOpen(true); } else setTab((t) => (t === 'run' ? 'console' : t)); }, [s.running]);
  const conn = useMemo(() => connectivity(s.project), [s.project.components, s.project.wires]);
  const issues = useMemo(() => checkCircuit(s.project, conn), [conn]);
  const end = useRef<HTMLDivElement>(null);
  const entries = tab === 'ai' ? s.logs.filter((l) => l.level === 'ai') : tab === 'serial' ? s.logs.filter((l) => l.text.startsWith('[Serial')) : s.logs;
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [entries.length, tab, open]);
  const tabs: [Tab, string][] = [...(s.running ? [['run', 'Run'] as [Tab, string]] : []), ['firmware', 'Firmware'], ['console', 'Console'], ['serial', 'Serial'], ['connections', `Connections ${conn.nets.filter((n) => netSummary(n).length > 1).length}`], ['checks', `Checks ${issues.length}`], ['ai', 'AI status']];
  const last = s.logs[s.logs.length - 1];

  return (
    <div className={'bottom ' + (tab === 'firmware' ? 'firmware-open' : '')}>
      <div className="tabs" role="tablist">
        {tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={open && tab === id} className={open && tab === id ? 'on' : ''} onClick={() => { setTab(id); setOpen(true); }}>{label}</button>)}
        {!open && last && <span className="last">{last.text}</span>}
        <button className="toggle" aria-label={open ? 'Collapse panel' : 'Expand panel'} onClick={() => setOpen(!open)}>{open ? <LuChevronDown /> : <LuChevronUp />}</button>
      </div>
      {open && (
        <div className="bottom-body">
          {tab === 'run' && s.running && <RunControls />}
          {tab === 'firmware' && <FirmwarePanel />}
          {tab === 'ai' && <p className="log"><time>now</time><span>Server {ai.server} · {ai.enabled ? (ai.configured ? `connected, ${ai.model}` : 'not connected') : 'disabled'} · {ai.busy ? 'working' : ai.previewing ? 'waiting for approval' : 'idle'}</span></p>}
          {(tab === 'console' || tab === 'ai' || tab === 'serial') && entries.map((l) => <p key={l.id} className={`log ${l.level}`}><time>{l.time}</time><span>{l.text}</span></p>)}
          {tab === 'serial' && !entries.length && <p className="muted">No serial output yet. Run the board sketch to receive Serial.print() and Serial.println() messages.</p>}
          {tab === 'connections' && (
            <table className="nets"><tbody>
              {conn.nets.filter((n) => netSummary(n).length > 1).map((n) => <tr key={n.id}><td className="mono">{n.id}</td><td>{netSummary(n).join('  ↔  ')}</td></tr>)}
            </tbody></table>
          )}
          {tab === 'checks' && (issues.length ? issues.map((i, n) => <p key={n} className={`log ${i.level}`}><time>{i.level}</time><span>{i.message}</span></p>) : <p className="log"><time>ok</time><span>No problems found by the basic rules. This is not an electrical validation.</span></p>)}
          <div ref={end} />
        </div>
      )}
    </div>
  );
}
