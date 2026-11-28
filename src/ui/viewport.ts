// 共享 3D 视口:统一管理 Renderer 生命周期、画布尺寸、热力图开关
import { h } from './dom';
import { store } from '../state/store';
import { Renderer } from '../webgpu/renderer';
import type { PanelResult } from '../core/types';

export interface ViewportHandle {
  root: HTMLElement;
  setHeat(enabled: boolean, showPattern: boolean): void;
  facadeView(az: number): void;
  resetView(): void;
  canvas(): HTMLCanvasElement | null;
  renderer(): Renderer | null;
  onPick?: (panelId: string | null) => void;
}

export function createViewport(opts: {
  showHeatToggle?: boolean;
  onPick?: (panelId: string | null) => void;
}): ViewportHandle {
  const canvas = h('canvas', {}) as HTMLCanvasElement;
  const noGpu = h('div', { class: 'callout warn', style: 'margin:10px' },
    '当前浏览器不支持 WebGPU,3D 视图不可用;反射分析与风险评估自动使用 CPU 同公式后端,结果一致。');
  const hud = h('div', { class: 'hud' },
    btn('复位视角', () => handle.resetView()),
    btn('南立面', () => handle.facadeView(180)),
    btn('东立面', () => handle.facadeView(90)),
    btn('北立面', () => handle.facadeView(0)),
    btn('西立面', () => handle.facadeView(270)),
  );
  const legend = h('div', { class: 'legend' },
    h('div', {}, '风险热力图(低 → 高)'),
    h('div', { class: 'bar' }),
    h('div', { class: 'muted' }, '蓝 低 · 青 中低 · 黄 中高 · 红 高'),
  );
  const hint = h('div', { class: 'hint' }, '左键拖动旋转 · 滚轮缩放 · 点击玻璃面选中');
  const root = h('div', { class: 'viewport' }, canvas, hud, legend, hint);

  let renderer: Renderer | null = null;
  let heatEnabled = false;
  let showPattern = true;
  let pickHandler: ((panelId: string | null) => void) | undefined = opts.onPick;

  const handle: ViewportHandle = {
    root,
    setHeat(enabled, pattern) {
      heatEnabled = enabled;
      showPattern = pattern;
      applyHeat();
    },
    facadeView(az) { renderer?.setFacadeView(az); },
    resetView() { renderer?.resetView(); },
    canvas: () => canvas,
    renderer: () => renderer,
    set onPick(fn: ((panelId: string | null) => void) | undefined) {
      pickHandler = fn;
      if (renderer) renderer.onPick = fn;
    },
    get onPick() { return pickHandler; },
  };

  function btn(text: string, fn: () => void): HTMLButtonElement {
    return h('button', { class: 'small', onclick: fn }, text);
  }

  function applyHeat(): void {
    if (!renderer || !store.project) return;
    const results = new Map<string, PanelResult>(
      (store.project.result?.panels ?? []).map((r) => [r.panelId, r]),
    );
    renderer.setHeat({ enabled: heatEnabled, showPattern, results });
  }

  async function init(): Promise<void> {
    const backend = await store.initDevice();
    if (backend !== 'webgpu' || !store.device) {
      root.replaceChildren(noGpu);
      return;
    }
    const resize = (): void => {
      const r = root.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(320, Math.floor(r.width * dpr));
      canvas.height = Math.max(360, Math.floor(520 * dpr));
      renderer?.resize();
    };
    renderer = new Renderer(canvas, store.device);
    renderer.onPick = pickHandler;
    resize();
    new ResizeObserver(resize).observe(root);
    if (store.project) {
      renderer.setProject(store.project);
      applyHeat();
    }
  }

  // 项目切换/分析完成后由页面调用 refresh
  (handle as unknown as { refresh: () => void }).refresh = (): void => {
    if (renderer && store.project) {
      renderer.setProject(store.project);
      applyHeat();
    }
  };

  void init();
  return handle;
}
