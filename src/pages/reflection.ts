// 反射分析页:鸟飞行高度/方向、GPU 反射计算、鸟视角分类、特殊位置标记
import { h, labeled, numInput, pct, toast, f1 } from '../ui/dom';
import { projectToolbar } from '../ui/toolbar';
import { createViewport } from '../ui/viewport';
import { store } from '../state/store';
import type { PanelResult } from '../core/types';

export function reflectionPage(): HTMLElement {
  const p = store.project!;
  const cfg = p.analysisConfig;
  const view = createViewport({});

  const resultBox = h('div', { class: 'card' },
    h('div', { class: 'muted' }, '设置鸟的飞行高度与方向后,点击「运行 GPU 反射分析」。'));
  const tableBox = h('div', {});

  async function run(): Promise<void> {
    await store.flushSave();
    const result = await store.runAnalysis();
    if (!result) return;
    toast(`反射分析完成(${result.backend === 'webgpu' ? 'WebGPU compute' : 'CPU 兜底'}),共 ${result.panels.length} 块面板`, 'ok');
    view.setHeat(false, true);
    (view as unknown as { refresh: () => void }).refresh();
    renderResult();
  }

  function renderResult(): void {
    const result = p.result;
    if (!result) {
      resultBox.replaceChildren(h('div', { class: 'muted' }, '尚未运行分析。'));
      return;
    }
    const counts = countBy(result.panels, (r) => r.viewClass);
    resultBox.replaceChildren(
      h('h3', {}, '鸟视角分类汇总'),
      h('div', { class: 'grid cols-3' },
        metric('反射树/天空(致命错觉)', counts.get('reflective') ?? 0, 'high'),
        metric('可看穿(透明通道)', counts.get('transparent') ?? 0, 'medium'),
        metric('看得见玻璃本身', counts.get('visible-glass') ?? 0, 'low'),
      ),
      h('div', { class: 'divider' }),
      h('div', { class: 'kv' },
        h('b', {}, '计算后端'), h('span', {}, result.backend === 'webgpu' ? 'WebGPU compute shader' : 'CPU 参考实现(同公式)'),
        h('b', {}, '分析时间'), h('span', {}, new Date(result.analyzedAt).toLocaleString('zh-CN')),
        h('b', {}, '飞行参数'), h('span', {}, `高度 ${cfg.flightHeight}m · 方向 ${cfg.flightAzimuth}° · 扇形 ±${cfg.sweepHalfAngle}° × ${cfg.sweepSamples} 采样`),
      ),
      h('div', { class: 'divider' }),
      h('div', { class: 'toolbar' },
        h('button', { class: 'small', onclick: () => { view.setHeat(false, true); (view as unknown as { refresh: () => void }).refresh(); } }, '普通视图'),
        h('button', { class: 'small', onclick: () => { view.setHeat(false, false); (view as unknown as { refresh: () => void }).refresh(); } }, '隐藏图案'),
      ),
    );
    renderTable(result.panels);
  }

  function renderTable(panels: PanelResult[]): void {
    const panelById = new Map(p.panels.map((x) => [x.id, x]));
    const rows = [...panels].sort((a, b) => b.fresnelR - a.fresnelR);
    tableBox.replaceChildren(
      h('div', { class: 'card' },
        h('h3', {}, `逐面板反射明细(按反射率排序,前 100 / ${rows.length})`),
        h('div', { class: 'table-wrap' },
          h('table', {},
            h('thead', {}, h('tr', {},
              h('th', {}, '面板'), h('th', {}, '立面'), h('th', { class: 'num' }, '楼层'),
              h('th', { class: 'num' }, '入射角'), h('th', { class: 'num' }, '菲涅尔反射率'),
              h('th', {}, '反射内容'), h('th', {}, '鸟视角'), h('th', {}, '特殊位置'))),
            h('tbody', {}, ...rows.slice(0, 100).map((r) => {
              const panel = panelById.get(r.panelId)!;
              return h('tr', {},
                h('td', {}, r.panelId),
                h('td', {}, `${panel.facadeAzimuth}°`),
                h('td', { class: 'num' }, String(panel.floor)),
                h('td', { class: 'num' }, `${f1(r.incidenceDeg)}°`),
                h('td', { class: 'num' }, pct(r.fresnelR, 2)),
                h('td', {}, targetTag(r.reflectedTarget)),
                h('td', {}, viewTag(r.viewClass)),
                h('td', {}, panel.seeThrough ? h('span', { class: 'tag high' }, panel.seeThroughReason ?? '转角/连廊') : h('span', { class: 'tag gray' }, '—')),
              );
            })),
          ),
        ),
      ),
    );
  }

  const seeThroughPanels = p.panels.filter((x) => x.seeThrough);

  return h('div', {},
    projectToolbar(),
    h('div', { class: 'page-head' },
      h('h2', {}, '反射分析'),
      h('span', { class: 'sub' }, '按鸟的飞行高度与方向,在 GPU 上逐块计算入射角、菲涅尔反射率与反射内容')),
    view.root,
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'card' },
        h('h3', {}, '鸟飞行参数'),
        h('div', { class: 'grid cols-2' },
          labeled('飞行高度 (m)', numInput(cfg.flightHeight, 0.5, (v) => { cfg.flightHeight = v; store.emit(); })),
          labeled('飞行方位角 (°,0=北 顺时针)', numInput(cfg.flightAzimuth, 5, (v) => { cfg.flightAzimuth = v; store.emit(); })),
          labeled('方向扇形半角 (°)', numInput(cfg.sweepHalfAngle, 5, (v) => { cfg.sweepHalfAngle = v; store.emit(); })),
          labeled('扇形采样数', numInput(cfg.sweepSamples, 1, (v) => { cfg.sweepSamples = Math.max(1, Math.round(v)); store.emit(); })),
          labeled('反射光线追踪距离 (m)', numInput(cfg.rayDistance, 5, (v) => { cfg.rayDistance = v; store.emit(); })),
        ),
        h('div', { class: 'divider' }),
        h('div', { class: 'toolbar' },
          h('button', { class: 'primary', onclick: run, disabled: store.analyzing }, store.analyzing ? '分析中…' : '运行 GPU 反射分析'),
          h('button', { onclick: () => { view.setHeat(false, true); (view as unknown as { refresh: () => void }).refresh(); } }, '刷新 3D 视图'),
        ),
        h('div', { class: 'divider' }),
        h('div', { class: 'callout' },
          '判定逻辑:沿反射光线追踪环境简模,命中树木=反射树林(最危险)、水体=反射水面、向上无命中=反射天空;',
          '反射率 ≥ 透射率判为「反射主导」,高透射玻璃判为「可看穿」。')),
      h('div', {},
        resultBox,
        h('div', { class: 'card' },
          h('h3', {}, `转角与可看穿连廊 (${seeThroughPanels.length})`),
          seeThroughPanels.length
            ? h('div', { class: 'table-wrap' },
                h('table', {},
                  h('thead', {}, h('tr', {}, h('th', {}, '面板'), h('th', {}, '原因'), h('th', { class: 'num' }, '楼层'))),
                  h('tbody', {}, ...seeThroughPanels.map((x) =>
                    h('tr', {}, h('td', {}, x.id), h('td', {}, x.seeThroughReason ?? '—'), h('td', { class: 'num' }, String(x.floor))))),
                ),
              )
            : h('div', { class: 'muted' }, '未检测到转角/连廊(在设置页可调判定阈值)。'),
        ),
      ),
    ),
    tableBox,
  );
}

function metric(k: string, v: number, cls: string): HTMLElement {
  return h('div', { class: 'metric' }, h('div', { class: 'k' }, k), h('div', { class: `v ${cls}` }, String(v)));
}
function countBy<T>(arr: T[], key: (x: T) => string): Map<string, number> {
  const m = new Map<string, number>();
  for (const x of arr) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
  return m;
}
function targetTag(t: string): HTMLElement {
  const map: Record<string, [string, string]> = {
    tree: ['反射树木', 'high'], water: ['反射水体', 'medium'],
    sky: ['反射天空', 'info'], ground: ['反射地面', 'gray'], none: ['—', 'gray'],
  };
  const [label, cls] = map[t] ?? ['—', 'gray'];
  return h('span', { class: `tag ${cls}` }, label);
}
function viewTag(v: string): HTMLElement {
  const map: Record<string, [string, string]> = {
    reflective: ['反射主导', 'high'], transparent: ['可看穿', 'medium'], 'visible-glass': ['可见玻璃', 'low'],
  };
  const [label, cls] = map[v] ?? [v, 'gray'];
  return h('span', { class: `tag ${cls}` }, label);
}
