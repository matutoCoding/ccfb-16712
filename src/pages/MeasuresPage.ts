// 措施方案页: 高风险玻璃替换防鸟玻璃、前后对比、改造面积
import { h, clear, toast } from '../ui/dom';
import { store } from '../core/store';
import { analysis } from '../core/analysisService';
import { Viewport3D } from '../ui/Viewport3D';
import { quadArea } from '../core/math';
import type { GlassPanel, PanelAnalysis } from '../types';

export class MeasuresPage {
  el: HTMLElement;
  private viewport: Viewport3D;
  private side: HTMLElement;
  private before: PanelAnalysis[] = [];
  private after: PanelAnalysis[] = [];

  constructor() {
    this.viewport = new Viewport3D();
    this.viewport.setMode('risk');
    this.side = h('div', { class: 'side-panel' });
    this.el = h('div', { class: 'workspace wide' }, this.side, this.viewport.el);
    void this.viewport.init().then(() => this.evaluate());
    this.viewport.onSelect = () => this.renderSide();
  }

  /** 先算现状(before), 再带 override 算改造后(after) */
  private async evaluate(): Promise<void> {
    const project = store.project!;
    // before: 临时清空 override
    const saved = new Map(project.panels.map((p) => [p.id, p.overrideMaterialId]));
    project.panels.forEach((p) => delete p.overrideMaterialId);
    this.before = await analysis.analyze(project);
    project.panels.forEach((p) => {
      const v = saved.get(p.id);
      if (v) p.overrideMaterialId = v;
    });
    this.after = await analysis.analyze(project);
    this.viewport.setScene(project, this.after);
    this.viewport.setMode('risk');
    this.renderSide();
  }

  private renderSide(): void {
    clear(this.side);
    const project = store.project!;
    const safeMats = project.materials.filter((m) => m.birdSafe);
    const defaultSafe = safeMats[0]?.id;

    const beforeMap = new Map(this.before.map((r) => [r.panelId, r]));
    const afterMap = new Map(this.after.map((r) => [r.panelId, r]));

    const replaced = project.panels.filter((p) => p.overrideMaterialId);
    const areaReplaced = replaced.reduce((s, p) => s + quadArea(p.points), 0);
    const highNow = this.after.filter((r) => r.riskLevel === 'high' || r.riskLevel === 'critical');
    const highBefore = this.before.filter((r) => r.riskLevel === 'high' || r.riskLevel === 'critical');
    const avgBefore = avg(this.before);
    const avgAfter = avg(this.after);

    this.side.append(
      h('div', { class: 'card' },
        h('h2', {}, '改造措施'),
        h('p', { class: 'muted' }, '将高风险面板替换为合规防鸟玻璃(点阵/条纹, 间距≤100mm), 反射率与图案覆盖率同步参与重算。'),
        h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
          h('button', {
            class: 'btn',
            onClick: () => this.applyToHigh(defaultSafe),
          }, '一键替换全部高风险'),
          h('button', {
            class: 'btn ghost',
            onClick: () => this.applyToCritical(defaultSafe),
          }, '仅替换极高风险'),
          h('button', { class: 'btn ghost danger', onClick: () => this.resetAll() }, '全部还原'),
        ),
        !safeMats.length ? h('div', { class: 'muted', style: 'color:var(--danger);margin-top:8px' }, '玻璃库中没有防鸟玻璃, 请先在玻璃库新增点阵/条纹材料') : '',
      ),
    );

    // 前后对比
    this.side.append(h('div', { class: 'card' },
      h('h2', {}, '改造前后对比'),
      h('div', { class: 'stat-row' },
        this.stat('平均风险分', avgBefore.toFixed(1), avgAfter.toFixed(1)),
        this.stat('高风险面板', String(highBefore.length), String(highNow.length)),
        this.stat('改造面积', '—', `${areaReplaced.toFixed(1)} m²`),
        this.stat('改造面板数', '—', String(replaced.length)),
      ),
      h('div', { class: 'muted' },
        avgBefore > 0
          ? `综合风险下降 ${((1 - avgAfter / avgBefore) * 100).toFixed(1)}%`
          : '暂无基线数据'),
    ));

