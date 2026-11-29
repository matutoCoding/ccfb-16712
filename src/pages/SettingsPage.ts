// 设置页: 菲涅尔精度校验 / 评分权重 / GPU-CPU 交叉校验 / 报告导出 / 数据管理
import { h, clear, toast, label, numberInput } from '../ui/dom';
import { store } from '../core/store';
import { analysis } from '../core/analysisService';
import { storage } from '../core/storage';
import { exportReport } from '../core/report';
import type { FresnelSample } from '../types';
import { fresnelReflectance } from '../core/fresnel';
import { deg2rad } from '../core/math';

export class SettingsPage {
  el: HTMLElement;
  private samples: FresnelSample[] = [];
  private maxError = 0;
  private passed = false;
  private verified = false;

  constructor() {
    this.el = h('div', {});
    this.render();
  }

  private render(): void {
    clear(this.el);
    const p = store.project!;
    this.el.append(
      h('div', { class: 'card' },
        h('h2', {}, '菲涅尔反射模型精度校验(硬指标)'),
        h('p', { class: 'muted' },
          '对 η=1.52 的玻璃介质, 从 0°(法向) 到 89°(近掠射)逐角度对比 GPU compute 与菲涅尔解析公式的反射率, 要求最大绝对误差 < 0.01(1%); 掠射角(89°)反射率应趋近 1。'),
        h('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap' },
          h('button', { class: 'btn', onClick: () => void this.runVerify() }, '运行 GPU/公式 精度校验'),
          this.verified
            ? h('span', { class: this.passed ? 'pass' : 'fail', style: 'font-size:15px' },
              this.passed
                ? `✓ 校验通过 · 最大绝对误差 ${this.maxError.toExponential(2)} < 0.01`
                : `✗ 校验失败 · 最大误差 ${this.maxError.toFixed(4)}`)
            : h('span', { class: 'muted' }, '尚未运行'),
          h('span', { class: 'spacer' }),
          h('span', { class: 'badge info' }, analysis.kind === 'webgpu' ? 'WebGPU 模式' : 'CPU 模式(自洽校验)'),
        ),
        this.verified ? this.sampleTable() : '',
        this.verified ? this.grazingNote() : '',
      ),
    );

    // 权重
    const w = p.settings.weights;
    const weightField = (key: keyof typeof w, name: string) =>
      label(name, numberInput(w[key], 0.05, (v) => store.update((x) => {
        x.settings.weights[key] = Math.max(0, v);
      }), 0, 1));
    this.el.append(h('div', { class: 'card' },
      h('h2', {}, '风险评分权重'),
      h('div', { class: 'grid-3' },
        weightField('reflection', '反射强度权重'),
        weightField('greening', '绿化距离权重'),
        weightField('floor', '楼层权重'),
        weightField('seeThrough', '可看穿/转角权重'),
      ),
      h('div', { class: 'muted', style: 'margin-top:8px' },
        `当前权重和 ${(w.reflection + w.greening + w.floor + w.seeThrough).toFixed(2)}(自动归一化, 无需凑 1)`),
    ));

    // 通用设置 + 报告
    this.el.append(h('div', { class: 'card' },
      h('h2', {}, '通用设置'),
      h('div', { class: 'grid-3' },
        label('默认层高 (m)', numberInput(p.settings.defaultFloorHeight, 0.1, (v) =>
          store.update((x) => (x.settings.defaultFloorHeight = Math.max(2, v))), 2, 10)),
        label('自动保存', h('select', {
          onChange: (e: Event) => store.update((x) => {
            x.settings.autoSave = (e.target as HTMLSelectElement).value === '1';
          }),
        } as Record<string, string | EventListener>,
          h('option', { value: '1', ...(p.settings.autoSave ? { selected: '' } : {}) }, '开启(停止输入 0.6s 后写入 IndexedDB)'),
          h('option', { value: '0', ...(!p.settings.autoSave ? { selected: '' } : {}) }, '关闭'))),
      ),
    ));

