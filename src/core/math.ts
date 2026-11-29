import type { Vec3 } from '../types';

export const v3 = {
  add: (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ],
  len: (a: Vec3): number => Math.hypot(a[0], a[1], a[2]),
  normalize(a: Vec3): Vec3 {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  dist: (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
};

export function quadCenter(p: [Vec3, Vec3, Vec3, Vec3]): Vec3 {
  return [
    (p[0][0] + p[1][0] + p[2][0] + p[3][0]) / 4,
    (p[0][1] + p[1][1] + p[2][1] + p[3][1]) / 4,
    (p[0][2] + p[1][2] + p[2][2] + p[3][2]) / 4,
  ];
}

export function quadNormal(p: [Vec3, Vec3, Vec3, Vec3]): Vec3 {
  return v3.normalize(v3.cross(v3.sub(p[1], p[0]), v3.sub(p[2], p[0])));
}

export function quadArea(p: [Vec3, Vec3, Vec3, Vec3]): number {
  // 两个三角形面积之和
  const tri = (a: Vec3, b: Vec3, c: Vec3) =>
    0.5 * v3.len(v3.cross(v3.sub(b, a), v3.sub(c, a)));
  return tri(p[0], p[1], p[2]) + tri(p[0], p[2], p[3]);
}

export interface Ray {
  origin: Vec3;
  dir: Vec3; // 单位向量
}

/** Möller–Trumbore 射线-三角形求交, 返回 t(最近正根)或 null */
export function rayTriangle(r: Ray, a: Vec3, b: Vec3, c: Vec3, maxT = Infinity): number | null {
  const eps = 1e-8;
  const e1 = v3.sub(b, a);
  const e2 = v3.sub(c, a);
  const h = v3.cross(r.dir, e2);
  const det = v3.dot(e1, h);
  if (Math.abs(det) < eps) return null;
  const f = 1 / det;
  const s = v3.sub(r.origin, a);
  const u = f * v3.dot(s, h);
  if (u < -eps || u > 1 + eps) return null;
  const q = v3.cross(s, e1);
  const v = f * v3.dot(r.dir, q);
  if (v < -eps || u + v > 1 + eps) return null;
  const t = f * v3.dot(e2, q);
  return t > eps && t < maxT ? t : null;
}

/** 射线-四边形(两个三角形) */
export function rayQuad(r: Ray, p: [Vec3, Vec3, Vec3, Vec3], maxT = Infinity): number | null {
  const t1 = rayTriangle(r, p[0], p[1], p[2], maxT);
  const t2 = rayTriangle(r, p[0], p[2], p[3], maxT);
  if (t1 === null) return t2;
  if (t2 === null) return t1;
  return Math.min(t1, t2);
}

/** 射线-球 */
export function raySphere(r: Ray, center: Vec3, radius: number, maxT = Infinity): number | null {
  const oc = v3.sub(r.origin, center);
  const b = v3.dot(oc, r.dir);
  const c = v3.dot(oc, oc) - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t = -b - sq;
  if (t > 1e-4 && t < maxT) return t;
  const t2 = -b + sq;
  return t2 > 1e-4 && t2 < maxT ? t2 : null;
}

/** 射线-AABB(slab 法) */
export function rayAABB(r: Ray, min: Vec3, max: Vec3, maxT = Infinity): number | null {
  let tmin = -Infinity;
  let tmax = maxT;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(r.dir[i]) < 1e-10) {
      if (r.origin[i] < min[i] || r.origin[i] > max[i]) return null;
    } else {
      const inv = 1 / r.dir[i];
      let t1 = (min[i] - r.origin[i]) * inv;
      let t2 = (max[i] - r.origin[i]) * inv;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin > 1e-4 ? tmin : null;
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

export function deg2rad(d: number): number {
  return (d * Math.PI) / 180;
}

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** 朝向标签: 由外法线判断 */
export function orientationOf(n: Vec3): string {
  const [x, , z] = n;
  const ang = (Math.atan2(z, x) * 180) / Math.PI; // 0=+X(东), 90=+Z(南)
  const a = ((ang % 360) + 360) % 360;
  if (a >= 315 || a < 45) return '东';
  if (a < 135) return '南';
  if (a < 225) return '西';
  return '北';
}
