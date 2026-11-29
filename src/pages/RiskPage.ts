// 风险评估页: 立面热力图 + 四项风险因子 + 分级统计 + 高风险清单
import { h, clear, toast } from '../ui/dom';
import { store } from '../core/store';
import { analysis } from '../core/analysisService';
import { Viewport3D } from '../ui/Viewport3D';
import type { PanelAnalysis, RiskLevel } from '../types';

const LEVEL_NAME: Record<RiskLevel, string> = {
  low: '低风险', medium: '中风险', high: '高风险', critical: '极高风险',
};

export class RiskPage {
  el: HTMLElement;
  private viewport: Viewport3D;
  private side: HTMLElement;
  private results: PanelAnalysis[] = [];

  constructor() {
    this.viewport = new Viewport3D();
    this.viewport.setMode('risk');
    this.side = h('div', { class: 'side-panel' });
    this.el = h('div', { class: 'workspace wide' }, this.side, this.viewport.el);
    void this.viewport.init().then(() => this.run());
    this.viewport.onSelect = () => this.renderSide();
  }

  private async run(): Promise<void> {
    try {
      this.results = await analysis.analyze(store.project!);
      this.viewport.setScene(store.project!, this.results);
      this.viewport.setMode('risk');
      this.renderSide();
    } catch (e) {
      toast(`评估失败: ${(e as Error).message}`, 'error');
    }
  }

  private renderSide(): void {
    clear(this.side);
    const p = store.project!;
    const w = p.settings.weights;

    // 分级统计
    const counts: Record<RiskLevel, number> = { low: 0, medium: 0, high: 0, critical: 0 };
    for (const r of this.results) counts[r.riskLevel]++;
    const total = this.results.length || 1;
    const avg = this.results.length ? this.results.reduce((s, r) => s + r.riskScore, 0) / this.results.length : 0;

    this.side.append(
      h('div', { class: 'card' },
        h('h2', {}, '项目风险总览'),
        h('div', { class: 'stat-row' },
          h('div', { class: 'stat critical' }, h('div', { class: 'v' }, String(counts.critical)), h('div', { class: 'l' }, '极高风险')),
          h('div', { class: 'stat high' }, h('div', { class: 'v' }, String(counts.high)), h('div', { class: 'l' }, '高风险')),
          h('div', { class: 'stat' }, h('div', { class: 'v' }, String(counts.medium)), h('div', { class: 'l' }, '中风险')),
          h('div', { class: 'stat' }, h('div', { class: 'v' }, String(counts.low)), h('div', { class: 'l' }, '低风险')),
        ),
        h('div', { class: 'muted' },
          `面板总数 ${this.results.length} · 平均风险分 ${avg.toFixed(1)} · 高风险占比 ${(((counts.critical + counts.high) / total) * 100).toFixed(1)}%`),
        h('div', { class: 'legend', style: 'margin-top:12px' },
          h('span', {}, '0'), h('div', { class: 'bar' }), h('span', {}, '100 风险分')),
      ),
    );

    // 权重(可在设置页调)
    this.side.append(h('div', { class: 'card' },
      h('h2', {}, '评分模型权重(设置页可调)'),
      this.weightRow('反射强度', w.reflection),
      this.weightRow('周边绿化距离', w.greening),
      this.weightRow('楼层高度', w.floor),
      this.weightRow('可看穿/转角', w.seeThrough),
      h('div', { class: 'muted', style: 'margin-top:8px' },
        '风险分 = Σ(因子×权重)/Σ权重 × 100; 分级阈值 35 / 55 / 75'),
    ));

    // 选中面板的因子分解
    const sel = this.results.find((r) => r.panelId === this.viewport.selectedPanelId);
    if (sel) {
      const panel = p.panels.find((x) => x.id === sel.panelId)!;
      this.side.append(h('div', { class: 'card' },
        h('h2', {}, panel.name),
        h('div', { style: 'margin:8px 0' },
          h('span', { class: `badge ${sel.riskLevel}` }, LEVEL_NAME[sel.riskLevel]),
          h('strong', { class: 'mono', style: 'margin-left:10px;font-size:18px' }, sel.riskScore.toFixed(1))),
        this.factorBar('反射风险', sel.reflectionRisk, w.reflection),
        this.factorBar('绿化距离风险', sel.greeningRisk, w.greening),
        this.factorBar('楼层风险', sel.floorRisk, w.floor),
        this.factorBar('看穿/转角风险', sel.seeThroughRisk, w.seeThrough),
        h('div', { class: 'muted', style: 'margin-top:8px' },
          `绿化距离: ${sel.greenDistance > 900 ? '无' : sel.greenDistance.toFixed(1) + 'm'} · 楼层: ${panel.floor} · ${panel.isCorridor ? '连廊' : panel.isCorner ? '转角' : '常规立面'}`),
      ));
    }

    // 高风险清单
    const top = this.results
      .filter((r) => r.riskLevel === 'critical' || r.riskLevel === 'high')
      .sort((a, b) => b.riskScore - a.riskScore)
      .slice(0, 80);
    this.side.append(h('div', { class: 'card' },
      h('h2', {}, `高风险面板清单 (${top.length})`),
      h('div', { class: 'scroll-x' }, h('table', { class: 'compact' },
        h('thead', {}, h('tr', {},
          h('th', {}, '面板'), h('th', { class: 'num' }, '风险分'), h('th', {}, '等级'),
          h('th', { class: 'num' }, '反射率'), h('th', {}, '主因'))),
        h('tbody', {}, ...top.map((r) => {
          const panel = p.panels.find((x) => x.id === r.panelId)!;
          return h('tr', {
            onClick: () => { this.viewport.selectedPanelId = r.panelId; this.renderSide(); },
            style: r.panelId === this.viewport.selectedPanelId ? 'background:rgba(77,163,255,.12)' : '',
          },
            h('td', {}, panel.name),
            h('td', { class: 'num mono' }, r.riskScore.toFixed(1)),
            h('td', {}, h('span', { class: `badge ${r.riskLevel}` }, LEVEL_NAME[r.riskLevel])),
            h('td', { class: 'num' }, (r.effectiveR * 100).toFixed(0) + '%'),
            h('td', {}, this.mainCause(r)),
          );
        }))))));
  }

