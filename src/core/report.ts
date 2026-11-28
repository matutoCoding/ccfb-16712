// 评估报告导出:生成独立 HTML(内嵌风险立面快照、统计、改造清单)
import type { Project } from './types';
import { retrofitArea } from './analysis';

function f1(x: number | undefined | null): string {
  return (x ?? 0).toFixed(1);
}
function pct(x: number): string {
  return `${(x * 100).toFixed(1)}%`;
}
function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

export function exportReport(project: Project, snapshot: HTMLCanvasElement | null): void {
  const p = project;
  const result = p.result;
  const img = snapshot ? snapshot.toDataURL('image/png') : '';
  const s = result?.summary;
  const retrofit = result?.retrofitSummary;

  const facadeRows = (() => {
    if (!result) return '';
    const byFacade = new Map<number, { total: number; high: number; score: number; area: number }>();
    const panelById = new Map(p.panels.map((x) => [x.id, x]));
    for (const r of result.panels) {
      const panel = panelById.get(r.panelId)!;
      const cur = byFacade.get(panel.facadeAzimuth) ?? { total: 0, high: 0, score: 0, area: 0 };
      cur.total++; cur.score += r.riskScore; cur.area += panel.width * panel.height;
      if (r.riskLevel === 'high') cur.high++;
      byFacade.set(panel.facadeAzimuth, cur);
    }
    return [...byFacade.entries()].sort((a, b) => a[0] - b[0]).map(([az, v]) =>
      `<tr><td>${az}° 立面</td><td class="num">${v.total}</td><td class="num">${v.high}</td>
       <td class="num">${f1(v.score / v.total)}</td><td class="num">${f1(v.area)} ㎡</td></tr>`).join('');
  })();

  const retrofitRows = (() => p.panels
    .filter((x) => x.retrofitGlassId && x.retrofitGlassId !== x.glassId)
    .map((panel) => {
      const before = result?.panels.find((r) => r.panelId === panel.id);
      const after = result?.retrofitPanels?.find((r) => r.panelId === panel.id);
      const g2 = p.glassLibrary.find((g) => g.id === panel.retrofitGlassId);
      return `<tr>
        <td>${esc(panel.id)}</td><td>${panel.facadeAzimuth}°</td><td class="num">${panel.floor}</td>
        <td>${esc(p.glassLibrary.find((g) => g.id === panel.glassId)?.name ?? '—')}</td>
        <td>${esc(g2?.name ?? '—')}</td>
        <td class="num">${f1(panel.width * panel.height)}</td>
        <td class="num">${f1(before?.riskScore ?? 0)}</td>
        <td class="num">${f1(after?.riskScore ?? 0)}</td>
      </tr>`;
    }).join(''))();

  const seeThrough = p.panels.filter((x) => x.seeThrough);

  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>防鸟撞评估报告 - ${esc(p.meta.name)}</title>
<style>
body{font-family:'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;margin:36px;color:#1c2430;line-height:1.6}
h1{font-size:24px;margin-bottom:4px}h2{font-size:17px;border-left:4px solid #1f6fb2;padding-left:9px;margin-top:28px}
table{border-collapse:collapse;width:100%;font-size:13px;margin-top:8px}
th,td{border:1px solid #ccd4df;padding:6px 9px;text-align:left}.num{text-align:right;font-variant-numeric:tabular-nums}
th{background:#eef3f9}.meta{color:#5a6675;font-size:13px}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:10px 0}
.kpi{background:#f4f6fa;border:1px solid #dde3ec;border-radius:8px;padding:11px}
.kpi b{display:block;font-size:22px}.high{color:#d93b30}.medium{color:#b07d10}.low{color:#2f9e6e}
img{max-width:100%;border:1px solid #dde3ec;border-radius:8px;margin-top:8px}
.foot{margin-top:34px;color:#889;font-size:12px;border-top:1px solid #dde3ec;padding-top:10px}
.badge{display:inline-block;background:#eef3f9;border-radius:12px;padding:2px 10px;font-size:12px;margin-right:6px}
</style></head><body>
<h1>建筑玻璃防鸟撞评估报告</h1>
<div class="meta">
  <p><b>项目:</b>${esc(p.meta.name)} &nbsp; <b>地点:</b>${esc(p.meta.location || '—')}<br>
  <b>生成时间:</b>${new Date().toLocaleString('zh-CN')}<br>
  <span class="badge">玻璃面板 ${p.panels.length} 块</span>
  <span class="badge">环境元素 ${p.environment.length} 个</span>
  <span class="badge">计算后端:${result?.backend === 'webgpu' ? 'WebGPU compute' : 'CPU(同公式)'}</span>
  <span class="badge">飞行高度 ${p.analysisConfig.flightHeight}m / 方向 ${p.analysisConfig.flightAzimuth}°</span></p>
</div>

<h2>1. 评估方法与菲涅尔模型</h2>
<p>反射率采用空气-玻璃介质界面的精确菲涅尔公式:由 Snell 定律求折射角,分别计算 s、p 偏振振幅反射系数,
取能量反射率 R(θ)=(r<sub>s</sub>²+r<sub>p</sub>²)/2;镀膜玻璃以法向实测反射率 R₀ 为初值,
按精确菲涅尔曲线形状缩放,保证掠射角反射率趋近 1。GPU(compute shader)与 CPU 参考实现使用同一公式,
设置页内置逐角度自检,误差 &lt; 1%。风险分综合反射强度(含反射目标危害)、周边绿化距离、楼层与可看穿性,
并对间距达标的防鸟撞图案施加风险折减。</p>

<h2>2. 风险立面图</h2>
${img ? `<img src="${img}" alt="风险热力立面图">` : '<p class="meta">(未捕获 3D 视图快照)</p>'}

<h2>3. 总体风险指标</h2>
<div class="grid">
  <div class="kpi">高风险面板<b class="high">${s?.highCount ?? '—'}</b></div>
  <div class="kpi">中风险面板<b class="medium">${s?.mediumCount ?? '—'}</b></div>
  <div class="kpi">低风险面板<b class="low">${s?.lowCount ?? '—'}</b></div>
  <div class="kpi">平均风险分<b>${f1(s?.avgScore ?? 0)}</b></div>
  <div class="kpi">最高风险分<b class="high">${f1(s?.maxScore ?? 0)}</b></div>
  <div class="kpi">玻璃总面积<b>${f1(s?.totalArea ?? 0)} ㎡</b></div>
  <div class="kpi">高风险面积<b class="high">${f1(s?.highRiskArea ?? 0)} ㎡</b></div>
  <div class="kpi">转角/连廊<b class="medium">${s?.seeThroughCount ?? 0}</b></div>
</div>

<h2>4. 分立面统计</h2>
<table><thead><tr><th>立面</th><th class="num">面板数</th><th class="num">高风险数</th><th class="num">平均风险分</th><th class="num">面积</th></tr></thead>
<tbody>${facadeRows || '<tr><td colspan="5">无分析数据</td></tr>'}</tbody></table>

<h2>5. 转角与可看穿连廊(重点风险位置)</h2>
${seeThrough.length ? `<table><thead><tr><th>面板</th><th>原因</th><th class="num">楼层</th></tr></thead><tbody>
${seeThrough.map((x) => `<tr><td>${esc(x.id)}</td><td>${esc(x.seeThroughReason ?? '转角/连廊')}</td><td class="num">${x.floor}</td></tr>`).join('')}
</tbody></table>` : '<p class="meta">未检出。</p>'}

<h2>6. 改造清单与前后对比</h2>
${retrofit ? `<div class="grid">
  <div class="kpi">改造面积<b class="medium">${f1(retrofitArea(p))} ㎡</b></div>
  <div class="kpi">平均风险分<b>${f1(s?.avgScore ?? 0)} → ${f1(retrofit.avgScore)}</b></div>
  <div class="kpi">高风险数<b class="high">${s?.highCount ?? 0} → ${retrofit.highCount}</b></div>
  <div class="kpi">高风险面积<b class="high">${f1(s?.highRiskArea ?? 0)} → ${f1(retrofit.highRiskArea)} ㎡</b></div>
</div>` : '<p class="meta">尚未生成改造方案,以下为空白清单。</p>'}
<table><thead><tr><th>面板</th><th>立面</th><th class="num">楼层</th><th>现状玻璃</th><th>改造玻璃</th><th class="num">面积(㎡)</th><th class="num">现状分</th><th class="num">改造后分</th></tr></thead>
<tbody>${retrofitRows || '<tr><td colspan="8">无改造项</td></tr>'}</tbody></table>

<h2>7. 结论与建议</h2>
<ul>
<li>高风险玻璃集中于反射树木/天空且绿化距离近的低楼层立面,优先更换间距 ≤ ${p.settings.birdSafeSpacing}mm 的点阵或条纹防鸟玻璃。</li>
<li>转角与可看穿连廊位置鸟类最易误判为可飞行通道,建议结合图案玻璃与室外遮蔽(挑檐、绿化屏障)综合处理。</li>
<li>临水体立面反射水面同样具有吸引力,建议纳入与近树立面同等的改造优先级。</li>
<li>改造后残余高风险面板应复核图案覆盖率(建议 ≥ 20%)与现场安装间距。</li>
</ul>
<div class="foot">本报告由建筑玻璃防鸟撞评估系统自动生成 · 菲涅尔反射率与风险分均可在系统内逐面板追溯 · 降幅参考值 ${pct((s && retrofit) ? (s.avgScore - retrofit.avgScore) / Math.max(1, s.avgScore) : 0)}</div>
</body></html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${p.meta.name.replace(/[\\/:*?"<>|]/g, '_')}_防鸟撞评估报告.html`;
  a.click();
  URL.revokeObjectURL(url);
}
