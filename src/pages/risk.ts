// 风险评估页:立面热力图、风险分构成、分级统计
import { h, pct, f1, toast } from '../ui/dom';
import { projectToolbar } from '../ui/toolbar';
import { createViewport } from '../ui/viewport';
import { store } from '../state/store';
import { TARGET_HAZARD } from '../core/risk';

export function riskPage(): HTMLElement {
  const p = store.project!;
  const view = createViewport({});
  const detail = h('div', { class: 'card' }, h('div', { class: 'muted' }, '运行分析后,点击热力图上的玻璃查看风险分构成。'));

  view.onPick = (id: string | null) => {
    if (!id) return;
    const r = p.result?.panels.find((x) => x.panelId === id);
    const panel = p.panels.find((x) => x.id === id);
    if (!r || !panel) return;
    const glass = p.glassLibrary.find((g) => g.id === panel.glassId);
    detail.replaceChildren(
      h('h3', {}, `面板 ${id} 风险分解`),
      h('div', { class: 'kv' },
        h('b', {}, '综合风险分'), h('span', {}, `${f1(r.riskScore)} / 100 · `, levelTag(r.riskLevel)),
        h('b', {}, '菲涅尔反射率'), h('span', {}, pct(r.fresnelR, 2)),
        h('b', {}, '反射内容权重'), h('span', {}, `${r.reflectedTarget} → 危害系数 ${TARGET_HAZARD[r.reflectedTarget] ?? 0.4}`),
        h('b', {}, '最近绿化距离'), h('span', {}, `${f1(r.nearestGreenDistance)} m(近=风险高)`),
        h('b', {}, '楼层'), h('span', {}, `第 ${panel.floor} 层(低层=鸟类活动多,风险高)`),
        h('b', {}, '特殊位置'), h('span', {}, panel.seeThrough ? (panel.seeThroughReason ?? '转角/连廊') : '无'),
        h('b', {}, '玻璃类型'), h('span', {}, glass?.name ?? '—'),
        h('b', {}, '图案驱鸟折减'), h('span', {}, glass && glass.pattern !== 'none' ? `${glass.pattern} @ ${glass.patternSpacing}mm` : '无图案,无折减'),
      ),
    );
  };

  function showHeat(): void {
    if (!p.result) {
      toast('请先在「反射分析」页运行分析', 'error');
      return;
    }
    view.setHeat(true, true);
    (view as unknown as { refresh: () => void }).refresh();
  }

  const result = p.result;
  const summary = result?.summary;

  const summaryCards = summary
    ? h('div', { class: 'grid cols-4' },
        metric('高风险面板', summary.highCount, 'high'),
        metric('中风险面板', summary.mediumCount, 'medium'),
        metric('低风险面板', summary.lowCount, 'low'),
        metric('平均风险分', f1(summary.avgScore), ''),
        metric('最高风险分', f1(summary.maxScore), 'high'),
        metric('玻璃总面积', `${f1(summary.totalArea)} ㎡`, ''),
        metric('高风险面积', `${f1(summary.highRiskArea)} ㎡`, 'high'),
        metric('转角/连廊数', summary.seeThroughCount, 'medium'),
      )
    : h('div', { class: 'callout warn' }, '尚无分析结果。请先到「反射分析」页运行 GPU 反射分析,或点击下方按钮直接运行。');

  // 立面分组统计
  const facadeStats = h('div', { class: 'card' });
  function renderFacadeStats(): void {
    if (!result) {
      facadeStats.replaceChildren(h('div', { class: 'muted' }, '无数据。'));
      return;
    }
    const byFacade = new Map<number, { total: number; high: number; score: number; area: number; highArea: number }>();
    const panelById = new Map(p.panels.map((x) => [x.id, x]));
    for (const r of result.panels) {
      const panel = panelById.get(r.panelId)!;
      const az = panel.facadeAzimuth;
      const cur = byFacade.get(az) ?? { total: 0, high: 0, score: 0, area: 0, highArea: 0 };
      cur.total++;
      cur.score += r.riskScore;
      cur.area += panel.width * panel.height;
      if (r.riskLevel === 'high') { cur.high++; cur.highArea += panel.width * panel.height; }
      byFacade.set(az, cur);
    }
    const dirName = (az: number) => ({ 0: '北', 90: '东', 180: '南', 270: '西' } as Record<number, string>)[az] ?? `${az}°`;
    facadeStats.replaceChildren(
      h('h3', {}, '分立面风险统计'),
      h('div', { class: 'table-wrap' },
        h('table', {},
          h('thead', {}, h('tr', {},
            h('th', {}, '立面'), h('th', { class: 'num' }, '面板数'),
            h('th', { class: 'num' }, '高风险数'), h('th', { class: 'num' }, '平均风险分'),
            h('th', { class: 'num' }, '立面面积'), h('th', { class: 'num' }, '高风险面积'))),
          h('tbody', {}, ...[...byFacade.entries()].sort((a, b) => a[0] - b[0]).map(([az, s]) =>
            h('tr', {},
              h('td', {}, `${dirName(az)}立面 (${az}°)`),
              h('td', { class: 'num' }, String(s.total)),
              h('td', { class: 'num' }, h('span', { class: s.high ? 'tag high' : 'tag low' }, String(s.high))),
              h('td', { class: 'num' }, f1(s.score / s.total)),
              h('td', { class: 'num' }, `${f1(s.area)} ㎡`),
              h('td', { class: 'num' }, `${f1(s.highArea)} ㎡`),
            ))),
        ),
      ),
    );
  }
  renderFacadeStats();

  return h('div', {},
    projectToolbar(),
    h('div', { class: 'page-head' },
      h('h2', {}, '风险评估'),
      h('span', { class: 'sub' }, '按反射强度、绿化距离、楼层与可看穿性综合评分,立面热力图展示')),
    view.root,
    h('div', { class: 'card' },
      h('div', { class: 'toolbar' },
        h('button', { class: 'primary', onclick: showHeat }, '显示风险热力图'),
        h('button', { onclick: () => { view.setHeat(false, true); (view as unknown as { refresh: () => void }).refresh(); } }, '关闭热力图'),
        h('button', {
          onclick: async () => {
            await store.runAnalysis();
            showHeat();
            renderFacadeStats();
            toast('分析已刷新', 'ok');
          },
        }, '重新运行分析'),
      ),
      h('div', { class: 'divider' }),
      h('div', { class: 'callout' },
        `评分权重:反射 ${p.settings.weights.reflection} · 绿化距离 ${p.settings.weights.greenDistance} · `,
        `楼层 ${p.settings.weights.floor} · 可看穿 ${p.settings.weights.seeThrough}(可在设置页调整)。`,
        ` 阈值:≥${p.settings.weights.highThreshold} 高风险,≥${p.settings.weights.mediumThreshold} 中风险。`),
    ),
    summaryCards,
    h('div', { class: 'grid cols-2' }, facadeStats, detail),
  );
}

function metric(k: string, v: number | string, cls: string): HTMLElement {
  return h('div', { class: 'metric' }, h('div', { class: 'k' }, k), h('div', { class: `v ${cls}` }, String(v)));
}
function levelTag(level: string): HTMLElement {
  const map: Record<string, [string, string]> = {
    high: ['高风险', 'high'], medium: ['中风险', 'medium'], low: ['低风险', 'low'],
  };
  const [label, cls] = map[level] ?? [level, 'gray'];
  return h('span', { class: `tag ${cls}` }, label);
}
