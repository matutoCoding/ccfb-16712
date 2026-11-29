// 菲涅尔反射: CPU 参考实现 + WGSL 同源代码片段
// 硬要求: 掠射角反射率→1, GPU 与公式误差 < 1%
import { clamp } from './math';

/** 由法向反射率 R0 反推等效折射率: R0 = ((n-1)/(n+1))^2 */
export function iorFromR0(r0: number): number {
  const s = Math.sqrt(clamp(r0, 0.0001, 0.99));
  return (1 + s) / (1 - s);
}

/**
 * 精确菲涅尔反射率(介质界面, 非偏振平均)。
 * @param eta 入射侧/折射侧折射率比 n1/n2(空气→玻璃即 1/n_glass 的倒数形式: 这里传玻璃等效折射率)
 * @param cosTheta 入射角余弦, 1 = 法向, 0 = 掠射
 * @returns 反射率 0..1, 掠射时趋于 1
 */
export function fresnelReflectance(eta: number, cosTheta: number): number {
  const cosi = clamp(cosTheta, 0, 1);
  const sin2i = 1 - cosi * cosi;
  const sin2t = sin2i / (eta * eta);
  const cost = Math.sqrt(Math.max(0, 1 - sin2t));
  const rs = (eta * cosi - cost) / (eta * cosi + cost);
  const rp = (cosi - eta * cost) / (cosi + eta * cost);
  return 0.5 * (rs * rs + rp * rp);
}

/** 法向入射时的菲涅尔值 F0 */
export function fresnelAtNormal(eta: number): number {
  const r = (eta - 1) / (eta + 1);
  return r * r;
}

/**
 * 结合厂家法向反射率 R0 的有效反射率。
 * 在纯介质菲涅尔曲线 F(η,θ) 上做 R0 → 1 的插值:
 *   g(θ) = (F(η,θ) − F0) / (1 − F0),  法向 g=0, 掠射 g=1
 * 保证: cosθ=1 时严格返回材料 R0; cosθ→0(掠射)时趋于 1。
 */
export function effectiveReflectance(r0Material: number, eta: number, cosTheta: number): number {
  const f0 = fresnelAtNormal(eta);
  const f = fresnelReflectance(eta, cosTheta);
  const g = (f - f0) / (1 - f0);
  return clamp(r0Material + (1 - r0Material) * g, 0, 1);
}

/**
 * WGSL 同源实现 —— compute 与 render 着色器都 import 此字符串,
 * 与上面的 TS 函数逐行对应, 修改公式必须两边同时改。
 */
export const WGSL_FRESNEL = /* wgsl */ `
// 精确菲涅尔(非偏振平均), 与 src/core/fresnel.ts 对应
fn fresnel_reflectance(eta: f32, cos_theta: f32) -> f32 {
  let cosi = clamp(cos_theta, 0.0, 1.0);
  let sin2i = 1.0 - cosi * cosi;
  let sin2t = sin2i / (eta * eta);
  let cost = sqrt(max(0.0, 1.0 - sin2t));
  let rs = (eta * cosi - cost) / (eta * cosi + cost);
  let rp = (cosi - eta * cost) / (cosi + eta * cost);
  return 0.5 * (rs * rs + rp * rp);
}

fn fresnel_at_normal(eta: f32) -> f32 {
  let r = (eta - 1.0) / (eta + 1.0);
  return r * r;
}

// 材料有效反射率: 法向=R0材料, 掠射→1
fn effective_reflectance(r0_mat: f32, eta: f32, cos_theta: f32) -> f32 {
  let f0 = fresnel_at_normal(eta);
  let f = fresnel_reflectance(eta, cos_theta);
  let g = (f - f0) / max(1.0 - f0, 1e-6);
  return clamp(r0_mat + (1.0 - r0_mat) * g, 0.0, 1.0);
}
`;
