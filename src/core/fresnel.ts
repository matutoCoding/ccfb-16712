// 菲涅尔反射 —— 精确公式实现(CPU 参考实现)
// ----------------------------------------------------------------
// 空气(折射率 n1=1)→ 玻璃(折射率 n2=IOR)介质界面,入射角 θi,折射角 θt:
//   Snell 定律: n1 sinθi = n2 sinθt
//   s 偏振(TE)振幅反射系数: rs = (n1 cosθi − n2 cosθt) / (n1 cosθi + n2 cosθt)
//   p 偏振(TM)振幅反射系数: rp = (n2 cosθi − n1 cosθt) / (n2 cosθi + n1 cosθt)
//   自然光(非偏振)能量反射率: R(θi) = (rs² + rp²) / 2
// 边界:
//   θi ≥ 临界角(全反射)→ R = 1(空气→玻璃 n2>n1 不会发生,保留兜底)
//   θi → 90°(掠射)→ R → 1
//   θi = 0°(法向)→ R0 = ((n2−n1)/(n2+n1))²
//
// 镀膜玻璃:玻璃库录入的 reflectance 是法向入射实测/标称反射率 R0_coat,
// 它已经包含镀膜贡献。角度依赖用精确菲涅尔的"形状"缩放:
//   R_coat(θi) = R0_coat + (1 − R0_coat) · F_shape(θi)
// 其中 F_shape = clamp((R_F(θi) − R_F(0)) / (1 − R_F(0)), 0, 1),
// R_F 即上面的精确非偏振菲涅尔反射率。该式保证:
//   θi=0 → R0_coat;θi→90° → 1;单调递增,与物理趋势一致。

import { clamp, deg2rad } from './math';

/**
 * 精确非偏振菲涅尔能量反射率(空气→介质)。
 * @param cosTheta 入射角余弦 cosθi,范围 [0,1]
 * @param ior 介质折射率 n2(空气 n1=1)
 */
export function fresnelDielectric(cosTheta: number, ior: number): number {
  const n1 = 1.0;
  const n2 = ior;
  const c = clamp(cosTheta, 0, 1);
  const sin2i = 1 - c * c;
  const sin2t = (n1 * n1 * sin2i) / (n2 * n2);
  if (sin2t >= 1) return 1; // 全反射兜底
  const cosT = Math.sqrt(1 - sin2t);
  const rs = (n1 * c - n2 * cosT) / (n1 * c + n2 * cosT);
  const rp = (n2 * c - n1 * cosT) / (n2 * c + n1 * cosT);
  return 0.5 * (rs * rs + rp * rp);
}

/** 法向入射反射率 R0(无镀膜介质) */
export function normalReflectance(ior: number): number {
  const r = (ior - 1) / (ior + 1);
  return r * r;
}

/**
 * 镀膜玻璃随入射角的反射率。
 * @param cosTheta 入射角余弦
 * @param ior 玻璃折射率
 * @param r0Coat 法向入射反射率(玻璃库录入值,含镀膜)
 */
export function coatedReflectance(cosTheta: number, ior: number, r0Coat: number): number {
  const r0 = clamp(r0Coat, 0, 1);
  const f0 = fresnelDielectric(1, ior); // 等于 normalReflectance(ior)
  const fTheta = fresnelDielectric(cosTheta, ior);
  const shape = clamp((fTheta - f0) / (1 - f0), 0, 1);
  return r0 + (1 - r0) * shape;
}

/** 入射角(度)→ 镀膜反射率,便捷重载 */
export function coatedReflectanceDeg(incidenceDeg: number, ior: number, r0Coat: number): number {
  return coatedReflectance(Math.cos(deg2rad(incidenceDeg)), ior, r0Coat);
}

/**
 * Schlick 近似(仅用于对照展示,不参与评估计算):
 * R(θ) = R0 + (1−R0)(1−cosθ)^5
 */
export function schlick(cosTheta: number, r0: number): number {
  const c = clamp(cosTheta, 0, 1);
  return r0 + (1 - r0) * Math.pow(1 - c, 5);
}
