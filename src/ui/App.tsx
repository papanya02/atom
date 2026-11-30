import React, { useEffect, useRef, useState } from 'react';
import {
  LuBox, LuCable, LuCamera, LuCheck, LuCopy, LuDownload, LuEllipsis, LuFolderOpen, LuGrid3X3, LuInfo, LuMagnet, LuMaximize, LuMousePointer2, LuMove,
  LuPanelLeft, LuPanelRight, LuPlay, LuPlus, LuRedo2, LuRotate3D, LuSettings, LuSlidersHorizontal, LuSparkles, LuSquare, LuTrash2, LuUndo2, LuX, LuFocus, LuZoomIn, LuZoomOut, LuRotateCw,
} from 'react-icons/lu';
import * as store from '../core/store';
import * as ai from '../ai/client';
import type { Tool } from '../core/types';
import { PITCH } from '../core/breadboard';
import { Viewport, type Quality } from '../engine/viewport';
import { addFromLibrary, DRAG_TYPE, Explorer, Library } from './Library';
import { Inspector } from './Inspector';
import { BottomPanel, RunControls } from './Console';
import { FirmwarePanel, FirmwareRunner } from './FirmwarePanel';
import { AIPanel } from './AIPanel';
import { exportCurrent, importFile, Projects, Settings } from './Dialogs';
import { CommitInput, IconButton, Logo, useMedia, useStore, viewportRef } from './common';

const TOOLS: { id: Tool; label: string; key: string; icon: React.ReactNode }[] = [
  { id: 'select', label: 'Select', key: 'V', icon: <LuMousePointer2 /> },
  { id: 'move', label: 'Move', key: 'M', icon: <LuMove /> },
  { id: 'rotate', label: 'Rotate', key: 'R', icon: <LuRotate3D /> },
  { id: 'wire', label: 'Wire', key: 'W', icon: <LuCable /> },
  { id: 'inspect', label: 'Inspect', key: 'I', icon: <LuInfo /> },
];

const HINTS: Record<Tool, [string, string]> = {
  select: ['Click to select · drag to orbit · right-drag to pan · double-click to focus', 'Tap to select · long-press for actions'],
  move: ['Drag arrows or the selected part · drag empty space to orbit', 'Drag the selected part or arrows to move it'],
  rotate: ['Drag a ring to rotate the selected part', 'Drag a ring to rotate'],
  wire: ['Click a pin or hole to start a wire', 'Tap a pin or hole to start'],
  inspect: ['Hover a pin to see its net · click a part for details', 'Tap a pin to see its net'],
};

const pref = <T,>(key: string, fallback: T): T => { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } };
const keep = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* optional */ } };

function toggleRun() {
  const s = store.getState();
  ai.cancelPreview();
  if (s.running) { store.set({ running: false, pressed: [], gpio: {} }); store.log('Preview stopped.'); }
  else { store.set({ running: true, selection: null, wireStart: null, pressed: [], gpio: {} }); store.log('Simulation running. Saved firmware controls connected GPIO pins; wired power rails work without code.'); }
}

