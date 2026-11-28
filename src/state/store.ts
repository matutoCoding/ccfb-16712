// 应用全局状态:GPU 设备、当前项目、自动保存、分析调度
import type { AnalysisResult, PanelResult, Project, RiskSummary } from '../core/types';
import { analyzeRetrofit, analyzeProject, retrofitArea, summarize } from '../core/analysis';
import { markSpecialPanels } from '../core/geometry';
import {
  deleteProject,
  exportProjectFile,
  getProject,
  listProjects,
  readImportFile,
  saveProject,
} from '../core/db';
import { createMallProject, createOfficeProject } from '../core/defaults';
import { isWebGPUAvailable, runCPU, runWebGPU } from '../webgpu/compute';
import type { Renderer } from '../webgpu/renderer';

type Listener = () => void;

class AppStore {
  project: Project | null = null;
  device: GPUDevice | null = null;
  renderer: Renderer | null = null;
  backend: 'webgpu' | 'cpu' = 'cpu';
  analyzing = false;
  private listeners = new Set<Listener>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(): void {
    this.listeners.forEach((fn) => fn());
    this.dirty = true;
    this.scheduleSave();
  }

  async initDevice(): Promise<'webgpu' | 'cpu'> {
    if (isWebGPUAvailable() && !this.device) {
      try {
        const adapter = await navigator.gpu.requestAdapter();
        if (adapter) {
          this.device = await adapter.requestDevice();
          this.backend = 'webgpu';
        }
      } catch {
        this.device = null;
      }
    }
    this.backend = this.device ? 'webgpu' : 'cpu';
    return this.backend;
  }

  // ---------- 项目库 ----------
  list = listProjects;
  get = getProject;
  remove = deleteProject;

  async open(id: string): Promise<Project> {
    const p = await getProject(id);
    if (!p) throw new Error('项目不存在');
    this.project = p;
    this.dirty = false;
    this.emit();
    return p;
  }

  create(kind: 'office' | 'mall' | 'blank'): Project {
    const p =
      kind === 'office' ? createOfficeProject() : kind === 'mall' ? createMallProject() : createOfficeProject();
    if (kind === 'blank') {
      p.meta.name = '新建评估项目';
      p.meta.location = '';
      p.panels = [];
      p.environment = [];
      p.masses = [];
    }
    this.project = p;
    this.emit();
    return p;
  }

  async duplicate(): Promise<Project | null> {
    if (!this.project) return null;
    const copy: Project = structuredClone(this.project);
    copy.meta.id = `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
    copy.meta.name = `${this.project.meta.name} - 副本`;
    copy.meta.createdAt = new Date().toISOString();
    copy.meta.updatedAt = new Date().toISOString();
    this.project = copy;
    await this.flushSave();
    this.emit();
    return copy;
  }

  async import(file: File): Promise<Project> {
    const p = await readImportFile(file);
    p.meta.id = `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
    p.meta.updatedAt = new Date().toISOString();
    this.project = p;
    await this.flushSave();
    this.emit();
    return p;
  }

  exportCurrent(): void {
    if (this.project) exportProjectFile(this.project);
  }

  // ---------- 自动保存 ----------
  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flushSave(), 500);
  }

  async flushSave(): Promise<void> {
    if (!this.project || !this.dirty) return;
    await saveProject(this.project);
    this.dirty = false;
  }

  // ---------- 分析 ----------
  async runAnalysis(): Promise<AnalysisResult | null> {
    if (!this.project) return null;
    this.analyzing = true;
    this.emit();
    const project = this.project;
    markSpecialPanels(project.panels, project.settings);

    let panels: PanelResult[];
    let summary: RiskSummary;
    if (this.backend === 'webgpu' && this.device) {
      try {
        ({ panels, summary } = await runWebGPU(this.device, project));
      } catch (err) {
        console.warn('WebGPU compute 失败,回退 CPU', err);
        ({ panels, summary } = runCPU(project));
        this.backend = 'cpu';
      }
    } else {
      ({ panels, summary } = runCPU(project));
    }

    const result: AnalysisResult = {
      config: structuredClone(project.analysisConfig),
      panels,
      summary,
      analyzedAt: new Date().toISOString(),
      backend: this.backend,
    };

    // 改造后复算(若已指定 retrofitGlassId)
    if (project.panels.some((p) => p.retrofitGlassId)) {
      const retrofitPanels = analyzeRetrofit(project);
      result.retrofitPanels = retrofitPanels;
      result.retrofitSummary = summarize(project.panels, retrofitPanels, project.settings);
      result.retrofitSummary.retrofitArea = retrofitArea(project);
      summary.retrofitArea = retrofitArea(project);
    }

    project.result = result;
    this.analyzing = false;
    this.emit();
    return result;
  }

  /** CPU 参考结果(自检页与兜底共用) */
  cpuReference(): { panels: PanelResult[]; summary: RiskSummary } | null {
    if (!this.project) return null;
    return runCPU(this.project);
  }

  /** 纯 CPU 全量分析,不走 GPU(自检对比用) */
  cpuPanels(): PanelResult[] {
    return this.project ? analyzeProject(this.project, 'cpu') : [];
  }
}

export const store = new AppStore();
