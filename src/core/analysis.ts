// 反射分析 + 风险评估 CPU 流水线(GPU compute 的同构参考与兜底)
import type {
  AnalysisConfig,
  EnvElement,
  GlassPanel,
  GlassType,
  PanelResult,
  Project,
  ProjectSettings,
  RiskSummary,
} from './types';
import { azimuthToDir, clamp, deg2rad, dot, rad2deg, reflect } from './math';
import { coatedReflectance } from './fresnel';
import { birdIncidence, nearestGreenDistance, traceEnvironment } from './geometry';
import { TARGET_HAZARD, scorePanel } from './risk';

/** 单方向采样结果 */
interface Sample {
  cosTheta: number;
  fresnelR: number;
  target: string;
  facing: boolean;
}

function sampleDirection(
  panel: GlassPanel,
  glass: GlassType,
  azimuth: number,
  height: number,
  env: EnvElement[],
  rayDistance: number,
): Sample {
  const { cosTheta, incoming, facing } = birdIncidence(panel, azimuth, height);
  const fresnelR = coatedReflectance(cosTheta, glass.ior, glass.reflectance);
  const refl = reflect(incoming, panel.normal);
  // 反射起点抬离表面避免自交
  const origin: [number, number, number] = [
    panel.center[0] + panel.normal[0] * 0.05,
    panel.center[1] + panel.normal[1] * 0.05,
    panel.center[2] + panel.normal[2] * 0.05,
  ];
  const hit = traceEnvironment(origin, refl, env, rayDistance);
  let target = 'none';
  if (hit) target = hit.target;
  else if (refl[1] > 0.02) target = 'sky';
  return { cosTheta, fresnelR, target, facing };
}

/**
 * 对一块面板跑完整分析。glassOverride 用于措施方案的改造后复算。
 */
export function analyzePanel(
  panel: GlassPanel,
  glassOverride: GlassType | undefined,
  config: AnalysisConfig,
  settings: ProjectSettings,
  env: EnvElement[],
  glassLibrary: GlassType[],
): PanelResult {
  const glass =
    glassOverride ?? glassLibrary.find((g) => g.id === panel.glassId) ?? glassLibrary[0];

  // 方向扇形采样
  const half = config.sweepHalfAngle;
  const n = Math.max(1, config.sweepSamples);
  const samples: Sample[] = [];
  for (let i = 0; i < n; i++) {
    const az = config.flightAzimuth - half + (2 * half * i) / Math.max(1, n - 1);
    samples.push(
      sampleDirection(panel, glass, az, config.flightHeight, env, config.rayDistance),
    );
  }
  const facingSamples = samples.filter((s) => s.facing);
  const pool = facingSamples.length ? facingSamples : samples;

  const avgCos = pool.reduce((a, s) => a + s.cosTheta, 0) / pool.length;
  const incidenceDeg = rad2deg(Math.acos(clamp(avgCos, 0, 1)));
  const fresnelR = pool.reduce((a, s) => a + s.fresnelR, 0) / pool.length;

  // 反射目标:按危害权重取最高(树>水>天),同权取出现次数最多
  const priority: Record<string, number> = { tree: 4, water: 3, sky: 2, ground: 1, none: 0 };
  let reflectedTarget: PanelResult['reflectedTarget'] = 'sky';
  let bestPrio = -1;
  for (const s of pool) {
    const p = priority[s.target] ?? 0;
    if (p > bestPrio) {
      bestPrio = p;
      reflectedTarget = s.target as PanelResult['reflectedTarget'];
    }
  }

  // 鸟视角分类:反射主导 / 透射看穿 / 看得见玻璃本身
  const trans = clamp(glass.transmittance, 0, 1);
  let viewClass: PanelResult['viewClass'];
  if (fresnelR >= trans) viewClass = 'reflective';
  else if (trans >= 0.35) viewClass = 'transparent';
  else viewClass = 'visible-glass';
  if (panel.seeThrough && viewClass !== 'reflective') viewClass = 'transparent';

  const green = nearestGreenDistance(panel, env);
  const { score, level } = scorePanel(
    {
      fresnelR,
      reflectedTarget,
      nearestGreen: green,
      floor: panel.floor,
      seeThrough: !!panel.seeThrough,
      glass,
    },
    settings,
  );

  return {
    panelId: panel.id,
    incidenceDeg,
    fresnelR,
    reflectedTarget,
    viewClass,
    nearestGreenDistance: green,
    riskScore: score,
    riskLevel: level,
  };
}

export function summarize(
  panels: GlassPanel[],
  results: PanelResult[],
  settings: ProjectSettings,
): RiskSummary {
  let high = 0,
    medium = 0,
    low = 0,
    seeThrough = 0,
    scoreSum = 0,
    maxScore = 0,
    totalArea = 0,
    highArea = 0;
  const byId = new Map(results.map((r) => [r.panelId, r]));
  for (const p of panels) {
    const r = byId.get(p.id);
    if (!r) continue;
    const area = p.width * p.height;
    totalArea += area;
    scoreSum += r.riskScore;
    maxScore = Math.max(maxScore, r.riskScore);
    if (p.seeThrough) seeThrough++;
    if (r.riskLevel === 'high') {
      high++;
      highArea += area;
    } else if (r.riskLevel === 'medium') medium++;
    else low++;
  }
  return {
    panelCount: results.length,
    highCount: high,
    mediumCount: medium,
    lowCount: low,
    seeThroughCount: seeThrough,
    avgScore: results.length ? scoreSum / results.length : 0,
    maxScore,
    totalArea,
    highRiskArea: highArea,
  };
}

/** 全项目分析(当前玻璃状态) */
export function analyzeProject(project: Project, backend: 'webgpu' | 'cpu'): PanelResult[] {
  return project.panels.map((p) =>
    analyzePanel(
      p,
      undefined,
      project.analysisConfig,
      project.settings,
      project.environment,
      project.glassLibrary,
    ),
  );
}

/** 改造后复算(读取 panel.retrofitGlassId) */
export function analyzeRetrofit(project: Project): PanelResult[] {
  return project.panels.map((p) => {
    const override = p.retrofitGlassId
      ? project.glassLibrary.find((g) => g.id === p.retrofitGlassId)
      : undefined;
    return analyzePanel(
      p,
      override,
      project.analysisConfig,
      project.settings,
      project.environment,
      project.glassLibrary,
    );
  });
}

/** 统计改造面积(平方米) */
export function retrofitArea(project: Project): number {
  return project.panels
    .filter((p) => p.retrofitGlassId && p.retrofitGlassId !== p.glassId)
    .reduce((a, p) => a + p.width * p.height, 0);
}

/** 供 GPU/自检使用:方向扇形的方位角序列 */
export function sweepAzimuths(config: AnalysisConfig): number[] {
  const half = config.sweepHalfAngle;
  const n = Math.max(1, config.sweepSamples);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    out.push(config.flightAzimuth - half + (2 * half * i) / Math.max(1, n - 1));
  }
  return out;
}

/** 鸟入射的几何量(WGSL 中同名计算),暴露给单测 */
export function incidenceGeometry(
  normal: [number, number, number],
  azimuthDeg: number,
): { dir: [number, number, number]; dot: number } {
  const dir = azimuthToDir(azimuthDeg);
  return { dir, dot: dot(dir, normal) };
}

export function _internalDeg2rad(d: number): number {
  return deg2rad(d);
}