    this.el.append(h('div', { class: 'card' },
      h('h2', {}, '报告与数据'),
      h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' },
        h('button', { class: 'btn', onClick: () => void this.exportReport() }, '导出评估报告(HTML, 可打印 PDF)'),
        h('button', { class: 'btn ghost', onClick: () => storage.exportProjectFile(p) }, '导出项目 JSON'),
        h('button', { class: 'btn ghost', onClick: () => void this.crossCheck() }, 'GPU/CPU 交叉校验'),
        h('button', { class: 'btn danger', onClick: () => void this.clearAll() }, '清空全部本地数据'),
      ),
      h('div', { id: 'crosscheck-out', class: 'muted', style: 'margin-top:10px' }),
    ));
  }

  private async runVerify(): Promise<void> {
    try {
      const r = await analysis.verifyFresnel(1.52);
      this.samples = r.samples;
      this.maxError = r.maxError;
      this.passed = r.passed;
      this.verified = true;
      this.render();
      toast(this.passed ? '菲涅尔校验通过, 误差 < 1%' : '校验未达标', this.passed ? 'ok' : 'error');
    } catch (e) {
      toast(`校验失败: ${(e as Error).message}`, 'error');
    }
  }

  private grazingNote(): HTMLElement {
    const g89 = this.samples.find((s) => s.angleDeg === 89);
    const g0 = this.samples[0];
    return h('div', { class: 'grid-3', style: 'margin-top:12px' },
      h('div', { class: 'stat' }, h('div', { class: 'v' }, g0 ? g0.cpu.toFixed(4) : '-'), h('div', { class: 'l' }, '0° 法向反射率 R0')),
      h('div', { class: 'stat' }, h('div', { class: 'v' }, g89 ? g89.cpu.toFixed(4) : '-'), h('div', { class: 'l' }, '89° 掠射反射率(应→1)')),
      h('div', { class: 'stat' }, h('div', { class: 'v' }, this.maxError.toExponential(1)), h('div', { class: 'l' }, 'GPU 最大绝对误差')),
    );
  }

  private sampleTable(): HTMLElement {
    // 关键角度抽样 + 完整数据在详情
    const keyAngles = [0, 10, 20, 30, 40, 50, 60, 70, 75, 80, 85, 87, 88, 89];
    const rows = keyAngles.map((a) => {
      const s = this.samples.find((x) => x.angleDeg === a)!;
      const formula = fresnelReflectance(1.52, Math.cos(deg2rad(a)));
      return h('tr', {},
        h('td', { class: 'num' }, `${a}°`),
        h('td', { class: 'num mono' }, s.cosTheta.toFixed(4)),
        h('td', { class: 'num mono' }, formula.toFixed(6)),
        h('td', { class: 'num mono' }, s.gpu.toFixed(6)),
        h('td', { class: 'num mono' }, s.absError.toExponential(2)),
        h('td', { class: 'num' }, s.relErrorPct < 0.01 ? '<0.01%' : s.relErrorPct.toFixed(3) + '%'),
      );
    });
    return h('div', { class: 'scroll-x', style: 'margin-top:14px' }, h('table', { class: 'compact' },
      h('thead', {}, h('tr', {},
        h('th', { class: 'num' }, '入射角'), h('th', { class: 'num' }, 'cosθ'),
        h('th', { class: 'num' }, '公式 F(η,θ)'), h('th', { class: 'num' }, 'GPU 结果'),
        h('th', { class: 'num' }, '绝对误差'), h('th', { class: 'num' }, '相对误差'))),
      h('tbody', {}, ...rows)));
  }

  private async crossCheck(): Promise<void> {
    const out = document.getElementById('crosscheck-out');
    if (!out) return;
    const gpuResults = await analysis.analyze(store.project!);
    const cpuResults = analysis.cpuReference(store.project!);
    const gpuMap = new Map(gpuResults.map((r) => [r.panelId, r]));
    let maxDelta = 0;
    let mismatch = 0;
    for (const c of cpuResults) {
      const g = gpuMap.get(c.panelId);
      if (!g) { mismatch++; continue; }
      maxDelta = Math.max(maxDelta, Math.abs(g.effectiveR - c.effectiveR), Math.abs(g.riskScore - c.riskScore));
      if (g.content !== c.content || g.riskLevel !== c.riskLevel) mismatch++;
    }
    out.innerHTML = '';
    out.append(
      h('div', {}, `交叉校验完成: ${cpuResults.length} 块面板 · 反射率/风险分最大偏差 ${maxDelta.toExponential(2)} · 分类不一致 ${mismatch} 项`),
      analysis.kind === 'cpu' ? h('div', { style: 'color:var(--warn)' }, '当前为 CPU 模式, 两条路径为同一实现; 安装支持 WebGPU 的浏览器(Chrome/Edge 113+)可验证 GPU 路径') : '',
    );
    toast('交叉校验完成', 'ok');
  }

  private async exportReport(): Promise<void> {
    await store.saveNow();
    const results = await analysis.analyze(store.project!);
    const fresnel = analysis.fresnelReport?.maxError ?? null;
    exportReport(store.project!, results, fresnel);
    toast('报告已导出(HTML, 浏览器打开后可打印为 PDF)', 'ok');
  }

  private async clearAll(): Promise<void> {
    if (!confirm('将清空 IndexedDB 中全部项目与设置, 建议先导出备份。确认继续?')) return;
    await storage.clearAll();
    await storage.setKv('seeded_v1', false);
    toast('本地数据已清空, 刷新页面后将重新生成示例项目');
  }
}
