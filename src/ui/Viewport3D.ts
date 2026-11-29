// 3D 视口: canvas 生命周期、相机、渲染循环、面板点选(CPU 射线)
import type { PanelAnalysis, Project, Vec3 } from '../types';
import { OrbitCamera } from '../webgpu/camera';
import { SceneRenderer, type PanelViewMode } from '../webgpu/SceneRenderer';
import { analysis } from '../core/analysisService';
import { quadCenter, rayQuad, v3, type Ray } from '../core/math';
import { h } from './dom';

export class Viewport3D {
  readonly el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private camera = new OrbitCamera();
  private renderer: SceneRenderer | null = null;
  private project: Project | null = null;
  private results: PanelAnalysis[] = [];
  private raf = 0;
  private detachCamera: (() => void) | null = null;
  private resizeObs: ResizeObserver | null = null;
  selectedPanelId: string | null = null;
  onSelect: (panelId: string | null) => void = () => {};
  private mode: PanelViewMode = 'risk';
  private engineBadge: HTMLElement;

  constructor() {
    this.canvas = h('canvas', { class: 'viewport-canvas' });
    this.engineBadge = h('div', { class: 'engine-badge' }, '初始化中…');
    this.el = h('div', { class: 'viewport' }, this.canvas, this.engineBadge);
  }

  setMode(mode: PanelViewMode): void {
    this.mode = mode;
    if (this.renderer) this.renderer.mode = mode;
  }

  async init(): Promise<void> {
    const kind = await analysis.attach(this.canvas);
    this.engineBadge.textContent = kind === 'webgpu' ? 'WebGPU 加速' : 'CPU 回退模式';
    this.engineBadge.classList.add(kind);
    if (kind === 'webgpu' && analysis.gpu) {
      this.renderer = new SceneRenderer(analysis.gpu, this.camera);
      this.renderer.mode = this.mode;
    }
    this.detachCamera = this.camera.attach(this.canvas);
    this.canvas.addEventListener('click', (e) => this.pick(e));

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(this.el);
    this.resize();
    this.loop();
  }

  private resize(): void {
    const rect = this.el.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const hh = Math.max(1, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== hh) {
      this.canvas.width = w;
      this.canvas.height = hh;
    }
    this.camera.aspect = rect.width / Math.max(1, rect.height);
  }

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    if (this.renderer && this.project) {
      this.renderer.render(this.camera.viewProj(), this.camera.position());
    } else if (!this.renderer) {
      this.cpuFallbackDraw();
    }
  };

  /** 无 WebGPU 时的 2D 示意俯视图(保证功能可用) */
  private cpuFallbackDraw(): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx || !this.project) return;
    const w = this.canvas.width;
    const hh = this.canvas.height;
    ctx.clearRect(0, 0, w, hh);
    ctx.fillStyle = '#17202a';
    ctx.fillRect(0, 0, w, hh);
    const scale = Math.min(w, hh) / 220;
    const cx = w / 2;
    const cy = hh / 2;
    const to2d = (p: Vec3): [number, number] => [cx + p[0] * scale, cy + p[2] * scale];

    // 树
    for (const t of this.project.trees) {
      const [x, y] = to2d([t.position[0], 0, t.position[2]]);
      ctx.fillStyle = '#2e7d32';
      ctx.beginPath();
      ctx.arc(x, y, t.radius * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    // 水
    for (const water of this.project.waters) {
      const [x, y] = to2d([water.center[0], 0, water.center[2]]);
      ctx.fillStyle = 'rgba(30,100,150,.7)';
      ctx.fillRect(x - (water.size[0] / 2) * scale, y - (water.size[2] / 2) * scale,
        water.size[0] * scale, water.size[2] * scale);
    }
    // 面板按风险着色
    const resultMap = new Map(this.results.map((r) => [r.panelId, r]));
    for (const p of this.project.panels) {
      const r = resultMap.get(p.id);
      const pts = p.points.map((pt) => to2d(pt));
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
      const score = r?.riskScore ?? 0;
      ctx.fillStyle = scoreColor(score);
      ctx.globalAlpha = 0.85;
      ctx.fill();
      ctx.globalAlpha = 1;
      if (p.id === this.selectedPanelId) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    }
    ctx.fillStyle = '#9fb3c8';
    ctx.font = '14px sans-serif';
    ctx.fillText('CPU 俯视示意(WebGPU 不可用, 计算仍在运行)', 12, hh - 14);
  }

  setScene(project: Project, results: PanelAnalysis[]): void {
    this.project = project;
    this.results = results;
    if (this.renderer && analysis.gpu) {
      // 仅同步渲染用的实体实例; compute 的几何/结果 buffer 由 analysis.analyze 统一管理,
      // 避免重复 syncScene 重建出空结果 buffer 覆盖渲染数据
      this.renderer.syncInstances(project);
      if (!results.length) {
        void this.recompute();
      }
    }
  }

  /** 显式重跑分析并刷新结果 buffer(建筑页等不直接持有分析结果的场景使用) */
  async recompute(): Promise<void> {
    if (!this.project) return;
    this.results = await analysis.analyze(this.project);
  }

  refreshResults(results: PanelAnalysis[]): void {
    this.results = results;
  }

  private pick(e: MouseEvent): void {
    if (!this.project) return;
    const rect = this.canvas.getBoundingClientRect();
    // 用相机射线与面板 quad 求交(CPU)
    const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    const ray = this.screenRay(ndcX, ndcY);
    let best: { id: string; t: number } | null = null;
    for (const p of this.project.panels) {
      const t = rayQuad(ray, p.points);
      if (t !== null && (!best || t < best.t)) best = { id: p.id, t };
    }
    this.selectedPanelId = best?.id ?? null;
    this.onSelect(this.selectedPanelId);
  }

  private screenRay(ndcX: number, ndcY: number): Ray {
    const eye = this.camera.position();
    const target = this.camera.target;
    const forward = v3.normalize(v3.sub(target, eye));
    const right = v3.normalize(v3.cross(forward, [0, 1, 0]));
    const up = v3.cross(right, forward);
    const tan = Math.tan(this.camera.fov / 2);
    const dir = v3.normalize(
      v3.add(
        v3.add(forward, v3.scale(right, ndcX * tan * this.camera.aspect)),
        v3.scale(up, ndcY * tan),
      ),
    );
    return { origin: eye, dir };
  }

  frameProject(project: Project): void {
    if (!project.panels.length) {
      this.camera.target = [0, 10, 0];
      return;
    }
    const centers = project.panels.map((p) => quadCenter(p.points));
    const avg: Vec3 = [
      centers.reduce((s, c) => s + c[0], 0) / centers.length,
      centers.reduce((s, c) => s + c[1], 0) / centers.length,
      centers.reduce((s, c) => s + c[2], 0) / centers.length,
    ];
    this.camera.target = avg;
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.detachCamera?.();
    this.resizeObs?.disconnect();
    this.renderer?.destroy();
  }
}

function scoreColor(score: number): string {
  const t = Math.min(1, score / 100);
  const stops: Array<[number, [number, number, number]]> = [
    [0, [51, 191, 89]],
    [0.35, [242, 204, 51]],
    [0.65, [242, 128, 38]],
    [1, [230, 38, 38]],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const k = (t - t0) / (t1 - t0);
      const c = c0.map((v, j) => Math.round(v + (c1[j] - v) * k));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    }
  }
  return 'rgb(230,38,38)';
}
