import { EXAMPLES } from '../core/examples';
import React, { useEffect, useRef, useState } from 'react';
import { LuCopy, LuDownload, LuExternalLink, LuEye, LuEyeOff, LuFilePlus2, LuPencil, LuTrash2, LuUpload } from 'react-icons/lu';
import * as store from '../core/store';
import * as ai from '../ai/client';
import { db } from '../core/db';
import { emptyProject, exportFileName, parseProject, serialize, uid } from '../core/project';
import { sampleProject } from '../core/sample';
import type { Project } from '../core/types';
import type { Quality } from '../engine/viewport';
import { CommitInput, download, IconButton, Modal, useStore, viewportRef } from './common';

export async function importFile(file: File) {
  if (file.size > 2_000_000) throw new Error('That file is too large to be an ATOM project.');
  let raw: unknown;
  try { raw = JSON.parse(await file.text()); } catch { throw new Error('That file is not valid JSON.'); }
  const project = parseProject(raw);
  const existing = await db.list().catch(() => [] as Project[]);
  // Never overwrite a stored project with an import.
  if (project.id === store.getState().project.id || existing.some((p) => p.id === project.id)) {
    project.id = uid('p_');
    if (existing.some((p) => p.name === project.name)) project.name = `${project.name} (imported)`.slice(0, 120);
  }
  await store.openProject(project);
  store.log(`Imported “${project.name}”.`);
}

export const exportCurrent = () => {
  const p = store.getState().project;
  download(exportFileName(p), serialize(p));
  store.log(`Exported ${exportFileName(p)}.`);
};

export function Projects({ onClose }: { onClose: () => void }) {
  const s = useStore();
  const [list, setList] = useState<Project[]>([]);
  const [error, setError] = useState('');
  const [renaming, setRenaming] = useState('');
  const [deleting, setDeleting] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const reload = () => db.list().then(setList).catch((e) => setError(`Local storage is unavailable: ${e.message}`));
  useEffect(() => { void store.saveNow().then(reload); }, []);

  const guard = async (fn: () => Promise<unknown>) => { setError(''); try { await fn(); } catch (e) { setError((e as Error).message); } };
  const open = (p: Project) => guard(async () => { if (p.id !== s.project.id) await store.openProject(parseProject(p)); onClose(); });
  const create = (p: Project) => guard(async () => { await store.openProject(p); onClose(); });
  const duplicate = (p: Project) => guard(async () => {
    const now = new Date().toISOString();
    await db.save({ ...p, id: uid('p_'), name: `${p.name} copy`.slice(0, 120), createdAt: now, updatedAt: now });
    await reload();
  });
  const rename = (p: Project, name: string) => guard(async () => {
    setRenaming('');
    if (!name.trim()) return;
    if (p.id === s.project.id) { store.commit('Rename project', { ...store.getState().project, name: name.trim() }); await store.saveNow(); }
    else await db.save({ ...p, name: name.trim(), updatedAt: new Date().toISOString() });
    await reload();
  });
  const remove = (p: Project) => guard(async () => {
    setDeleting('');
    if (p.id === store.getState().project.id) {
      const next = list.find((x) => x.id !== p.id) ?? emptyProject();
      await store.saveNow();
      await store.openProject(next);
    }
    await db.remove(p.id);
    store.log(`Deleted project “${p.name}”.`);
    await reload();
  });

  return (
    <Modal title="Projects" onClose={onClose} wide>
      <div className="row">
        <button className="primary" onClick={() => create(emptyProject())}><LuFilePlus2 />New project</button>
        <button onClick={() => create(sampleProject())}>New from sample</button>
        {EXAMPLES.map((x) => <button key={x.id} title={x.blurb} data-testid={`ex-${x.id}`} onClick={() => create(x.build())}>Example: {x.title}</button>)}
        <button onClick={() => file.current!.click()}><LuUpload />Import .atom</button>
        <button onClick={exportCurrent}><LuDownload />Export current</button>
        <input ref={file} type="file" accept=".atom,application/json" hidden data-testid="import-input" onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void guard(async () => { await importFile(f); onClose(); });
        }} />
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <ul className="projects">
        {list.map((p) => (
          <li key={p.id} className={p.id === s.project.id ? 'current' : ''}>
            {renaming === p.id ? <CommitInput autoFocus aria-label="Project name" value={p.name} maxLength={120} onCommit={(v) => void rename(p, v)} onBlurCapture={() => setTimeout(() => setRenaming(''), 0)} />
              : <button className="open" onClick={() => open(p)}><b>{p.name}</b><span>{p.components.length} parts · {p.wires.length} wires · edited {new Date(p.updatedAt).toLocaleString()}{p.id === s.project.id ? ' · open' : ''}</span></button>}
            {deleting === p.id ? <><button className="danger" onClick={() => remove(p)}>Delete for good</button><button onClick={() => setDeleting('')}>Keep</button></> : <>
              <IconButton icon={<LuPencil />} label={`Rename ${p.name}`} onClick={() => setRenaming(p.id)} />
              <IconButton icon={<LuCopy />} label={`Duplicate ${p.name}`} onClick={() => duplicate(p)} />
              <IconButton icon={<LuDownload />} label={`Export ${p.name}`} onClick={() => download(exportFileName(p), serialize(p))} />
              <IconButton icon={<LuTrash2 />} label={`Delete ${p.name}`} onClick={() => setDeleting(p.id)} />
            </>}
          </li>
        ))}
      </ul>
      <p className="muted">Projects are saved in this browser. Export an .atom file to back up a project or move it to another device.</p>
    </Modal>
  );
}