    // 选中面板的替换操作
    const selId = this.viewport.selectedPanelId;
    const selPanel = project.panels.find((p) => p.id === selId);
    if (selPanel) {
      const matSel = h('select');
      for (const m of safeMats) {
        const opt = h('option', { value: m.id }, m.name);
        if (m.id === selPanel.overrideMaterialId) opt.selected = true;
        matSel.append(opt);
      }
      this.side.append(h('div', { class: 'card' },
        h('h2', {}, `选中: ${selPanel.name}`),
        h('div', { class: 'muted', style: 'margin-bottom:6px' },
          `面积 ${quadArea(selPanel.points).toFixed(2)} m² · 当前状态: ${selPanel.overrideMaterialId ? '已替换' : '原设计'}`),
        labelWrap('替换为防鸟玻璃', matSel),
        h('div', { style: 'display:flex;gap:8px;margin-top:8px' },
          h('button', {
            class: 'btn small',
            onClick: () => {
              if (!matSel.value) { toast('没有可选防鸟玻璃', 'error'); return; }
              store.update((p) => {
                p.panels.find((x) => x.id === selPanel.id)!.overrideMaterialId = matSel.value;
              });
              void this.evaluate();
            },
          }, '应用替换'),
          h('button', {
            class: 'btn small ghost',
            onClick: () => {
              store.update((p) => delete p.panels.find((x) => x.id === selPanel.id)!.overrideMaterialId);
              void this.evaluate();
            },
          }, '还原此面板'),
        ),
      ));
    }

    // 改造清单表
    const rows = project.panels
      .map((p) => ({ panel: p, before: beforeMap.get(p.id)!, after: afterMap.get(p.id)! }))
      .filter((x) => x.panel.overrideMaterialId || (x.before && x.before.riskScore >= 55))
      .sort((a, b) => (b.before?.riskScore ?? 0) - (a.before?.riskScore ?? 0))
      .slice(0, 80);

    const tableRows = rows.map(({ panel, before: b, after: a }) => {
      return h('tr', {
        onClick: () => { this.viewport.selectedPanelId = panel.id; this.renderSide(); },
        style: panel.id === selId ? 'background:rgba(77,163,255,.12)' : '',
      },
        h('td', {}, panel.name),
        h('td', { class: 'num mono' }, quadArea(panel.points).toFixed(1)),
        h('td', { class: 'num mono' }, b ? b.riskScore.toFixed(1) : '—'),
        h('td', { class: 'num mono' }, a.riskScore.toFixed(1)),
        h('td', {}, panel.overrideMaterialId
          ? h('span', { class: 'badge low' }, '已替换')
          : h('span', { class: 'badge high' }, '待处理')),
      );
    });

    const retrofitCard = h('div', { class: 'card' },
      h('h2', {}, `改造清单(高风险 + 已替换, ${rows.length})`),
      h('div', { class: 'scroll-x' },
        h('table', { class: 'compact' },
          h('thead', {}, h('tr', {},
            h('th', {}, '面板'), h('th', { class: 'num' }, '面积m²'),
            h('th', { class: 'num' }, '改造前'), h('th', { class: 'num' }, '改造后'),
            h('th', {}, '状态'))),
          h('tbody', {}, ...tableRows),
        ),
      ),
    );
    this.side.append(retrofitCard);
  }

  private applyToHigh(safeId: string | undefined): void {
    if (!safeId) { toast('玻璃库中没有防鸟玻璃', 'error'); return; }
    store.update((p) => {
      for (const panel of p.panels) {
        const r = this.before.find((x) => x.panelId === panel.id);
        if (r && (r.riskLevel === 'high' || r.riskLevel === 'critical')) {
          panel.overrideMaterialId = safeId;
        }
      }
    });
    toast('已对高风险面板应用防鸟玻璃', 'ok');
    void this.evaluate();
  }

  private applyToCritical(safeId: string | undefined): void {
    if (!safeId) { toast('玻璃库中没有防鸟玻璃', 'error'); return; }
    store.update((p) => {
      for (const panel of p.panels) {
        const r = this.before.find((x) => x.panelId === panel.id);
        if (r && r.riskLevel === 'critical') panel.overrideMaterialId = safeId;
      }
    });
    void this.evaluate();
  }

  private resetAll(): void {
    store.update((p) => p.panels.forEach((x: GlassPanel) => delete x.overrideMaterialId));
    toast('已还原全部改造');
    void this.evaluate();
  }

  private stat(label: string, before: string, after: string): HTMLElement {
    return h('div', { class: 'stat', style: 'padding:8px 12px;min-width:0' },
      h('div', { class: 'v', style: 'font-size:15px' },
        h('span', { class: 'muted', style: 'font-size:11px;font-weight:400' }, `${before} → `), after),
      h('div', { class: 'l' }, label));
  }

  dispose(): void {
    this.viewport.dispose();
  }
}

function avg(rs: PanelAnalysis[]): number {
  return rs.length ? rs.reduce((s, r) => s + r.riskScore, 0) / rs.length : 0;
}

function labelWrap(text: string, input: HTMLElement): HTMLElement {
  return h('label', { class: 'field' }, h('span', {}, text), input);
}