function useShortcuts(blocked: boolean) {
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (mod && k === 's') { e.preventDefault(); void store.saveNow().then(() => store.log('Project saved.')); return; }
      if (blocked || e.altKey || t.closest('input,textarea,select,[contenteditable]')) return;
      const s = store.getState(), v = viewportRef.current;
      if (mod) {
        if (k === 'z') { e.preventDefault(); e.shiftKey ? store.redo() : store.undo(); }
        if (k === 'y') { e.preventDefault(); store.redo(); }
        if (k === 'd' && !s.running) { e.preventDefault(); store.duplicateSelection(); }
        return;
      }
      if (k === 'escape') { v?.abort(); ai.cancelPreview(); s.wireStart ? store.set({ wireStart: null }) : s.selection ? store.set({ selection: null }) : store.setTool('select'); return; }
      const tool = TOOLS.find((x) => x.key.toLowerCase() === k);
      if (tool) { store.setTool(tool.id); return; }
      if (k === 'g') store.set({ grid: !s.grid });
      if (k === 's') store.set({ snap: !s.snap });
      if (k === 'a') v?.fitAll();
      if (k === 'f' && s.selection?.kind === 'component') v?.focus(s.selection.id);
      if (k === '1') v?.view('top');
      if (k === '2') v?.view('front');
      if (k === '3') v?.view('iso');
      if (k === '0' || k === 'home') v?.view('home');
      if (s.running) return;
      if ((k === 'delete' || k === 'backspace') && s.selection) { e.preventDefault(); store.deleteSelection(); }
      if (k === 'q') store.rotateSelection(-90);
      if (k === 'e') store.rotateSelection(90);
      if (k.startsWith('arrow') && s.selection?.kind === 'component' && !t.closest('[role=separator]')) {
        e.preventDefault();
        const step = e.shiftKey ? PITCH * 5 : PITCH;
        store.nudgeSelection(k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0, k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0);
      }
    };
    addEventListener('keydown', fn);
    return () => removeEventListener('keydown', fn);
  }, [blocked]);
}

interface Menu { id: string; x: number; y: number }

function Stage({ mobile, quality, onMenu }: { mobile: boolean; quality: Quality; onMenu: (m: Menu) => void }) {
  const s = useStore();
  const canvas = useRef<HTMLCanvasElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  const [failure, setFailure] = useState('');
  const [dropping, setDropping] = useState(false);
  const menu = useRef(onMenu);
  menu.current = onMenu;

  useEffect(() => {
    try {
      const v = new Viewport(canvas.current!, host.current!, { onMenu: (id, x, y) => menu.current({ id, x, y }) }, quality);
      v.setStatusElement(status.current);
      viewportRef.current = v;
      return () => { viewportRef.current = null; v.dispose(); };
    } catch (e) { setFailure((e as Error).message); }
  }, []);
  useEffect(() => { viewportRef.current?.setQuality(quality); }, [quality]);

  const selected = s.selection?.kind === 'component';
  return (
    <div className={`stage ${dropping ? 'dropping' : ''}`} ref={host}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDropping(true); } }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        e.preventDefault(); setDropping(false);
        const type = e.dataTransfer.getData(DRAG_TYPE);
        const p = viewportRef.current?.surfacePoint(e.clientX, e.clientY);
        if (type) p ? store.addComponent(type, { at: [p[0], p[2]] }) : addFromLibrary(type, mobile);
      }}>
      <canvas ref={canvas} tabIndex={0} aria-label="3D workspace" />
      {failure && <div className="fatal"><b>3D view unavailable</b><p>{failure}</p><p>Try a current browser with hardware acceleration enabled. Your projects are safe.</p></div>}
      <div className="views" role="toolbar" aria-label="Camera">
        {!mobile && <>
          <button onClick={() => viewportRef.current?.view('top')} title="Top view (1)">Top</button>
          <button onClick={() => viewportRef.current?.view('front')} title="Front view (2)">Front</button>
          <button onClick={() => viewportRef.current?.view('iso')} title="Isometric view (3)">Iso</button>
          <hr />
        </>}
        <IconButton icon={<LuMaximize />} label="Fit project" hint="A" onClick={() => viewportRef.current?.fitAll()} />
        <IconButton icon={<LuCamera />} label="Reset camera" hint="0" onClick={() => viewportRef.current?.view('home')} />
        {mobile ? <>
          <IconButton icon={<LuBox />} label="Isometric view" onClick={() => viewportRef.current?.view('iso')} />
          <IconButton icon={<span className="tiny">TOP</span>} label="Top view" onClick={() => viewportRef.current?.view('top')} />
          <IconButton icon={<span className="tiny">FRT</span>} label="Front view" onClick={() => viewportRef.current?.view('front')} />
          {selected && <IconButton icon={<LuFocus />} label="Focus selection" onClick={() => viewportRef.current?.focus(s.selection!.id)} />}
        </> : <>
          <IconButton icon={<LuZoomIn />} label="Zoom in" onClick={() => viewportRef.current?.zoomBy(0.75)} />
          <IconButton icon={<LuZoomOut />} label="Zoom out" onClick={() => viewportRef.current?.zoomBy(1.33)} />
        </>}
      </div>
      {s.preview ? <div className="banner preview">Preview of AI changes. Nothing is applied yet.<button onClick={ai.cancelPreview}>Hide preview</button></div>
        : s.running ? <div className="banner run">Preview running<button onClick={toggleRun}>Stop</button></div>
          : s.tool === 'wire' && s.wireStart ? <div className="banner">From {store.pinLabel(s.wireStart)}. Choose the second pin.<button onClick={() => store.set({ wireStart: null })}>Cancel</button></div> : null}
      <div className="hud"><span className="hint">{s.running ? 'Press buttons in 3D or use the run controls' : HINTS[s.tool][mobile ? 1 : 0]}</span>{!mobile && <span className="mono coords" ref={status} />}</div>
    </div>
  );
}

