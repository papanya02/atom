import type { Project } from './types';
import { parseProject } from './project';

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  error?: boolean;
  proposal?: unknown;
  status?: 'pending' | 'applied' | 'cancelled' | 'undone';
}

type StoreName = 'projects' | 'chats' | 'meta';
let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('atom-studio', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('projects', { keyPath: 'id' });
      req.result.createObjectStore('chats');
      req.result.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

async function run<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const db = {
  save: (p: Project) => run('projects', 'readwrite', (s) => s.put(p)),
  async load(id: string): Promise<Project | null> {
    const raw = await run('projects', 'readonly', (s) => s.get(id));
    return raw ? parseProject(raw) : null;
  },
  async list(): Promise<Project[]> {
    const all = (await run('projects', 'readonly', (s) => s.getAll())) as Project[];
    return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },
  async remove(id: string) {
    await run('projects', 'readwrite', (s) => s.delete(id));
    await run('chats', 'readwrite', (s) => s.delete(id));
  },
  saveChat: (id: string, m: ChatMessage[]) => run('chats', 'readwrite', (s) => s.put(m, id)),
  loadChat: async (id: string) => ((await run('chats', 'readonly', (s) => s.get(id))) as ChatMessage[] | undefined) ?? [],
  setLast: (id: string) => run('meta', 'readwrite', (s) => s.put(id, 'lastProject')),
  getLast: () => run('meta', 'readonly', (s) => s.get('lastProject')) as Promise<string | undefined>,
};
