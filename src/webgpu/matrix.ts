// 列主序 4x4 矩阵(与 WGSL mat4x4 内存布局一致)
export type Mat4 = Float32Array;

export function m4Identity(): Mat4 {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

export function m4Multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r] * b[c * 4] +
        a[4 + r] * b[c * 4 + 1] +
        a[8 + r] * b[c * 4 + 2] +
        a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

export function m4Perspective(fovyRad: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovyRad / 2);
  const nf = 1 / (near - far);
  const out = new Float32Array(16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = far * nf;
  out[11] = -1;
  out[14] = far * near * nf;
  return out;
}

export function m4LookAt(eye: number[], target: number[], up: number[]): Mat4 {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  const out = m4Identity();
  out[0] = xx; out[1] = yx; out[2] = zx;
  out[4] = xy; out[5] = yy; out[6] = zy;
  out[8] = xz; out[9] = yz; out[10] = zz;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  return out;
}

export function m4Translation(x: number, y: number, z: number): Mat4 {
  const m = m4Identity();
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}

export function m4RotationY(rad: number): Mat4 {
  const c = Math.cos(rad), s = Math.sin(rad);
  const m = m4Identity();
  m[0] = c; m[2] = s; m[8] = -s; m[10] = c;
  return m;
}

export function m4Scale(x: number, y: number, z: number): Mat4 {
  const m = m4Identity();
  m[0] = x; m[5] = y; m[10] = z;
  return m;
}

/** 面板 quad 的模型矩阵:把单位 quad(xy 平面,法线 +z)摆到世界位姿 */
export function m4Panel(
  center: number[],
  normal: number[],
  width: number,
  height: number,
): Mat4 {
  const n = norm3(normal);
  const up = Math.abs(n[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  const lx = norm3(cross3(up, n));
  const ly = norm3(cross3(n, lx));
  // 列:lx*w, ly*h, n, center
  const m = new Float32Array(16);
  m[0] = lx[0] * width; m[1] = lx[1] * width; m[2] = lx[2] * width; m[3] = 0;
  m[4] = ly[0] * height; m[5] = ly[1] * height; m[6] = ly[2] * height; m[7] = 0;
  m[8] = n[0]; m[9] = n[1]; m[10] = n[2]; m[11] = 0;
  m[12] = center[0]; m[13] = center[1]; m[14] = center[2]; m[15] = 1;
  return m;
}

function norm3(a: number[]): number[] {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
function cross3(a: number[], b: number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
