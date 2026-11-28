// 措施方案页:高风险玻璃更换防鸟玻璃、前后风险对比、改造面积
import { h, f1, pct, select, toast } from '../ui/dom';
import { projectToolbar } from '../ui/toolbar';
import { createViewport } from '../ui/viewport';
import { store } from '../state/store';
import { analyzeRetrofit, retrofitArea, summarize } from '../core/analysis';
import type { PanelResult } from '../core/types';
import { exportReport } from '../core/report';

export function measuresPage(): HTMLElement {
  const p = store.project!;
  const view = createViewport({});
  const cmp = h('div', { class: 'card' }, h('div', { class: 'muted' }, '先运行反射分析,再指定改造方案并点击「计算改造效果」。'));
  const tableBox = h('div', {});

  const safeGlasses = p.glassLibrary.filter((g) => g.pattern !== 'none' && g.patternSpacing <= p.settings.birdSafeSpacing);
  const defaultSafe = safeGlasses[0]?.id ?? p.glassLibrary[0]?.id ?? '';

  function assignToHigh(): void {
    if (!p.result) { toast('请先运行反射分析', 'error'); return; }
    let n = 0;
    for (const r of p.result.panels) {
      if (r.riskLevel === 'high') {
        const panel = p.panels.find((x) => x.id === r.panelId)!;
        panel.retrofitGlassId = defaultSafe;
        n++;
      }
    }
    toast(`已将 ${n} 块高风险面板指定为防鸟玻璃`, 'ok');
    store.emit();
    renderTable();
  }

  function assignToAll(): void {
    for (const panel of p.panels) panel.retrofitGlassId = defaultSafe;
    toast(`全部 ${p.panels.length} 块面板已指定改造`, 'ok');
    store.emit();
    renderTable();
  }

  function clearRetrofit(): void {
    for (const panel of p.panels) panel.retrofitGlassId = undefined;
    p.result!.retrofitPanels = undefined;
    p.result!.retrofitSummary = undefined;
    store.emit();
    renderTable();
    cmp.replaceChildren(h('div', { class: 'muted' }, '已清空改造方案。'));
  }

  function calcRetrofit(): void {
    if (!p.result) { toast('请先运行反射分析', 'error'); return; }
    const retrofitPanels = analyzeRetrofit(p);
    const retrofitSummary = summarize(p.panels, retrofitPanels, p.settings);
    retrofitSummary.retrofitArea = retrofitArea(p);
    p.result.retrofitPanels = retrofitPanels;
    p.result.retrofitSummary = retrofitSummary;
    p.result.summary.retrofitArea = retrofitSummary.retrofitArea;
    p.result.summary.retrofitAvgScore = retrofitSummary.avgScore;
    p.result.summary.retrofitHighCount = retrofitSummary.highCount;
    store.emit();
    renderCompare();
    // 视图切到改造后热力
    const results = new Map<string, PanelResult>(retrofitPanels.map((r) => [r.panelId, r]));
    view.renderer()?.setHeat({ enabled: true, showPattern: true, results });
  }

  function renderCompare(): void {
    if (!p.result?.retrofitSummary || !p.result) {
      cmp.replaceChildren(h('div', { class: 'muted' }, '尚未计算改造效果。'));
      return;
    }
    const before = p.result.summary;
    const after = p.result.retrofitSummary!;
    const area = retrofitArea(p);
    const drop = before.avgScore - after.avgScore;
    cmp.replaceChildren(
      h('h3', {}, '改造前后风险对比'),
      h('div', { class: 'grid cols-4' },
        diffMetric('平均风险分', f1(before.avgScore), f1(after.avgScore), drop > 0),
        diffMetric('高风险面板数', String(before.highCount), String(after.highCount), after.highCount < before.highCount),
        diffMetric('高风险面积', `${f1(before.highRiskArea)}㎡`, `${f1(after.highRiskArea)}㎡`, after.highRiskArea < before.highRiskArea),
        h('div', { class: 'metric' }, h('div', { class: 'k' }, '改造总面积'), h('div', { class: 'v medium' }, `${f1(area)} ㎡`)),
      ),
      h('div', { class: 'divider' }),
      h('div', { class: 'callout' },
        `改造后平均风险下降 ${f1(drop)} 分(降幅 ${pct(drop / Math.max(1, before.avgScore))});`,
        ` 共改造 ${p.panels.filter((x) => x.retrofitGlassId && x.retrofitGlassId !== x.glassId).length} 块玻璃,`,
        `占玻璃总面积的 ${pct(area / Math.max(1, before.totalArea))}。`),
      h('div', { class: 'divider' }),
      h('div', { class: 'toolbar' },
        h('button', { class: 'primary', onclick: () => { exportReport(p, view.renderer()?.snapshot() ?? null); } }, '导出评估报告(HTML)'),
      ),
    );
  }

  function renderTable(): void {
    if (!p.result) {
      tableBox.replaceChildren(h('div', { class: 'card muted' }, '请先在反射分析页运行分析。'));
      return;
    }
    const beforeMap = new Map(p.result.panels.map((r) => [r.panelId, r]));
    const afterMap = new Map((p.result.retrofitPanels ?? []).map((r) => [r.panelId, r]));
    const options: [string, string][] = [['', '不更换'], ...p.glassLibrary.map((g) => [g.id, g.name] as [string, string])];
    const rows = p.panels
      .map((panel) => ({ panel, before: beforeMap.get(panel.id)!, after: afterMap.get(panel.id) }))
      .sort((a, b) => (b.before?.riskScore ?? 0) - (a.before?.riskScore ?? 0));
    tableBox.replaceChildren(
      h('div', { class: 'card' },
        h('h3', {}, `改造清单(按现状风险排序,共 ${rows.length} 块)`),
        h('div', { class: 'table-wrap' },
          h('table', {},
            h('thead', {}, h('tr', {},
              h('th', {}, '面板'), h('th', { class: 'num' }, '现状分'),
              h('th', {}, '现状等级'), h('th', {}, '改造用玻璃'),
              h('th', { class: 'num' }, '改造后分'), h('th', {}, '改造后等级'),
              h('th', { class: 'num' }, '面积'))),
            h('tbody', {}, ...rows.map(({ panel, before, after }) =>
              h('tr', {},
                h('td', {}, panel.id),
                h('td', { class: 'num' }, f1(before?.riskScore ?? 0)),
                h('td', {}, levelTag(before?.riskLevel ?? 'low')),
                h('td', {}, (() => {
                  const sel = select(options, panel.retrofitGlassId ?? '', (v) => {
                    panel.retrofitGlassId = v || undefined;
                    store.emit();
                  });
                  sel.style.minWidth = '180px';
                  return sel;
                })()),
                h('td', { class: 'num' }, after ? f1(after.riskScore) : '—'),
                h('td', {}, after ? levelTag(after.riskLevel) : h('span', { class: 'tag gray' }, '待计算')),
                h('td', { class: 'num' }, `${f1(panel.width * panel.height)}㎡`),
              ))),
          ),
        ),
      ),
    );
  }

  renderCompare();
  renderTable();

  return h('div', {},
    projectToolbar(),
    h('div', { class: 'page-head' },
      h('h2', {}, '措施方案'),
      h('span', { class: 'sub' }, '为高风险玻璃更换鸟类友好防鸟玻璃,对比改造前后风险并核算改造面积')),
    view.root,
    h('div', { class: 'card' },
      h('div', { class: 'toolbar' },
        h('button', { class: 'primary', onclick: assignToHigh }, '一键改造全部高风险面板'),
        h('button', { onclick: assignToAll }, '全部面板改造'),
        h('button', { onclick: calcRetrofit }, '计算改造效果'),
        h('button', { class: 'danger', onclick: clearRetrofit }, '清空改造方案'),
        h('button', { onclick: () => { exportReport(p, view.renderer()?.snapshot() ?? null); } }, '导出评估报告'),
      ),
      h('div', { class: 'divider' }),
      h('div', { class: 'muted small-text' },
        `可选防鸟玻璃(图案间距 ≤ ${p.settings.birdSafeSpacing}mm):${safeGlasses.map((g) => g.name).join('、') || '玻璃库中暂无达标玻璃'}`),
    ),
    cmp,
    tableBox,
  );
}

function diffMetric(k: string, before: string, after: string, improved: boolean): HTMLElement {
  return h('div', { class: 'metric' },
    h('div', { class: 'k' }, k),
    h('div', { class: 'v' }, h('span', { class: 'muted', style: 'font-size:15px' }, `${before} → `),
      h('span', { class: improved ? 'low' : 'high' }, after)));
}
function levelTag(level: string): HTMLElement {
  const map: Record<string, [string, string]> = {
    high: ['高', 'high'], medium: ['中', 'medium'], low: ['低', 'low'],
  };
  const [label, cls] = map[level] ?? [level, 'gray'];
  return h('span', { class: `tag ${cls}` }, label);
}
