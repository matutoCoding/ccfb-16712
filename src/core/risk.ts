// 风险评分模型: CPU 参考实现, WGSL compute 中逐条对应
import type { RiskLevel, RiskWeights } from '../types';
import { clamp } from './math';

export interface RiskInputs {
  effectiveR: number; // 有效反射率 0..1
  greenDistance: number; // 最近绿化距离 m
  floor: number;
  seeThrough: boolean;
  isCorner: boolean;
  isCorridor: boolean;
}

export interface RiskParts {
  reflectionRisk: number;
  greeningRisk: number;
  floorRisk: number;
  seeThroughRisk: number;
  score: number;
}

/** 反射风险: 反射率本身, ≥0.5 为高危反射幕墙 */
export function reflectionRisk(r: number): number {
  return clamp(r, 0, 1);
}

/** 绿化距离风险: 越近越高, 10m 内满分, 50m 外趋零 */
export function greeningRisk(distance: number): number {
  return clamp(1 - (distance - 2) / 48, 0, 1);
}

/** 楼层风险: 鸟类主要活动高度 0~40m, 中层(3~12层)撞击记录最多 */
export function floorRisk(floor: number): number {
  if (floor <= 2) return clamp(0.25 + floor * 0.1, 0, 0.45);
  if (floor <= 12) return clamp(0.45 + (floor - 2) * 0.05, 0, 1);
  return clamp(1 - (floor - 12) * 0.04, 0.2, 1);
}

/** 可看穿/转角附加风险 */
export function seeThroughRisk(seeThrough: boolean, corner: boolean, corridor: boolean): number {
  let v = 0;
  if (seeThrough) v = 1;
  else if (corridor) v = 0.9;
  else if (corner) v = 0.6;
  return v;
}

export function computeRiskParts(inp: RiskInputs, w: RiskWeights): RiskParts {
  const reflection = reflectionRisk(inp.effectiveR);
  const greening = greeningRisk(inp.greenDistance);
  const floor = floorRisk(inp.floor);
  const seeThrough = seeThroughRisk(inp.seeThrough, inp.isCorner, inp.isCorridor);
  const totalW = w.reflection + w.greening + w.floor + w.seeThrough || 1;
  const score =
    ((reflection * w.reflection +
      greening * w.greening +
      floor * w.floor +
      seeThrough * w.seeThrough) /
      totalW) *
    100;
  return {
    reflectionRisk: reflection,
    greeningRisk: greening,
    floorRisk: floor,
    seeThroughRisk: seeThrough,
    score: clamp(score, 0, 100),
  };
}

export function riskLevel(score: number): RiskLevel {
  if (score >= 75) return 'critical';
  if (score >= 55) return 'high';
  if (score >= 35) return 'medium';
  return 'low';
}

export const RISK_COLORS: Record<RiskLevel, [number, number, number]> = {
  low: [0.2, 0.75, 0.35],
  medium: [0.95, 0.8, 0.2],
  high: [0.95, 0.5, 0.15],
  critical: [0.9, 0.15, 0.15],
};

/** 0..1 连续热力色: 绿→黄→橙→红 */
export function heatColor(t: number): [number, number, number] {
  const x = clamp(t, 0, 1);
  const stops: Array<[number, [number, number, number]]> = [
    [0, [0.2, 0.75, 0.35]],
    [0.35, [0.95, 0.8, 0.2]],
    [0.65, [0.95, 0.5, 0.15]],
    [1, [0.9, 0.15, 0.15]],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (x <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const k = (x - t0) / (t1 - t0);
      return [
        c0[0] + (c1[0] - c0[0]) * k,
        c0[1] + (c1[1] - c0[1]) * k,
        c0[2] + (c1[2] - c0[2]) * k,
      ];
    }
  }
  return stops[stops.length - 1][1];
}

export const DEFAULT_WEIGHTS: RiskWeights = {
  reflection: 0.4,
  greening: 0.25,
  floor: 0.15,
  seeThrough: 0.2,
};
