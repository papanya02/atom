import React, { useEffect, useReducer, useState } from 'react';
import { LuCable, LuPlus, LuSearch, LuCpu, LuToggleRight, LuTrash2 } from 'react-icons/lu';
import { CATALOG, CATEGORIES, getDef } from '../core/catalog';
import { WIRE_COLORS, type ComponentDef } from '../core/types';
import * as store from '../core/store';
import { footprint, freeSpot } from '../core/geometry';
import { onThumbnails, renderThumbnails, thumbnail } from '../engine/thumbnails';
import { useStore, viewportRef } from './common';

export const DRAG_TYPE = 'application/x-atom-component';

export function addFromLibrary(type: string, mobile: boolean) {
  const s = store.getState();
  const def = getDef(type)!;
  // Land near whatever the camera is looking at, in a clear spot on the table.
  const at = freeSpot(s.project, type, viewportRef.current?.target ?? [0, 0]);
  const c = store.addComponent(type, { at });
  if (mobile) store.set({ tool: 'move' });
  const b = footprint(c);
  const v = viewportRef.current;
  if (v) {
    const visible = [[b.minX, b.minZ], [b.maxX, b.maxZ]].length > 0 && (() => {
      const p = v.screenOf(c.id);
      return !!p && p.x > 40 && p.y > 80 && p.x < innerWidth - 40 && p.y < innerHeight - 120;
    })();
    if (!visible || def.breadboardColumns) v.fitAll();
  }
}

export function Library({ mobile, onAdded }: { mobile: boolean; onAdded?: () => void }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>('All');
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const s = useStore();
  useEffect(() => { const off = onThumbnails(refresh); void renderThumbnails(); refresh(); return off; }, []);

  const q = query.trim().toLowerCase();
  const match = (d: ComponentDef) => (category === 'All' || d.category === category) &&
    (!q || `${d.name} ${d.category} ${d.description} ${d.keywords ?? ''}`.toLowerCase().includes(q));
  const found = CATALOG.filter(match);
  const showWires = (category === 'All' || category === 'Infrastructure') && (!q || 'jumper wires cable connect'.includes(q));

  return (
    <div className="library">
      <div className="search">
        <LuSearch />
        <input type="search" placeholder="Search components" aria-label="Search components" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="chips" role="tablist" aria-label="Categories">
        {['All', ...CATEGORIES].map((c) => (
          <button key={c} role="tab" aria-selected={category === c} className={category === c ? 'on' : ''} onClick={() => setCategory(c)}>{c === 'Sensors & actuators' ? 'Sensors' : c}</button>
        ))}
      </div>
      <ul className="catalog">
        {showWires && (
          <li className="part">
            <div className="thumb"><LuCable size={26} /></div>
            <div className="info">
              <b>Jumper wires</b>
              <span>Pick a colour, then click two pins.</span>
              <div className="swatches">
                <button className={`swatch auto ${s.autoColor ? 'on' : ''}`} title="Automatic colour" aria-label="Automatic wire colour" onClick={() => store.set({ autoColor: true })}>A</button>
                {WIRE_COLORS.map((c) => (
                  <button key={c.hex} className={`swatch ${!s.autoColor && s.wireColor === c.hex ? 'on' : ''}`} style={{ background: c.hex }} title={c.name} aria-label={`${c.name} wire`}
                    onClick={() => store.set({ wireColor: c.hex, autoColor: false })} />
                ))}
              </div>
            </div>
            <button className="add" aria-label="Start wiring" title="Start wiring" onClick={() => { store.setTool('wire'); onAdded?.(); }}><LuCable /></button>
          </li>
        )}
        {found.map((d) => (
          <li key={d.type} className="part" draggable={!mobile} data-type={d.type}
            onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, d.type); e.dataTransfer.effectAllowed = 'copy'; }}>
            <div className="thumb">{thumbnail(d.type) ? <img src={thumbnail(d.type)} alt="" draggable={false} /> : <LuCpu />}</div>
            <div className="info">
              <b>{d.name}</b>
              <span>{d.description}</span>
              <small>{d.category}{d.breadboardColumns ? ` · ${d.breadboardColumns >= 60 ? 830 : 400} points` : ` · ${d.pins.length} pins`}</small>
            </div>
            <button className="add" aria-label={`Add ${d.name}`} title={`Add ${d.name}`} onClick={() => { addFromLibrary(d.type, mobile); onAdded?.(); }}><LuPlus /></button>
          </li>
        ))}
        {!found.length && !showWires && <li className="empty">No component matches “{query}”.</li>}
      </ul>
    </div>
  );
}

export function Explorer({ onPick }: { onPick?: () => void }) {
  const s = useStore();
  const { components, wires } = s.project;
  const pick = (kind: 'component' | 'wire', id: string) => { store.set({ selection: { kind, id } }); onPick?.(); };
  const name = (id: string) => components.find((c) => c.id === id)?.label ?? '?';
  return (
    <div className="explorer">
      <h4>Components <i>{components.length}</i></h4>
      <ul>
        {components.map((c) => (
          <li key={c.id} className={s.selection?.id === c.id ? 'on' : ''}>
            <button onClick={() => pick('component', c.id)} onDoubleClick={() => viewportRef.current?.focus(c.id)}>
              {getDef(c.type)!.isBoard ? <LuCpu /> : <LuToggleRight />}<b>{c.label}</b><span>{getDef(c.type)!.name}</span>
            </button>
            <button className="row-del" aria-label={`Delete ${c.label}`} title="Delete" onClick={() => { store.set({ selection: { kind: 'component', id: c.id } }); store.deleteSelection(); }}><LuTrash2 /></button>
          </li>
        ))}
        {!components.length && <li className="empty">Add a part from the library.</li>}
      </ul>
      <h4>Wires <i>{wires.length}</i></h4>
      <ul>
        {wires.map((w) => (
          <li key={w.id} className={s.selection?.id === w.id ? 'on' : ''}>
            <button onClick={() => pick('wire', w.id)}>
              <em style={{ background: w.color }} /><span className="mono">{name(w.from.component)}.{w.from.pin} → {name(w.to.component)}.{w.to.pin}</span>
            </button>
          </li>
        ))}
        {!wires.length && <li className="empty">No wires yet.</li>}
      </ul>
    </div>
  );
}
