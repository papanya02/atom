import React, { useMemo, useState } from 'react';
import { LuCopy, LuExternalLink, LuFocus, LuRotateCw, LuTrash2, LuCable, LuTriangleAlert, LuCircleCheck } from 'react-icons/lu';
import * as store from '../core/store';
import { getDef } from '../core/catalog';
import { WIRE_COLORS, type ComponentInstance, type Vec3 } from '../core/types';
import { connectivity, netSummary, unusedPins, type Connectivity } from '../core/nets';
import { checkCircuit } from '../core/electrical';
import { norm, seatedHoles } from '../core/geometry';
import { useSim } from '../core/runtime';
import { CommitInput, useStore, viewportRef } from './common';

const swatches = (value: string, onPick: (hex: string) => void) => (
  <div className="swatches">
    {WIRE_COLORS.map((c) => <button key={c.hex} className={`swatch ${value === c.hex ? 'on' : ''}`} style={{ background: c.hex }} title={c.name} aria-label={`${c.name} wire`} onClick={() => onPick(c.hex)} />)}
  </div>
);

function Checks({ conn }: { conn: Connectivity }) {
  const s = useStore();
  const issues = checkCircuit(s.project, conn);
  return (
    <section>
      <h3>Basic checks</h3>
      {issues.map((i, n) => (
        <button key={n} className={`issue ${i.level}`} onClick={() => i.component && store.set({ selection: { kind: 'component', id: i.component } })}><LuTriangleAlert /><span>{i.message}</span></button>
      ))}
      {!issues.length && <p className="ok-line"><LuCircleCheck />No problems found by the basic rules.</p>}
      <p className="muted">Looks for shorts, supply conflicts and unprotected LEDs. It does not validate the design electrically.</p>
    </section>
  );
}

function Vector({ label, value, unit, onChange }: { label: string; value: Vec3; unit: string; onChange: (v: Vec3) => void }) {
  return (
    <div className="vector">
      <span>{label} <small>{unit}</small></span>
      {(['X', 'Y', 'Z'] as const).map((axis, i) => (
        <label key={axis} className={`axis-${axis.toLowerCase()}`}>
          <i>{axis}</i>
          <CommitInput numeric aria-label={`${label} ${axis}`} value={+value[i].toFixed(2)} onCommit={(t) => {
            const n = Number(t.replace(',', '.'));
            if (!t.trim() || !Number.isFinite(n) || Math.abs(n) > 100000) return;
            const next = [...value] as Vec3;
            next[i] = n;
            onChange(next);
          }} />
        </label>
      ))}
    </div>
  );
}

