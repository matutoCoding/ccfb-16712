// IndexedDB 持久化(项目库)
import type { Project, ProjectMeta } from './types';

const DB_NAME = 'bird-glass-assess-db';
const DB_VERSION = 1;
const STORE = 'projects';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'meta.id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const all = await tx('readonly', (s) => s.getAll() as IDBRequest<Project[]>);
  return all
    .map((p) => p.meta)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getProject(id: string): Promise<Project | undefined> {
  return tx('readonly', (s) => s.get(id) as IDBRequest<Project | undefined>);
}

export async function saveProject(project: Project): Promise<void> {
  project.meta.updatedAt = new Date().toISOString();
  await tx('readwrite', (s) => s.put(structuredClone(project)));
}

export async function deleteProject(id: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(id));
}

/** 导出为 JSON 文件(含全部数据) */
export function exportProjectFile(project: Project): void {
  const payload = {
    format: 'bird-glass-assess',
    schemaVersion: project.schemaVersion,
    exportedAt: new Date().toISOString(),
    project,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${project.meta.name.replace(/[\\/:*?"<>|]/g, '_')}_防鸟撞评估.bga.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function readImportFile(file: File): Promise<Project> {
  return file.text().then((text) => {
    const data = JSON.parse(text);
    if (data?.format !== 'bird-glass-assess' || !data.project?.meta) {
      throw new Error('文件格式不符:不是本系统导出的评估项目');
    }
    return data.project as Project;
  });
}
