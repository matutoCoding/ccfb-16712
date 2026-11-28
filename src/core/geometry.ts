// 几何求交与环境反射追踪(CPU 参考;WGSL compute 中同公式)
import type { EnvElement, GlassPanel, ProjectSettings, Vec3 } from './types';
import { add, clamp, cross, deg2rad, dot, normalize, scale, sub } from './math';

export interface RayHit {
  t: number;
  target: 'tree' | 'water' | 'ground';
}

/** 射线-球体求交,返回最近正根距离(无交返回 null) */
export function raySphere(
  origin: Vec3,
  dir: Vec3,
  center: Vec3,
  radius: number,
  maxDist: number,
): number | null {
  const oc = sub(origin, center);
  const b = dot(oc, dir);
  const c = dot(oc, oc) - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  const t1 = -b - s;
  const t2 = -b + s;
  if (t1 > 1e-4 && t1 <= maxDist) return t1;
  if (t2 > 1e-4 && t2 <= maxDist) return t2;
  return null;
}

/** 射线-绕 Y 轴旋转的盒体求交(半边长 he,旋转角 rotY 弧度) */
export function rayBoxY(
  origin: Vec3,
  dir: Vec3,
  center: Vec3,
  he: Vec3,
  rotY: number,
  maxDist: number,
): number | null {
  // 变换到盒体局部空间(逆旋转)
  const cs = Math.cos(-rotY);
  const sn = Math.sin(-rotY);
  const ro = sub(origin, center);
  const lo: Vec3 = [cs * ro[0] - sn * ro[2], ro[1], sn * ro[0] + cs * ro[2]];
  const ld: Vec3 = [cs * dir[0] - sn * dir[2], dir[1], sn * dir[0] + cs * dir[2]];
  let tmin = 0;
  let tmax = maxDist;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(ld[i]) < 1e-9) {
      if (lo[i] < -he[i] || lo[i] > he[i]) return null;
    } else {
      let t1 = (-he[i] - lo[i]) / ld[i];
      let t2 = (he[i] - lo[i]) / ld[i];
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin > 1e-4 ? tmin : tmax > 1e-4 ? tmax : null;
}

/** 元素的简化碰撞体:树/灌木=球体(冠心),水体=薄盒 */
function elementSphere(e: EnvElement): { center: Vec3; radius: number } {
  // 冠心位于树高约 65% 处
  const cy = e.kind === 'shrub' ? e.height * 0.5 : e.height * 0.65;
  return { center: [e.position[0], e.position[1] + cy, e.position[2]], radius: e.radius };
}

/**
 * 追踪一条反射光线,返回最先命中的环境。
 * 无命中且方向向上 → sky;向下落到地面 → ground。
 */
export function traceEnvironment(
  origin: Vec3,
  dir: Vec3,
  env: EnvElement[],
  maxDist: number,
): RayHit | null {
  let best: RayHit | null = null;
  for (const e of env) {
    let t: number | null = null;
    if (e.kind === 'tree' || e.kind === 'shrub') {
      const s = elementSphere(e);
      t = raySphere(origin, dir, s.center, s.radius, maxDist);
      if (t !== null && (!best || t < best.t)) best = { t, target: 'tree' };
    } else if (e.kind === 'water') {
      const he: Vec3 = e.halfExtents ?? [e.radius, 0.15, e.radius];
      t = rayBoxY(origin, dir, e.position, he, deg2rad(e.rotationY ?? 0), maxDist);
      if (t !== null && (!best || t < best.t)) best = { t, target: 'water' };
    }
  }
  // 地面 y=0
  if (dir[1] < -1e-6) {
    const tg = -origin[1] / dir[1];
    if (tg > 1e-4 && tg <= maxDist && (!best || tg < best.t)) {
      best = { t: tg, target: 'ground' };
    }
  }
  return best;
}

/** 面板中心点到最近绿化(树/灌木)边缘的水平距离(米) */
export function nearestGreenDistance(panel: GlassPanel, env: EnvElement[]): number {
  let best = Infinity;
  for (const e of env) {
    if (e.kind !== 'tree' && e.kind !== 'shrub') continue;
    const dx = panel.center[0] - e.position[0];
    const dz = panel.center[2] - e.position[2];
    const d = Math.hypot(dx, dz) - e.radius;
    if (d < best) best = d;
  }
  return Number.isFinite(best) ? Math.max(0, best) : 9999;
}

