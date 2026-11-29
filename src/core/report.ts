// 评估报告导出: 单文件 HTML(含风险立面示意图 SVG + 统计 + 改造清单), 可直接打印为 PDF
import type { PanelAnalysis, Project, RiskLevel } from '../types';
import { quadArea } from './math';
import { downloadBlob } from './storage';

const LEVEL_NAME: Record<RiskLevel, string> = {
  low: '低', medium: '中', high: '高', critical: '极高',
};
const LEVEL_COLOR: Record<RiskLevel, string> = {
  low: '#33bf59', medium: '#f2cc33', high: '#f28026', critical: '#e62626',
};

export function exportReport(project: Project, results: PanelAnalysis[], fresnelMaxError: number | null): void {
  const resultMap = new Map(results.map((r) => [r.panelId, r]));
  const matMap = new Map(project.materials.map((m) => [m.id, m]));
  const counts: Record<RiskLevel, number> = { low: 0, medium: 0, high: 0, critical: 0 };
  results.forEach((r) => counts[r.riskLevel]++);
  const avg = results.length ? results.reduce((s, r) => s + r.riskScore, 0) / results.length : 0;

  const replaced = project.panels.filter((p) => p.overrideMaterialId);
  const areaReplaced = replaced.reduce((s, p) => s + quadArea(p.points), 0);

  // 俯视立面示意 SVG: 按面板中心点投影到 X-Y 平面
  const svg = buildElevationSvg(project, results);

  const tableRows = project.panels
    .map((p) => ({ p, r: resultMap.get(p.id)! }))
    .sort((a, b) => b.r.riskScore - a.r.riskScore)
    .map(({ p, r }) => {
      const mat = matMap.get(p.overrideMaterialId ?? p.materialId);
      return `<tr>
        <td>${escapeHtml(p.name)}</td>
        <td class="num">${p.floor}</td>
        <td class="num">${r.incidenceDeg.toFixed(1)}°</td>
        <td class="num">${(r.effectiveR * 100).toFixed(1)}%</td>
        <td class="num">${r.riskScore.toFixed(1)}</td>
        <td><span class="lv" style="background:${LEVEL_COLOR[r.riskLevel]}">${LEVEL_NAME[r.riskLevel]}</span></td>
        <td>${r.seeThrough ? '可看穿' : p.isCorner ? '转角' : '—'}</td>
        <td>${escapeHtml(mat?.name ?? '')}</td>
        <td class="num">${quadArea(p.points).toFixed(1)}</td>
      </tr>`;
    })
    .join('');

  const retrofitRows = replaced
    .map((p) => {
      const before = resultMap.get(p.id)!;
      const mat = matMap.get(p.overrideMaterialId!)!;
      return `<tr>
        <td>${escapeHtml(p.name)}</td>
        <td>${escapeHtml(mat.name)}</td>
        <td class="num">${quadArea(p.points).toFixed(2)}</td>
        <td class="num">${before.riskScore.toFixed(1)}</td>
      </tr>`;
    })
    .join('');

  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>${escapeHtml(project.meta.name)} - 防鸟撞评估报告</title>
<style>
  body { font-family: 'Microsoft YaHei', sans-serif; margin: 36px; color: #1c2733; }
  h1 { font-size: 22px; } h2 { font-size: 16px; margin-top: 28px; border-left: 4px solid #2d7dd2; padding-left: 8px; }
  table { border-collapse: collapse; width: 100%; font-size: 12px; margin-top: 10px; }
  th, td { border: 1px solid #b8c4d0; padding: 5px 8px; }
  th { background: #eef3f8; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .lv { color: #fff; padding: 1px 8px; border-radius: 10px; font-size: 11px; }
  .meta { color: #5a6b7d; font-size: 13px; line-height: 1.8; }
  .summary div { display: inline-block; border: 1px solid #b8c4d0; border-radius: 8px; padding: 10px 18px; margin: 6px 10px 6px 0; text-align: center; }
  .summary .v { font-size: 22px; font-weight: 700; }
  .summary .l { font-size: 11px; color: #5a6b7d; }
  svg { border: 1px solid #d4dde7; border-radius: 8px; background: #f7fafc; max-width: 100%; }
  .foot { margin-top: 40px; color: #8495a6; font-size: 11px; }
  @media print { body { margin: 12mm; } }
</style></head><body>
<h1>建筑玻璃幕墙防鸟撞评估报告</h1>
<div class="meta">
  项目: <b>${escapeHtml(project.meta.name)}</b><br>
  地点: ${escapeHtml(project.meta.location || '—')}<br>
  说明: ${escapeHtml(project.meta.description || '—')}<br>
  评估参数: 鸟类飞行高度 ${project.bird.flightHeight}m · 方向 ${project.bird.direction}° · 观察距离 ${project.bird.distance}m<br>
  生成时间: ${new Date().toLocaleString()}
</div>

<h2>一、风险总览</h2>
<div class="summary">
  <div><div class="v">${results.length}</div><div class="l">玻璃面板总数</div></div>
  <div><div class="v">${avg.toFixed(1)}</div><div class="l">平均风险分</div></div>
  <div><div class="v" style="color:${LEVEL_COLOR.critical}">${counts.critical}</div><div class="l">极高风险</div></div>
  <div><div class="v" style="color:${LEVEL_COLOR.high}">${counts.high}</div><div class="l">高风险</div></div>
  <div><div class="v" style="color:${LEVEL_COLOR.medium}">${counts.medium}</div><div class="l">中风险</div></div>
  <div><div class="v" style="color:${LEVEL_COLOR.low}">${counts.low}</div><div class="l">低风险</div></div>
  <div><div class="v">${areaReplaced.toFixed(1)} m²</div><div class="l">拟改造面积</div></div>
</div>
<p class="meta">菲涅尔反射模型 GPU/公式校验最大绝对误差:
  <b>${fresnelMaxError === null ? '未校验(CPU 模式)' : fresnelMaxError.toExponential(2)}</b>
  (验收阈值 0.01)</p>

<h2>二、风险立面示意图(颜色 = 风险等级)</h2>
${svg}

<h2>三、逐面板评估明细</h2>
<table><thead><tr>
  <th>面板</th><th>楼层</th><th>入射角</th><th>有效反射率</th><th>风险分</th>
  <th>等级</th><th>标记</th><th>采用材料</th><th>面积 m²</th>
</tr></thead><tbody>${tableRows}</tbody></table>

<h2>四、防鸟撞改造清单</h2>
${replaced.length ? `<table><thead><tr><th>面板</th><th>替换材料</th><th>面积 m²</th><th>改造前风险分</th></tr></thead>
  <tbody>${retrofitRows}</tbody></table>
  <p class="meta">改造面积合计: <b>${areaReplaced.toFixed(2)} m²</b> · 涉及面板 ${replaced.length} 块</p>`
  : '<p class="meta">尚未配置改造措施, 可在系统「措施方案」页一键替换高风险玻璃。</p>'}

<div class="foot">本报告由建筑玻璃防鸟撞评估系统(TypeScript + WebGPU)自动生成, 反射率按菲涅尔公式随入射角计算, 掠射角反射率趋近 1。</div>
</body></html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  downloadBlob(blob, `${project.meta.name}_防鸟撞评估报告.html`);
}

function buildElevationSvg(project: Project, results: PanelAnalysis[]): string {
  const resultMap = new Map(results.map((r) => [r.panelId, r]));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of project.panels) {
    for (const pt of p.points) {
      minX = Math.min(minX, pt[0]); maxX = Math.max(maxX, pt[0]);
      minY = Math.min(minY, pt[1]); maxY = Math.max(maxY, pt[1]);
    }
  }
  if (!isFinite(minX)) return '<p class="meta">暂无玻璃面板</p>';
  const pad = 30;
  const w = 900;
  const h = 420;
  const sx = (w - pad * 2) / Math.max(1, maxX - minX);
  const sy = (h - pad * 2) / Math.max(1, maxY - minY);
  const scale = Math.min(sx, sy);
  const ox = pad - minX * scale;
  const oy = h - pad + minY * scale;
  const rects = project.panels
    .map((p) => {
      const r = resultMap.get(p.id);
      const color = r ? LEVEL_COLOR[r.riskLevel] : '#8899aa';
      const pts = p.points.map((pt) => `${(pt[0] * scale + ox).toFixed(1)},${(oy - pt[1] * scale).toFixed(1)}`).join(' ');
      return `<polygon points="${pts}" fill="${color}" fill-opacity="0.82" stroke="#fff" stroke-width="0.6">
        <title>${escapeHtml(p.name)} 风险分 ${r?.riskScore.toFixed(1) ?? '-'}</title></polygon>`;
    })
    .join('');
  const legend = (Object.keys(LEVEL_COLOR) as RiskLevel[])
    .map((k) => `<rect x="${w - 150}" y="${10 + ['low', 'medium', 'high', 'critical'].indexOf(k) * 20}" width="14" height="14" fill="${LEVEL_COLOR[k]}"/>
      <text x="${w - 130}" y="${22 + ['low', 'medium', 'high', 'critical'].indexOf(k) * 20}" font-size="12" fill="#334">${LEVEL_NAME[k]}风险</text>`)
    .join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%">${rects}${legend}
    <text x="${pad}" y="${h - 6}" font-size="11" fill="#667">X 方向立面投影(m), 悬停色块可见面板名称与风险分</text></svg>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
