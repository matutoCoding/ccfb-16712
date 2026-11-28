// 基础向量/数值工具(CPU 参考实现;WGSL 中保持同名同公式)
import type { Vec3 } from './types';

export const clamp = (x: number, a: number, b: number): number =>
  x < a ? a : x > b ? b : x;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const deg2rad = (d: number): number => (d * Math.PI) / 180;
export const rad2deg = (r: number): number => (r * 180) / Math.PI;

/** smoothstep 边缘插值 */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export const v3 = (x = 0, y = 0, z = 0): Vec3 => [x, y, z];

export function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}
export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
export function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
export function length(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}
export function normalize(a: Vec3): Vec3 {
  const l = length(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}

/** 反射向量:i 入射方向(指向表面),n 表面法线,返回反射后方向 */
export function reflect(i: Vec3, n: Vec3): Vec3 {
  const d = dot(i, n);
  return [i[0] - 2 * d * n[0], i[1] - 2 * d * n[1], i[2] - 2 * d * n[2]];
}

/** 方位角(度,0=北/-z,顺时针)→ 水平单位方向 */
export function azimuthToDir(azimuthDeg: number): Vec3 {
  const a = deg2rad(azimuthDeg);
  // 北 = -z,东 = +x
  return [Math.sin(a), 0, -Math.cos(a)];
}

/** 面板局部正交基:localX(水平向)、localY(竖直向) */
export function panelBasis(normal: Vec3): { localX: Vec3; localY: Vec3 } {
  const n = normalize(normal);
  const up: Vec3 = Math.abs(n[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  const localX = normalize(cross(up, n));
  const localY = normalize(cross(n, localX));
  return { localX, localY };
}

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}