function Resizer({ side, width, setWidth }: { side: 'left' | 'right'; width: number; setWidth: (w: number) => void }) {
  const clamp = (w: number) => Math.min(460, Math.max(220, w));
  return (
    <div className={`resizer ${side}`} role="separator" aria-orientation="vertical" aria-label={`Resize ${side} panel`} aria-valuenow={width} tabIndex={0}
      onKeyDown={(e) => { const d = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0; if (d) { e.preventDefault(); setWidth(clamp(width + (side === 'left' ? d : -d))); } }}
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(clamp(side === 'left' ? e.clientX : innerWidth - e.clientX)); }} />
  );
}

type Sheet = null | 'library' | 'project' | 'inspect' | 'ai' | 'run' | 'code' | 'more';

export function App() {
  const s = useStore();
  const a = ai.useAi();
  const mobile = useMedia('(max-width: 899px), (max-height: 540px) and (pointer: coarse), (max-width: 1180px) and (pointer: coarse)');
  const narrow = useMedia('(max-width: 1439px)');
  const [dialog, setDialog] = useState<null | 'projects' | 'settings'>(null);
  const [leftOpen, setLeftOpen] = useState(() => pref('atom.leftOpen', true));
  const [rightOpen, setRightOpen] = useState(() => pref('atom.rightOpen', true));
  const [bottomOpen, setBottomOpen] = useState(() => pref('atom.bottomOpen', innerHeight > 820));
  const [leftW, setLeftW] = useState(() => pref('atom.leftW', narrow ? 268 : 292));
  const [rightW, setRightW] = useState(() => pref('atom.rightW', narrow ? 292 : 320));
  const [leftTab, setLeftTab] = useState<'library' | 'project'>('library');
  const [rightTab, setRightTab] = useState<'inspect' | 'ai'>('inspect');
  const [sheet, setSheet] = useState<Sheet>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [quality, setQualityState] = useState<Quality>(() => pref('atom.quality', 'auto'));
  const setQuality = (q: Quality) => { setQualityState(q); keep('atom.quality', q); };
  useShortcuts(dialog !== null);

  useEffect(() => { keep('atom.leftOpen', leftOpen); keep('atom.rightOpen', rightOpen); keep('atom.bottomOpen', bottomOpen); keep('atom.leftW', leftW); keep('atom.rightW', rightW); }, [leftOpen, rightOpen, bottomOpen, leftW, rightW]);
  useEffect(() => { if (s.ready) void ai.useProjectChat(s.project.id); }, [s.ready, s.project.id]);
  useEffect(() => { void ai.refreshStatus(); }, []);
  useEffect(() => {
    const flush = () => { if (document.visibilityState === 'hidden' && store.getState().saveStatus === 'dirty') void store.saveNow(); };
    const warn = (e: BeforeUnloadEvent) => { if (store.getState().saveStatus !== 'saved') { void store.saveNow(); e.preventDefault(); } };
    document.addEventListener('visibilitychange', flush);
    addEventListener('beforeunload', warn);
    return () => { document.removeEventListener('visibilitychange', flush); removeEventListener('beforeunload', warn); };
  }, []);

  const openAi = () => { if (mobile) setSheet(sheet === 'ai' ? null : 'ai'); else if (rightOpen && rightTab === 'ai') setRightTab('inspect'); else { setRightOpen(true); setRightTab('ai'); } };
  const openSettings = () => { setSheet(null); setDialog('settings'); };
  const saveText = { saved: 'Saved', dirty: 'Unsaved', saving: 'Saving…', error: 'Not saved' }[s.saveStatus];
  const hasSel = !!s.selection;

  const name = (
    <div className="project-name">
      <CommitInput aria-label="Project name" value={s.project.name} maxLength={120} onCommit={(v) => v.trim() && store.commit('Rename project', { ...store.getState().project, name: v.trim() })} />
      <button className={`save ${s.saveStatus}`} data-testid="save-status" title="Save now (Ctrl/⌘ S)" onClick={() => void store.saveNow()}><i /><span>{saveText}</span></button>
    </div>
  );
  const history = (
    <div className="group">
      <IconButton icon={<LuUndo2 />} label="Undo" hint="Ctrl Z" disabled={!s.past.length} onClick={store.undo} />
      <IconButton icon={<LuRedo2 />} label="Redo" hint="Ctrl Y" disabled={!s.future.length} onClick={store.redo} />
    </div>
  );
  const toolButtons = (ids: Tool[]) => TOOLS.filter((t) => ids.includes(t.id)).map((t) => (
    <IconButton key={t.id} icon={t.icon} label={t.label} hint={t.key} text={mobile} active={s.tool === t.id && !s.running} disabled={s.running || !!s.preview} onClick={() => store.setTool(t.id)} />
  ));

  const component = menu && s.project.components.find((c) => c.id === menu.id);
  const act = (fn: () => void) => () => { fn(); setMenu(null); };

  return (
    <div className={`app ${mobile ? 'mobile' : 'desktop'}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
      onDrop={(e) => { const f = e.dataTransfer.files?.[0]; if (f) { e.preventDefault(); void importFile(f).catch((err) => { store.log(err.message, 'error'); setBottomOpen(true); }); } }}>
      <FirmwareRunner />
      <header className="topbar">
        <button className="brand" onClick={() => setDialog('projects')} title="Projects" aria-label="Projects"><Logo /><b>ATOM</b>{!mobile && <LuFolderOpen />}</button>
        {name}
        {history}
        {!mobile && <>
          <div className="group tools" role="toolbar" aria-label="Tools">
            {toolButtons(['select', 'move', 'rotate', 'wire', 'inspect'])}
            <IconButton icon={<LuTrash2 />} label="Delete" hint="Del" disabled={!hasSel || s.running} onClick={store.deleteSelection} />
          </div>
          <div className="group">
            <IconButton icon={<LuGrid3X3 />} label="Grid" hint="G" active={s.grid} onClick={() => store.set({ grid: !s.grid })} />
            <IconButton icon={<LuMagnet />} label="Snap" hint="S" active={s.snap} onClick={() => store.set({ snap: !s.snap })} />
          </div>
          <span className="spacer" />
          <button className={`run-btn ${s.running ? 'on' : ''}`} onClick={() => { toggleRun(); if (!s.running) setBottomOpen(true); }}>{s.running ? <LuSquare /> : <LuPlay />}{s.running ? 'Stop' : 'Run'}</button>
          <button className={`ai-btn ${rightOpen && rightTab === 'ai' ? 'on' : ''}`} onClick={openAi}><LuSparkles />Assistant{a.previewing && <i />}</button>
          <div className="group">
            <IconButton icon={<LuPanelLeft />} label="Left panel" active={leftOpen} onClick={() => setLeftOpen(!leftOpen)} />
            <IconButton icon={<LuPanelRight />} label="Right panel" active={rightOpen} onClick={() => setRightOpen(!rightOpen)} />
            <IconButton icon={<LuSettings />} label="Settings" onClick={openSettings} />
          </div>
        </>}
        {mobile && <>
          <IconButton icon={<LuSparkles />} label="Assistant" className="ai-m" active={sheet === 'ai'} onClick={openAi} />
          <IconButton icon={<LuEllipsis />} label="More" active={sheet === 'more'} onClick={() => setSheet(sheet === 'more' ? null : 'more')} />
        </>}
      </header>

      <div className="work">
        {!mobile && leftOpen && (
          <>
            <aside className="side left" style={{ width: leftW }}>
              <div className="tabs" role="tablist">
                <button role="tab" aria-selected={leftTab === 'library'} className={leftTab === 'library' ? 'on' : ''} onClick={() => setLeftTab('library')}>Library</button>
                <button role="tab" aria-selected={leftTab === 'project'} className={leftTab === 'project' ? 'on' : ''} onClick={() => setLeftTab('project')}>Project</button>
              </div>
              {leftTab === 'library' ? <Library mobile={false} /> : <Explorer />}
            </aside>
            <Resizer side="left" width={leftW} setWidth={setLeftW} />
          </>
        )}
        <main className="center">
          <Stage mobile={mobile} quality={quality} onMenu={setMenu} />
          {!mobile && <BottomPanel open={bottomOpen} setOpen={setBottomOpen} />}
        </main>
        {!mobile && rightOpen && (
          <>
            <Resizer side="right" width={rightW} setWidth={setRightW} />
            <aside className="side right" style={{ width: rightW }}>
              <div className="tabs" role="tablist">
                <button role="tab" aria-selected={rightTab === 'inspect'} className={rightTab === 'inspect' ? 'on' : ''} onClick={() => setRightTab('inspect')}>Inspector</button>
                <button role="tab" aria-selected={rightTab === 'ai'} className={rightTab === 'ai' ? 'on' : ''} onClick={() => setRightTab('ai')}>Assistant</button>
              </div>
              {rightTab === 'inspect' ? <Inspector /> : <AIPanel onClose={() => setRightTab('inspect')} onSettings={openSettings} />}
            </aside>
          </>
        )}
      </div>

      {mobile && (
        <>
          {hasSel && !sheet && !s.running && !s.preview && (
            <div className="selection-bar">
              <button onClick={() => setSheet('inspect')}><LuSlidersHorizontal />Details</button>
              {s.selection!.kind === 'component' && <>
                <IconButton icon={<LuRotateCw />} label="Rotate 90 degrees" onClick={() => store.rotateSelection(90)} />
                <IconButton icon={<LuCopy />} label="Duplicate" onClick={store.duplicateSelection} />
              </>}
              <IconButton icon={<LuTrash2 />} label="Delete" onClick={store.deleteSelection} />
              <IconButton icon={<LuCheck />} label="Done" onClick={() => { store.set({ selection: null }); store.setTool('select'); }} />
            </div>
          )}
          <nav className="dock" aria-label="Tools">
            <button className="icon-btn with-text add-part" onClick={() => setSheet(sheet === 'library' ? null : 'library')}><LuPlus /><span>Add</span></button>
            {toolButtons(['select', 'move', 'rotate', 'wire'])}
            <IconButton icon={s.running ? <LuSquare /> : <LuPlay />} label={s.running ? 'Stop' : 'Run'} text active={s.running} onClick={() => { toggleRun(); setSheet(s.running ? null : 'run'); }} />
          </nav>
          {sheet && (
            <section className={`sheet ${sheet}`} role="dialog" aria-label={sheet}>
              {sheet !== 'ai' && (
                <header>
                  {sheet === 'library' || sheet === 'project' ? (
                    <div className="tabs">
                      <button className={sheet === 'library' ? 'on' : ''} onClick={() => setSheet('library')}>Library</button>
                      <button className={sheet === 'project' ? 'on' : ''} onClick={() => setSheet('project')}>In project</button>
                    </div>
                  ) : <h2>{{ inspect: 'Inspector', run: 'Run preview', code: 'Firmware editor', more: 'More', library: '', project: '', ai: '' }[sheet]}</h2>}
                  <IconButton icon={<LuX />} label="Close panel" onClick={() => setSheet(null)} />
                </header>
              )}
              <div className="sheet-body">
                {sheet === 'library' && <Library mobile onAdded={() => setSheet(null)} />}
                {sheet === 'project' && <Explorer onPick={() => setSheet('inspect')} />}
                {sheet === 'inspect' && <Inspector onNavigate={() => setSheet(null)} />}
                {sheet === 'ai' && <AIPanel onClose={() => setSheet(null)} onSettings={openSettings} onReveal={() => setSheet(null)} />}
                {sheet === 'run' && (s.running ? <RunControls /> : <p className="muted pad">The preview is stopped.</p>)}
                {sheet === 'code' && <FirmwarePanel />}
                {sheet === 'more' && (
                  <div className="more-list">
                    <button onClick={() => { setSheet(null); setDialog('projects'); }}><LuFolderOpen />Projects</button>
                    <button onClick={() => setSheet('inspect')}><LuInfo />Inspector and checks</button>
                    <button onClick={() => setSheet('code')}><span className="mono">&lt;/&gt;</span>Firmware editor</button>
                    <button onClick={() => { exportCurrent(); setSheet(null); }}><LuDownload />Export .atom file</button>
                    <button onClick={() => { store.setTool('inspect'); setSheet(null); }}><LuInfo />Inspect pins</button>
                    <button onClick={() => store.set({ grid: !s.grid })}><LuGrid3X3 />Grid: {s.grid ? 'on' : 'off'}</button>
                    <button onClick={() => store.set({ snap: !s.snap })}><LuMagnet />Snap: {s.snap ? 'on' : 'off'}</button>
                    <button onClick={openSettings}><LuSettings />Settings</button>
                  </div>
                )}
              </div>
            </section>
          )}
          {a.previewing && !sheet && (
            <div className="selection-bar approve">
              <button className="primary" onClick={() => ai.apply(a.previewing!)}><LuCheck />Apply</button>
              <button onClick={() => ai.cancel(a.previewing!)}><LuX />Cancel</button>
              <button onClick={() => setSheet('ai')}><LuSparkles />Details</button>
            </div>
          )}
        </>
      )}

      {menu && component && (
        <>
          <div className="menu-scrim" onPointerDown={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }} />
          <div className="context-menu" role="menu" style={{ left: Math.min(menu.x, innerWidth - 200), top: Math.max(8, Math.min(menu.y, innerHeight - 290)) }}>
            <b>{component.label}</b>
            <button role="menuitem" onClick={act(() => viewportRef.current?.focus(component.id))}><LuFocus />Focus</button>
            <button role="menuitem" onClick={act(() => store.setTool('move'))}><LuMove />Move</button>
            <button role="menuitem" onClick={act(() => store.rotateSelection(90))}><LuRotateCw />Rotate 90°</button>
            <button role="menuitem" onClick={act(store.duplicateSelection)}><LuCopy />Duplicate</button>
            <button role="menuitem" onClick={act(() => { if (mobile) setSheet('inspect'); else { setRightOpen(true); setRightTab('inspect'); } })}><LuInfo />Inspect</button>
            <button role="menuitem" className="danger" onClick={act(store.deleteSelection)}><LuTrash2 />Delete</button>
          </div>
        </>
      )}

      {dialog === 'projects' && <Projects onClose={() => setDialog(null)} />}
      {dialog === 'settings' && <Settings onClose={() => setDialog(null)} quality={quality} setQuality={setQuality} />}
    </div>
  );
}
