// 风险评分引擎(CPU 参考;GPU compute 中逐项对应)
import type { GlassType, ProjectSettings, RiskWeights } from './types';
import { smoothstep } from './math';

/** 反射目标的危害权重:树最危险(鸟把反射的树林当栖息地) */
export const TARGET_HAZARD: Record<string, number> = {
  tree: 1.0,
  water: 0.8,
  sky: 0.45,
  ground: 0.35,
  none: 0.4,
};

export interface RiskInput {
  fresnelR: number;
  reflectedTarget: string;
  nearestGreen: number;
  floor: number;
  seeThrough: boolean;
  glass: GlassType;
}

/** 鸟类友好图案的风险折减(间距达标且覆盖率足够才生效) */
export function patternDeterrence(glass: GlassType, safeSpacing: number): number {
  if (glass.pattern === 'none') return 1;
  if (glass.patternSpacing > safeSpacing) return 1;
  if (glass.patternCoverage < 0.2) return 1;
  // 覆盖率越高驱鸟越强,残余风险最低 15%
  return Math.max(0.15, 1 - 0.8 * glass.patternCoverage);
}

/** 原始风险分 0~100(不含图案折减) */
export function rawRiskScore(input: RiskInput, w: RiskWeights): number {
  const reflectionFactor = input.fresnelR * (TARGET_HAZARD[input.reflectedTarget] ?? 0.4);
  const greenFactor = 1 - smoothstep(w.greenNear, w.greenFar, input.nearestGreen);
  const floorFactor = 1 - smoothstep(1, Math.max(2, w.floorCutoff), input.floor);
  const seeThroughFactor = input.seeThrough ? 1 : 0;

  const num =
    w.reflection * reflectionFactor +
    w.greenDistance * greenFactor +
    w.floor * floorFactor +
    w.seeThrough * seeThroughFactor;
  const den = w.reflection + w.greenDistance + w.floor + w.seeThrough;
  return (num / den) * 100;
}

export function levelForScore(score: number, w: RiskWeights): 'low' | 'medium' | 'high' {
  if (score >= w.highThreshold) return 'high';
  if (score >= w.mediumThreshold) return 'medium';
  return 'low';
}

/** 完整评分:原始分 × 图案折减 → 分级 */
export function scorePanel(
  input: RiskInput,
  settings: ProjectSettings,
): { score: number; level: 'low' | 'medium' | 'high' } {
  const raw = rawRiskScore(input, settings.weights);
  const deterrence = patternDeterrence(input.glass, settings.birdSafeSpacing);
  const score = Math.min(100, raw * deterrence);
  return { score, level: levelForScore(score, settings.weights) };
}