  private mainCause(r: PanelAnalysis): string {
    const parts: Array<[string, number]> = [
      ['反射', r.reflectionRisk], ['绿化', r.greeningRisk],
      ['楼层', r.floorRisk], ['看穿', r.seeThroughRisk],
    ];
    return parts.sort((a, b) => b[1] - a[1])[0][0];
  }

  private weightRow(name: string, value: number): HTMLElement {
    return h('div', { style: 'display:flex;justify-content:space-between;font-size:12.5px;padding:2px 0' },
      h('span', { class: 'muted' }, name), h('span', { class: 'mono' }, value.toFixed(2)));
  }

  private factorBar(name: string, value: number, weight: number): HTMLElement {
    const pct = Math.round(value * 100);
    const color = pct >= 75 ? '#e62626' : pct >= 55 ? '#f28026' : pct >= 35 ? '#f2cc33' : '#33bf59';
    return h('div', { style: 'margin:7px 0' },
      h('div', { style: 'display:flex;justify-content:space-between;font-size:12px' },
        h('span', {}, name), h('span', { class: 'mono muted' }, `${pct}% × w=${weight}`)),
      h('div', { style: 'height:8px;background:var(--bg);border-radius:4px;overflow:hidden;margin-top:3px' },
        h('div', { style: `width:${pct}%;height:100%;background:${color};border-radius:4px;transition:width .3s` })));
  }

  dispose(): void {
    this.viewport.dispose();
  }
}