export function Settings({ onClose, quality, setQuality }: { onClose: () => void; quality: Quality; setQuality: (q: Quality) => void }) {
  const a = ai.useAi();
  const s = useStore();
  const [key, setKey] = useState('');
  const [code, setCode] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { void ai.refreshStatus(); }, []);
  const act = async (name: string, fn: () => Promise<string>) => {
    setBusy(name); setResult(null);
    try { setResult({ ok: true, text: await fn() }); } catch (e) { setResult({ ok: false, text: (e as Error).message }); }
    setBusy('');
  };
  const status = a.server === 'offline' ? 'Server not reachable' : a.server === 'unknown' ? 'Checking…' : !a.paired ? 'Device not paired' : a.configured ? 'Connected' : 'No API key';

  return (
    <Modal title="Settings" onClose={onClose}>
      <h3>Gemini assistant</h3>
      <label className="switch"><span>Enable AI features</span><input type="checkbox" role="switch" checked={a.enabled} onChange={(e) => ai.setEnabled(e.target.checked)} /></label>
      <p className={`status ${a.configured ? 'good' : ''}`} data-testid="ai-status"><i />{status}</p>
      {a.server === 'offline' && <p className="muted">AI needs the local ATOM server. Run <code>node server/index.mjs</code> and open the address it prints.</p>}
      {a.server === 'online' && !a.paired && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void act('pair', async () => { await ai.pair(code); return 'Device paired.'; }); }}>
          <label>Pairing code shown in the server terminal<input value={code} inputMode="numeric" autoComplete="off" placeholder="0000 0000" onChange={(e) => setCode(e.target.value)} /></label>
          <button className="primary" disabled={!a.lan || busy !== '' || code.replace(/\D/g, '').length !== 8}>Pair this device</button>
        </form>
      )}
      {a.paired && a.owner && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void act('connect', async () => { await ai.connect(key); setKey(''); setShow(false); return 'Key accepted by Google.'; }); }}>
          <label>API key
            <span className="key">
              <input type={show ? 'text' : 'password'} value={key} autoComplete="off" spellCheck={false} placeholder={a.configured ? 'A key is held by the server. Paste to replace it.' : 'Paste your Gemini API key'} onChange={(e) => setKey(e.target.value)} />
              <IconButton icon={show ? <LuEyeOff /> : <LuEye />} label={show ? 'Hide key' : 'Show key'} onClick={() => setShow(!show)} />
            </span>
          </label>
          <div className="row">
            <button className="primary" disabled={!key.trim() || busy !== ''}>{busy === 'connect' ? 'Connecting…' : 'Connect'}</button>
            <a className="link" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Get a key in Google AI Studio <LuExternalLink /></a>
          </div>
          <p className="muted">Held in the server’s memory only. It is never saved to disk, to this browser or to project files. Reconnect after restarting the server.</p>
        </form>
      )}
      {a.paired && !a.owner && <p className="muted">For safety, the API key can only be added or removed on the computer running ATOM.</p>}
      {a.paired && (
        <div className="stack">
          <label>Model
            <select value={a.model} disabled={!a.configured} onChange={(e) => { ai.setModel(e.target.value); setResult(null); }}>
              {(a.models.length ? a.models : [{ id: a.model, name: a.model }]).map((m) => <option key={m.id} value={m.id}>{m.name} ({m.id})</option>)}
            </select>
          </label>
          <div className="row">
            <button disabled={!a.configured || busy !== ''} onClick={() => act('test', async () => `${a.model} answered in ${await ai.test()} ms.`)}>{busy === 'test' ? 'Testing…' : 'Test connection'}</button>
            {a.owner && <button className="danger" disabled={!a.configured || busy !== ''} onClick={() => act('forget', async () => { await ai.forget(); return 'Key removed from the server.'; })}>Forget key</button>}
          </div>
        </div>
      )}
      {result && <p className={result.ok ? 'form-ok' : 'form-error'} role="status">{result.text}</p>}

      <h3>3D view</h3>
      <label className="field"><span>Rendering quality</span>
        <select value={quality} onChange={(e) => setQuality(e.target.value as Quality)}>
          <option value="auto">Automatic</option><option value="high">High</option><option value="low">Battery saver (no shadows)</option>
        </select>
      </label>
      <label className="switch"><span>Snap to 2.54 mm grid and holes</span><input type="checkbox" role="switch" checked={s.snap} onChange={(e) => store.set({ snap: e.target.checked })} /></label>
      <label className="switch"><span>Show grid</span><input type="checkbox" role="switch" checked={s.grid} onChange={(e) => { store.set({ grid: e.target.checked }); viewportRef.current?.invalidate(); }} /></label>

      <h3>Keyboard</h3>
      <dl className="keys">
        {[['V M R W I', 'Select, Move, Rotate, Wire, Inspect'], ['Q / E', 'Rotate selection by 90°'], ['Arrows', 'Nudge by 2.54 mm'], ['F / A', 'Focus selection / fit all'], ['1 2 3 0', 'Top, front, isometric, reset'], ['G / S', 'Grid / snap'], ['Del', 'Delete'], ['Ctrl/⌘ D', 'Duplicate'], ['Ctrl/⌘ Z, Y', 'Undo, redo'], ['Ctrl/⌘ S', 'Save now'], ['Esc', 'Cancel']].map(([k, v]) => <React.Fragment key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></React.Fragment>)}
      </dl>
    </Modal>
  );
}
