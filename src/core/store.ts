// 应用状态: 当前项目、IndexedDB 自动保存、订阅通知
import type { Project, ProjectMeta } from '../types';
import { storage } from './storage';
import { blankProject } from './seed';
import { uid } from './math';

type Listener = () => void;

const AUTOSAVE_DELAY = 600;
const CURRENT_KEY = 'currentProjectId';

class ProjectStore {
  project: Project | null = null;
  private listeners = new Set<Listener>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  saving = false;
  lastSavedAt = 0;

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }

  /** 标记变更: 刷新 updatedAt, 触发 UI, 调度自动保存 */
  update(mutator?: (p: Project) => void): void {
    if (!this.project) return;
    if (mutator) mutator(this.project);
    this.project.meta.updatedAt = Date.now();
    this.dirty = true;
    this.emit();
    if (this.project.settings.autoSave) this.scheduleSave();
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      void this.saveNow();
    }, AUTOSAVE_DELAY);
  }

  async saveNow(): Promise<void> {
    if (!this.project || !this.dirty) return;
    this.saving = true;
    this.emit();
    try {
      await storage.putProject(this.project);
      this.dirty = false;
      this.lastSavedAt = Date.now();
      await storage.setKv(CURRENT_KEY, this.project.meta.id);
    } finally {
      this.saving = false;
      this.emit();
    }
  }

  async load(id: string): Promise<Project> {
    const p = await storage.getProject(id);
    if (!p) throw new Error('项目不存在');
    this.project = p;
    this.dirty = false;
    await storage.setKv(CURRENT_KEY, id);
    this.emit();
    return p;
  }

  async create(name: string): Promise<Project> {
    const p = blankProject(name);
    this.project = p;
    await storage.putProject(p);
    await storage.setKv(CURRENT_KEY, p.meta.id);
    this.emit();
    return p;
  }

  async openFromData(data: Project, newId = false): Promise<Project> {
    const p: Project = structuredClone(data);
    if (newId) {
      p.meta.id = uid('prj');
      p.meta.name = `${data.meta.name} 副本`;
      p.meta.createdAt = Date.now();
      p.meta.updatedAt = Date.now();
    }
    this.project = p;
    await storage.putProject(p);
    await storage.setKv(CURRENT_KEY, p.meta.id);
    this.emit();
    return p;
  }

  async duplicate(): Promise<Project | null> {
    if (!this.project) return null;
    return this.openFromData(this.project, true);
  }

  close(): void {
    this.project = null;
    this.dirty = false;
    this.emit();
  }

  meta(): ProjectMeta | null {
    return this.project ? this.project.meta : null;
  }
}

export const store = new ProjectStore();