/**
 * 标记转角玻璃与可看穿连廊(原地写回 seeThrough 字段)。
 * - 转角:同楼层、中心空间距离 ≤ 3m、法线近似正交或反向(夹角 ≥ 阈值,即不同立面相邻)
 * - 连廊:两块法线近似反向(夹角 ≥ 150°)且中心距 ≤ seeThroughDistance,
 *   且两块面板在彼此法线方向上正对(投影重叠),排除平行但错位的远立面。
 */
export function markSpecialPanels(panels: GlassPanel[], settings: ProjectSettings): void {
  const cornerCos = Math.cos(deg2rad(settings.cornerAngleDeg));
  const opposeCos = Math.cos(deg2rad(150));
  for (const p of panels) {
    p.seeThrough = false;
    p.seeThroughReason = undefined;
  }
  for (let i = 0; i < panels.length; i++) {
    const a = panels[i];
    for (let j = i + 1; j < panels.length; j++) {
      const b = panels[j];
      const dn = dot(a.normal, b.normal);
      const d = sub(b.center, a.center);
      const gap = Math.hypot(d[0], d[1], d[2]);

      // 转角:同楼层、分格中心邻近(≤4.5m,容纳一个分格宽度)、法线夹角超过阈值
      if (
        a.floor === b.floor &&
        gap <= 4.5 &&
        Math.abs(d[1]) < Math.max(a.height, b.height) &&
        dn <= cornerCos
      ) {
        a.seeThrough = true;
        b.seeThrough = true;
        a.seeThroughReason = a.seeThroughReason ?? '转角玻璃(多方向反射)';
        b.seeThroughReason = b.seeThroughReason ?? '转角玻璃(多方向反射)';
      }

      // 可看穿连廊:法线反向、净距小于建筑进深(seeThroughDistance)、横向正对
      if (dn <= opposeCos && gap > 0.5 && gap <= settings.seeThroughDistance) {
        const lateral = Math.hypot(
          d[0] - a.normal[0] * dot(d, a.normal),
          d[1] - a.normal[1] * dot(d, a.normal),
          d[2] - a.normal[2] * dot(d, a.normal),
        );
        if (lateral <= Math.max(a.width, b.width) * settings.seeThroughLateralFactor) {
          a.seeThrough = true;
          b.seeThrough = true;
          a.seeThroughReason = '可看穿连廊(通透飞行通道)';
          b.seeThroughReason = '可看穿连廊(通透飞行通道)';
        }
      }
    }
  }
}

/** 面板四角(世界坐标),供渲染与拾取使用 */
export function panelCorners(p: GlassPanel): [Vec3, Vec3, Vec3, Vec3] {
  const n = normalize(p.normal);
  const up: Vec3 = Math.abs(n[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  const lx = normalize(cross(up, n));
  const ly = normalize(cross(n, lx));
  const hx = scale(lx, p.width / 2);
  const hy = scale(ly, p.height / 2);
  return [
    add(add(p.center, hx), hy),
    add(sub(p.center, hx), hy),
    add(sub(p.center, hx), sub([0, 0, 0], hy)),
    add(add(p.center, hx), scale(hy, -1)),
  ];
}

/**
 * 鸟在指定方位、高度下相对面板的入射方向(指向面板)与余弦。
 * 偏航角 off = 飞行方位 − 立面方位:off=0 为正对立面的法向入射。
 * 入射角只量度水平朝向(鸟撞评估标准做法):cosθ = 水平接近方向 · 面板法线。
 * 入射向量另含竖直分量(飞行高度与面板中点之差),仅用于反射光线的俯仰追踪。
 */
export function birdIncidence(
  panel: GlassPanel,
  flightAzimuth: number,
  flightHeight: number,
): { cosTheta: number; incoming: Vec3; facing: boolean } {
  const off = deg2rad(flightAzimuth - panel.facadeAzimuth);
  const nH = normalize([panel.normal[0], 0, panel.normal[2]]);
  const tH: Vec3 = [nH[2], 0, -nH[0]]; // 法线绕 Y 转 90° 的水平切线
  const co = Math.cos(off), so = Math.sin(off);
  const approach: Vec3 = normalize([nH[0] * co + tH[0] * so, 0, nH[2] * co + tH[2] * so]);
  // 鸟位于立面外侧 20m,高度取飞行高度
  const birdPos: Vec3 = [
    panel.center[0] - approach[0] * 20,
    flightHeight,
    panel.center[2] - approach[2] * 20,
  ];
  const incoming = normalize(sub(panel.center, birdPos)); // 含竖直分量,用于反射追踪
  const facing = co > 0.02; // |off| < 约 89° 才算朝向该立面
  // 入射角基于水平方向与面板法线,避免飞行高度差导致的伪掠射
  const cosTheta = clamp(co, 0, 1);
  return { cosTheta, incoming, facing };
}
