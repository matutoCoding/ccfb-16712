// IndexedDB 持久化: 项目库 + 应用级 KV
import type { Project } from '../types';

const DB_NAME = 'birdstrike-db';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_KV = 'kv';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        const s = db.createObjectStore(STORE_PROJECTS, { keyPath: 'meta.id' });
        s.createIndex('updatedAt', 'meta.updatedAt');
      }
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(db: IDBDatabase, store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export interface ProjectSummary {
  id: string;
  name: string;
  location: string;
  updatedAt: number;
  createdAt: number;
  panelCount: number;
  description?: string;
}

export const storage = {
  async listProjects(): Promise<ProjectSummary[]> {
    const db = await openDb();
    const all = await tx<Project[]>(db, STORE_PROJECTS, 'readonly', (s) => s.getAll() as IDBRequest<Project[]>);
    db.close();
    return all
      .map((p) => ({
        id: p.meta.id,
        name: p.meta.name,
        location: p.meta.location,
        updatedAt: p.meta.updatedAt,
        createdAt: p.meta.createdAt,
        panelCount: p.panels.length,
        description: p.meta.description,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  },

  async getProject(id: string): Promise<Project | undefined> {
    const db = await openDb();
    const p = await tx<Project | undefined>(db, STORE_PROJECTS, 'readonly', (s) => s.get(id) as IDBRequest<Project | undefined>);
    db.close();
    return p;
  },

  async putProject(project: Project): Promise<void> {
    const db = await openDb();
    await tx(db, STORE_PROJECTS, 'readwrite', (s) => s.put(structuredClone(project)));
    db.close();
  },

  async deleteProject(id: string): Promise<void> {
    const db = await openDb();
    await tx(db, STORE_PROJECTS, 'readwrite', (s) => s.delete(id));
    db.close();
  },

  async getKv<T>(key: string): Promise<T | undefined> {
    const db = await openDb();
    const v = await tx<T | undefined>(db, STORE_KV, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
    db.close();
    return v;
  },

  async setKv(key: string, value: unknown): Promise<void> {
    const db = await openDb();
    await tx(db, STORE_KV, 'readwrite', (s) => s.put(value, key));
    db.close();
  },

  async clearAll(): Promise<void> {
    const db = await openDb();
    await tx(db, STORE_PROJECTS, 'readwrite', (s) => s.clear());
    db.close();
  },

  /** 导出单个项目为 JSON 文件 */
  exportProjectFile(project: Project): void {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `${project.meta.name}_防鸟撞评估_${formatDate(project.meta.updatedAt)}.json`);
  },

  /** 从 JSON 文件导入 */
  async importProjectFile(file: File): Promise<Project> {
    const text = await file.text();
    const data = JSON.parse(text) as Project;
    if (data.schemaVersion !== 1 || !data.meta || !Array.isArray(data.panels)) {
      throw new Error('文件不是有效的防鸟撞评估项目');
    }
    return data;
  },
};

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function formatDate(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}
