// 反射分析页: 鸟类飞行参数 + GPU compute + 逐面板入射角/菲涅尔/反射内容
import { h, clear, toast, label, numberInput } from '../ui/dom';
import { store } from '../core/store';
import { analysis } from '../core/analysisService';
import { Viewport3D } from '../ui/Viewport3D';
import type { PanelAnalysis } from '../types';
import type { PanelViewMode } from '../webgpu/SceneRenderer';
import { fresnelReflectance } from '../core/fresnel';
import { deg2rad } from '../core/math';

const CONTENT_NAME: Record<string, string> = {
  sky: '天空', tree: '树木', water: '水体', building: '建筑', none: '不可见',
};

export class ReflectionPage {
  el: HTMLElement;
  private viewport: Viewport3D;
  private side: HTMLElement;
  private results: PanelAnalysis[] = [];
  private mode: PanelViewMode = 'reflection';
  private running = false;

  constructor() {
    this.viewport = new Viewport3D();
    this.viewport.setMode(this.mode);
    this.side = h('div', { class: 'side-panel' });
    this.el = h('div', { class: 'workspace wide' }, this.side, this.viewport.el);
    void this.viewport.init().then(() => this.run());
    this.viewport.onSelect = () => this.renderSide();
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      this.results = await analysis.analyze(store.project!);
      this.viewport.setScene(store.project!, this.results);
      this.viewport.setMode(this.mode);
      this.renderSide();
    } catch (e) {
      toast(`分析失败: ${(e as Error).message}`, 'error');
    } finally {
      this.running = false;
    }
  }

  private renderSide(): void {
    clear(this.side);
    const p = store.project!;
    const matMap = new Map(p.materials.map((m) => [m.id, m]));

    this.side.append(
      h('div', { class: 'card' },
        h('h2', {}, '鸟类飞行参数'),
        h('div', { class: 'grid-3' },
          label('飞行高度 (m)', numberInput(p.bird.flightHeight, 1, (v) => {
            store.update((x) => (x.bird.flightHeight = Math.max(1, v)));
            void this.run();
          }, 1, 300)),
          label('水平方向 (°)', numberInput(p.bird.direction, 5, (v) => {
            store.update((x) => (x.bird.direction = ((v % 360) + 360) % 360));
            void this.run();
          }, 0, 359)),
          label('观察距离 (m)', numberInput(p.bird.distance, 5, (v) => {
            store.update((x) => (x.bird.distance = Math.max(5, v)));
          }, 5, 500)),
        ),
        h('button', { class: 'btn', style: 'margin-top:10px;width:100%', onClick: () => void this.run() }, '重新计算反射'),
        h('div', { class: 'muted', style: 'margin-top:8px' },
          `计算引擎: ${analysis.kind === 'webgpu' ? 'WebGPU compute(每块玻璃 1 个 invocation)' : 'CPU 参考引擎(同构公式)'}`),
      ),
    );

    // 模式切换
    const modes: Array<[PanelViewMode, string]> = [
      ['reflection', '反射强度'],
      ['content', '反射内容'],
      ['glass', '玻璃实景'],
      ['risk', '风险热力'],
    ];
    this.side.append(h('div', { class: 'card' },
      h('h2', {}, '立面渲染模式'),
      h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' },
        ...modes.map(([id, name]) => h('button', {
          class: `btn small ${this.mode === id ? '' : 'ghost'}`,
          onClick: () => { this.mode = id; this.viewport.setMode(id); this.renderSide(); },
        }, name))),
    ));

    // 统计
    const visible = this.results.filter((r) => r.incidenceDeg < 89.5);
    const avgR = visible.length ? visible.reduce((s, r) => s + r.effectiveR, 0) / visible.length : 0;
    const grazing = visible.filter((r) => r.incidenceDeg > 70).length;
    const treeLike = this.results.filter((r) => r.content === 'tree').length;
    const seeThrough = this.results.filter((r) => r.seeThrough).length;

    this.side.append(h('div', { class: 'card' },
      h('h2', {}, '分析摘要'),
      h('div', { class: 'stat-row' },
        this.stat('可见玻璃', `${visible.length}/${this.results.length}`),
        this.stat('平均有效反射率', `${(avgR * 100).toFixed(1)}%`),
        this.stat('掠射(>70°)面板', String(grazing)),
        this.stat('反射树木', String(treeLike)),
        this.stat('可看穿/连廊', String(seeThrough)),
      ),
    ));

    // 选中面板详情
    const sel = this.results.find((r) => r.panelId === this.viewport.selectedPanelId);
    if (sel) {
      const panel = p.panels.find((x) => x.id === sel.panelId)!;
      const mat = matMap.get(panel.materialId)!;
      const formula = fresnelReflectance(mat.ior, Math.cos(deg2rad(sel.incidenceDeg)));
      this.side.append(h('div', { class: 'card' },
        h('h2', {}, panel.name),
        this.detailRow('入射角', `${sel.incidenceDeg.toFixed(1)}°`),
        this.detailRow('纯介质菲涅尔 F', sel.fresnelR.toFixed(4)),
        this.detailRow('材料有效反射率', `${(sel.effectiveR * 100).toFixed(1)}%`),
        this.detailRow('有效透射率', `${(sel.effectiveT * 100).toFixed(1)}%`),
        this.detailRow('反射内容', CONTENT_NAME[sel.content]),
        sel.contentDistance > 0 ? this.detailRow('反射目标距离', `${sel.contentDistance.toFixed(1)} m`) : '',
        this.detailRow('最近绿化距离', sel.greenDistance > 900 ? '无绿化' : `${sel.greenDistance.toFixed(1)} m`),
        this.detailRow('可看穿', sel.seeThrough ? '是 ⚠' : '否'),
        h('hr', { style: 'border-color:var(--line);margin:10px 0' }),
        h('div', { class: 'muted' }, '菲涅尔公式核对(TS 参考):'),
        this.detailRow('F(η,θ) 公式值', formula.toFixed(4)),
        this.detailRow('GPU 纯介质值', sel.fresnelR.toFixed(4)),
        this.detailRow('绝对误差', Math.abs(formula - sel.fresnelR).toExponential(2)),
      ));
    }

    // 结果表
    const rows = this.results
      .slice()
      .sort((a, b) => b.effectiveR - a.effectiveR)
      .slice(0, 60)
      .map((r) => {
        const panel = p.panels.find((x) => x.id === r.panelId)!;
        return h('tr', {
          style: r.panelId === this.viewport.selectedPanelId ? 'background:rgba(77,163,255,.12)' : '',
          onClick: () => { this.viewport.selectedPanelId = r.panelId; this.renderSide(); },
        },
          h('td', {}, panel.name),
          h('td', { class: 'num' }, r.incidenceDeg.toFixed(1)),
          h('td', { class: 'num' }, (r.effectiveR * 100).toFixed(1) + '%'),
          h('td', {}, CONTENT_NAME[r.content]),
          h('td', {}, r.seeThrough ? h('span', { class: 'badge high' }, '看穿') : panel.isCorner ? h('span', { class: 'badge info' }, '转角') : '—'),
        );
      });
    this.side.append(h('div', { class: 'card' },
      h('h2', {}, `面板反射明细 (按反射率 Top ${rows.length})`),
      h('div', { class: 'scroll-x' }, h('table', { class: 'compact' },
        h('thead', {}, h('tr', {}, h('th', {}, '面板'), h('th', { class: 'num' }, '入射角'), h('th', { class: 'num' }, '反射率'), h('th', {}, '内容'), h('th', {}, '标记'))),
        h('tbody', {}, ...rows)))));
  }

  private stat(label: string, value: string): HTMLElement {
    return h('div', { class: 'stat', style: 'padding:8px 12px;min-width:0' },
      h('div', { class: 'v', style: 'font-size:16px' }, value),
      h('div', { class: 'l' }, label));
  }

  private detailRow(name: string, value: string): HTMLElement {
    return h('div', { style: 'display:flex;justify-content:space-between;padding:3px 0;font-size:12.5px' },
      h('span', { class: 'muted' }, name), h('strong', { class: 'mono' }, value));
  }

  dispose(): void {
    this.viewport.dispose();
  }
}