function ComponentPanel({ c, conn, onNavigate }: { c: ComponentInstance; conn: Connectivity; onNavigate?: () => void }) {
  const s = useStore();
  const def = getDef(c.type)!;
  const [all, setAll] = useState(false);
  const sim = useSim();
  const wires = s.project.wires.filter((w) => w.from.component === c.id || w.to.component === c.id);
  const seated = seatedHoles(s.project, c);
  const bb = !!def.breadboardColumns;
  const pins = bb ? def.pins.filter((p) => conn.used.has(`${c.id}:${p.id}`)) : def.pins;
  const shown = all ? pins : pins.slice(0, 16);

  return (
    <>
      <section className="title">
        <CommitInput className="name" aria-label="Component label" value={c.label} maxLength={40} onCommit={(v) => v.trim() && store.updateComponent(c.id, { label: v.trim() })} />
        <p>{def.name}</p>
        <div className="actions">
          <button onClick={() => { viewportRef.current?.focus(c.id); onNavigate?.(); }}><LuFocus />Focus</button>
          <button onClick={() => store.rotateSelection(90)}><LuRotateCw />Rotate</button>
          <button onClick={() => store.duplicateSelection()}><LuCopy />Duplicate</button>
          <button className="danger" onClick={() => store.deleteSelection()}><LuTrash2 />Delete</button>
        </div>
      </section>

      {def.props && (
        <section>
          <h3>Properties</h3>
          {def.props.map((p) => (
            <label key={p.key} className="field">
              <span>{p.label}</span>
              {p.type === 'select' ? (
                <select value={c.props[p.key]} onChange={(e) => store.updateComponent(c.id, { props: { [p.key]: Number(e.target.value) } })}>
                  {p.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : p.type === 'range' ? (
                <span className="range">
                  <input type="range" min={p.min} max={p.max} step={p.step} value={c.props[p.key]}
                    onChange={(e) => store.liveUpdate({ ...store.getState().project, components: store.getState().project.components.map((k) => (k.id === c.id ? { ...k, props: { ...k.props, [p.key]: Number(e.target.value) } } : k)) })}
                    onPointerUp={() => store.finish(`Edit ${c.label}`)} onKeyUp={() => store.finish(`Edit ${c.label}`)} onBlur={() => store.finish(`Edit ${c.label}`)} />
                  <b className="mono">{c.props[p.key]}{p.unit}</b>
                </span>
              ) : <CommitInput value={c.props[p.key]} maxLength={32} onCommit={(v) => store.updateComponent(c.id, { props: { [p.key]: v } })} />}
            </label>
          ))}
        </section>
      )}

      <section>
        <h3>Transform</h3>
        <Vector label="Position" unit="mm" value={c.position} onChange={(position) => store.updateComponent(c.id, { position })} />
        <Vector label="Rotation" unit="deg" value={c.rotation} onChange={(r) => store.updateComponent(c.id, { rotation: r.map(norm) as Vec3 })} />
      </section>

      <section>
        <h3>Technical</h3>
        <dl>
          {def.manufacturer && <><dt>Maker</dt><dd>{def.manufacturer}</dd></>}
          <dt>Category</dt><dd>{def.category}</dd>
          <dt>Size, nominal</dt><dd className="mono">{def.size.w} × {def.size.d} × {def.size.h} mm</dd>
          <dt>{bb ? 'Tie points' : 'Pins'}</dt><dd className="mono">{def.pins.length}</dd>
          {def.specs?.filter(([k]) => k !== 'Tie points').map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}
        </dl>
        {def.datasheet && <a className="link" href={def.datasheet} target="_blank" rel="noreferrer">Datasheet <LuExternalLink /></a>}
      </section>

      <section>
        <h3>{bb ? 'Occupied holes' : 'Pinout'}</h3>
        {seated.length > 0 && <p className="ok-line"><LuCircleCheck />{seated.length} of {def.pins.length} pins seated in the breadboard.</p>}
        <table className="pins">
          <tbody>
            {shown.map((p) => {
              const netId = conn.netOf.get(`${c.id}:${p.id}`);
              const net = conn.nets.find((n) => n.id === netId);
              const others = net ? netSummary(net).filter((t) => t !== `${c.label} ${p.name}`) : [];
              const hole = seated.find((h) => h.pin === p.id)?.hole;
              return (
                <tr key={p.id}>
                  <td><span className={`dot ${p.kind}`} title={p.kind} /></td>
                  <td className="mono">{p.name}{p.note && <small>{p.note}</small>}</td>
                  <td className={others.length ? 'linked' : 'muted'} title={others.join(', ')}>
                    {sim.running && sim.result?.volt[`${c.id}:${p.id}`] !== undefined ? `${sim.result.volt[`${c.id}:${p.id}`].toFixed(2)} V · ` : ''}{others.length ? `${others[0]}${others.length > 1 ? ` +${others.length - 1}` : ''}` : conn.used.has(`${c.id}:${p.id}`) ? (hole ? `Hole ${hole.toUpperCase()}` : 'Used') : 'Free'}
                  </td>
                  <td><button aria-label={`Wire from ${p.name}`} title="Wire from this pin" onClick={() => { store.set({ tool: 'wire', wireStart: { component: c.id, pin: p.id }, selection: null }); onNavigate?.(); }}><LuCable /></button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!pins.length && <p className="muted">Nothing connected yet.</p>}
        {pins.length > 16 && <button className="more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${pins.length}`}</button>}
      </section>

      <section>
        <h3>Wires</h3>
        {wires.map((w) => {
          const mine = w.from.component === c.id ? w.from : w.to, other = mine === w.from ? w.to : w.from;
          return <button key={w.id} className="wire-row" onClick={() => store.set({ selection: { kind: 'wire', id: w.id } })}><em style={{ background: w.color }} /><span className="mono">{mine.pin} → {store.pinLabel(other)}</span></button>;
        })}
        {!wires.length && <p className="muted">No wires attached directly to this part.</p>}
      </section>
    </>
  );
}

function WirePanel({ id, conn }: { id: string; conn: Connectivity }) {
  const s = useStore();
  const w = s.project.wires.find((k) => k.id === id)!;
  const net = conn.nets.find((n) => n.id === conn.netOf.get(`${w.from.component}:${w.from.pin}`));
  const update = (patch: Partial<typeof w>) => store.commit('Edit wire', { ...s.project, wires: s.project.wires.map((k) => (k.id === id ? { ...k, ...patch } : k)) });
  const options = (end: 'from' | 'to') => {
    const comp = s.project.components.find((c) => c.id === w[end].component)!;
    return (
      <div className="endpoint">
        <span>{end === 'from' ? 'From' : 'To'}</span>
        <select aria-label={`${end} component`} value={comp.id} onChange={(e) => { const c = s.project.components.find((k) => k.id === e.target.value)!; update({ [end]: { component: c.id, pin: getDef(c.type)!.pins[0].id } }); }}>
          {s.project.components.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        <select aria-label={`${end} pin`} value={w[end].pin} onChange={(e) => {
          const next = { component: comp.id, pin: e.target.value };
          const other = w[end === 'from' ? 'to' : 'from'];
          if (other.component === next.component && other.pin === next.pin) store.log('A wire needs two different pins.', 'warning'); else update({ [end]: next });
        }}>
          {getDef(comp.type)!.pins.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
    );
  };
  return (
    <>
      <section className="title">
        <h2><em className="chip-color" style={{ background: w.color }} />Wire</h2>
        <p>{store.pinLabel(w.from)} → {store.pinLabel(w.to)}</p>
        <div className="actions"><button className="danger" onClick={() => store.deleteSelection()}><LuTrash2 />Delete wire</button></div>
      </section>
      <section><h3>Endpoints</h3>{options('from')}{options('to')}</section>
      <section><h3>Colour</h3>{swatches(w.color, (color) => update({ color }))}</section>
      <section>
        <h3>Net {net?.id}</h3>
        <ul className="net">{net && netSummary(net).map((m) => <li key={m} className="mono">{m}</li>)}</ul>
        {net && !netSummary(net).length && <p className="muted">Only breadboard holes are on this net.</p>}
      </section>
    </>
  );
}

function ProjectPanel({ conn }: { conn: Connectivity }) {
  const s = useStore();
  const bom = new Map<string, number>();
  for (const c of s.project.components) bom.set(c.type, (bom.get(c.type) ?? 0) + 1);
  const unused = unusedPins(s.project, conn).filter((u) => getDef(u.component.type)!.isBoard);
  return (
    <>
      <section className="title">
        <h2>{s.project.name}</h2>
        <p>{s.project.components.length} components · {s.project.wires.length} wires</p>
        <p className="muted">Select a part in the 3D view to inspect it.</p>
      </section>
      <Checks conn={conn} />
      <section>
        <h3>Parts list</h3>
        <dl>{[...bom].map(([t, n]) => <React.Fragment key={t}><dt>{getDef(t)!.name}</dt><dd className="mono">× {n}</dd></React.Fragment>)}</dl>
      </section>
      {unused.map((u) => (
        <section key={u.component.id}>
          <h3>{u.component.label}: unused pins</h3>
          <div className="pin-chips">{u.pins.filter((p) => p.kind === 'gpio' || p.kind === 'analog').map((p) => <span key={p.id} className="mono">{p.id}</span>)}</div>
        </section>
      ))}
    </>
  );
}

export function Inspector({ onNavigate }: { onNavigate?: () => void }) {
  const s = useStore();
  const conn = useMemo(() => connectivity(s.project), [s.project.components, s.project.wires]);
  const c = s.selection?.kind === 'component' ? s.project.components.find((k) => k.id === s.selection!.id) : undefined;
  return (
    <div className="inspector">
      {c ? <ComponentPanel key={c.id} c={c} conn={conn} onNavigate={onNavigate} />
        : s.selection?.kind === 'wire' && s.project.wires.some((w) => w.id === s.selection!.id) ? <WirePanel id={s.selection.id} conn={conn} />
          : <ProjectPanel conn={conn} />}
    </div>
  );
}
