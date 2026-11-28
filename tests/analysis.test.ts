import { describe, it, expect } from 'vitest';
import { rayBoxY, raySphere, traceEnvironment, nearestGreenDistance, markSpecialPanels } from '../src/core/geometry';
import { createMallProject, createOfficeProject, DEFAULT_SETTINGS } from '../src/core/defaults';
import { runCPU } from '../src/webgpu/compute';
import { analyzePanel, retrofitArea } from '../src/core/analysis';
import type { EnvElement, GlassPanel, Project } from '../src/core/types';

describe('射线求交', () => {
  it('射线命中球体', () => {
    // 射线高度与球心齐平,间距 5、半径 1 → 命中距离 4
    const t = raySphere([0, 1, 0], [0, 0, -1], [0, 1, -5], 1, 100);
    expect(t).not.toBeNull();
    expect(t!).toBeCloseTo(4, 5);
  });

  it('射线偏离球体返回 null', () => {
    expect(raySphere([0, 1, 0], [0, 0, -1], [5, 1, -5], 1, 100)).toBeNull();
  });

  it('射线命中水面盒体', () => {
    // 水面中心 z=-10,射线从 z=0 水平射去,命中距离 10
    const t = rayBoxY([0, 0, 0], [0, 0, -1], [0, 0, -10], [5, 0.15, 5], 0, 100);
    expect(t).not.toBeNull();
    expect(t!).toBeCloseTo(5, 5);
  });

  it('环境追踪优先返回最近的树', () => {
    // 冠心位于 0.65×树高 = 3.9m,射线取同高度确保命中
    const env: EnvElement[] = [
      { id: 'a', kind: 'tree', position: [0, 0, -8], radius: 1.5, height: 6 },
      { id: 'b', kind: 'water', position: [0, 0, -20], radius: 6, height: 0, halfExtents: [6, 0.15, 6] },
    ];
    const hit = traceEnvironment([0, 3.9, 0], [0, 0, -1], env, 100);
    expect(hit?.target).toBe('tree');
  });

  it('向上无命中判定为天空方向(返回 null 由上层分类)', () => {
    const hit = traceEnvironment([0, 2, 0], [0, 1, 0], [], 100);
    expect(hit).toBeNull();
  });
});

describe('绿化距离与特殊面板', () => {
  it('最近绿化距离减去树冠半径', () => {
    const panel: GlassPanel = {
      id: 'x', center: [0, 10, 0], normal: [0, 0, 1], width: 2, height: 3,
      glassId: 'g', facadeAzimuth: 180, floor: 3,
    };
    const env: EnvElement[] = [
      { id: 't', kind: 'tree', position: [0, 0, 10], radius: 2, height: 7 },
    ];
    expect(nearestGreenDistance(panel, env)).toBeCloseTo(8, 6);
  });

  it('商场连廊成对玻璃被标记为可看穿', () => {
    const p = createMallProject();
    const marked = p.panels.filter((x) => x.seeThrough);
    expect(marked.length).toBeGreaterThan(0);
    expect(marked.some((x) => x.seeThroughReason?.includes('连廊'))).toBe(true);
  });

  it('办公楼转角面板被标记', () => {
    const p = createOfficeProject();
    markSpecialPanels(p.panels, DEFAULT_SETTINGS);
    expect(p.panels.some((x) => x.seeThrough && x.seeThroughReason?.includes('转角'))).toBe(true);
  });
});

describe('CPU 分析流水线', () => {
  it('办公楼:临湖近树南立面风险高于远绿化立面', () => {
    const p = createOfficeProject();
    const { panels, summary } = runCPU(p);
    expect(panels.length).toBe(p.panels.length);
    expect(summary.panelCount).toBeGreaterThan(0);
    const byId = new Map(panels.map((r) => [r.panelId, r]));
    const southLow = panels.filter((r) => {
      const panel = p.panels.find((x) => x.id === r.panelId)!;
      return panel.facadeAzimuth === 180 && panel.floor <= 3;
    });
    const northHigh = panels.filter((r) => {
      const panel = p.panels.find((x) => x.id === r.panelId)!;
      return panel.facadeAzimuth === 0 && panel.floor >= 8;
    });
    const avg = (arr: typeof panels) => arr.reduce((a, r) => a + r.riskScore, 0) / arr.length;
    expect(avg(southLow)).toBeGreaterThan(avg(northHigh));
    expect(byId.size).toBe(panels.length);
  });

  it('所有风险分在 0~100 且分级与阈值一致', () => {
    const p = createOfficeProject();
    const { panels } = runCPU(p);
    for (const r of panels) {
      expect(r.riskScore).toBeGreaterThanOrEqual(0);
      expect(r.riskScore).toBeLessThanOrEqual(100);
      const w = p.settings.weights;
      const expectLevel = r.riskScore >= w.highThreshold ? 'high' : r.riskScore >= w.mediumThreshold ? 'medium' : 'low';
      expect(r.riskLevel).toBe(expectLevel);
    }
  });

  it('更换达标防鸟玻璃后风险下降,改造面积正确', () => {
    const p = createMallProject();
    const before = runCPU(p).panels;
    const safe = p.glassLibrary.find((g) => g.pattern === 'dots' && g.patternSpacing <= 100)!;
    expect(safe).toBeTruthy();
    // 给连廊玻璃换防鸟玻璃
    for (const panel of p.panels.filter((x) => x.id.startsWith('BR'))) panel.retrofitGlassId = safe.id;
    const area = retrofitArea(p);
    expect(area).toBeGreaterThan(0);
    const after = p.panels.map((panel) =>
      analyzePanel(panel, p.glassLibrary.find((g) => g.id === panel.retrofitGlassId),
        p.analysisConfig, p.settings, p.environment, p.glassLibrary));
    const avg = (arr: typeof before) => arr.reduce((a, r) => a + r.riskScore, 0) / arr.length;
    expect(avg(after)).toBeLessThan(avg(before));
  });

  it('两个测试项目结构完整', () => {
    for (const p of [createOfficeProject(), createMallProject()] as Project[]) {
      expect(p.panels.length).toBeGreaterThan(10);
      expect(p.environment.length).toBeGreaterThan(0);
      expect(p.glassLibrary.length).toBeGreaterThanOrEqual(5);
      expect(p.masses.length).toBeGreaterThan(0);
      for (const panel of p.panels) {
        expect(p.glassLibrary.some((g) => g.id === panel.glassId)).toBe(true);
      }
    }
  });
});
