// WGSL 共享代码: 结构体布局 / 向量数学 / 射线求交 / 菲涅尔 / 风险评分
// 与 src/core 下 TS 参考实现严格对应

export const WGSL_COMMON = /* wgsl */ `
struct PanelGeom {
  p0: vec4f,    // xyz + floor
  p1: vec4f,    // xyz + cornerFlag
  p2: vec4f,    // xyz + corridorFlag
  p3: vec4f,    // xyz + materialIndex
  normal: vec4f,
};

struct MaterialGpu {
  r0: f32,
  transmittance: f32,
  ior: f32,
  tint: f32,
  color: vec4f,
  pattern: f32,      // 0 none / 1 dots / 2 stripes
  spacing: f32,
  coverage: f32,
  birdSafe: f32,
  _pad: vec4f,
};

struct TreeGpu { center: vec4f, radius: f32, height: f32, trunk: f32, _pad: f32 };
struct WaterGpu { center: vec4f, half: vec4f };
struct BoxGpu { minP: vec4f, maxP: vec4f };

// 全部 vec4, 无 mat4, 偏移严格 = index*16 字节, 与 TS 端 UNIFORM_FLOATS 对应
struct Uniforms {
  birdPos: vec4f,       // x=飞行高度 y=dirX z=dirZ w=panelCount
  birdDir: vec4f,       // x=dirX y=0 z=dirZ w=观察距离
  weights: vec4f,       // reflection, greening, floor, seeThrough
  heatMode: vec4f,      // x: 0 risk / 1 reflection; yzw 保留
  counts: vec4f,        // x=waterCount y=boxCount z=treeCount w=maxSeeThrough
};

struct PanelResult {
  incidence: f32,
  fresnelR: f32,
  effectiveR: f32,
  effectiveT: f32,
  content: f32,         // 0 sky 1 tree 2 water 3 building 4 none
  contentDist: f32,
  greenDist: f32,
  seeThrough: f32,
  risk: f32,
  rReflection: f32,
  rGreening: f32,
  rFloor: f32,
  rSeeThrough: f32,
  visible: f32,
  _pad0: f32,
  _pad1: f32,
};

fn sub3(a: vec3f, b: vec3f) -> vec3f { return a - b; }
fn dot3(a: vec3f, b: vec3f) -> f32 { return dot(a, b); }
fn cross3(a: vec3f, b: vec3f) -> vec3f { return cross(a, b); }
fn len3(a: vec3f) -> f32 { return length(a); }
fn nrm(a: vec3f) -> vec3f { let l = length(a); return select(a / max(l, 1e-9), vec3f(0.0,1.0,0.0), l < 1e-9); }
fn clampf(x: f32, lo: f32, hi: f32) -> f32 { return min(hi, max(lo, x)); }

struct Ray { o: vec3f, d: vec3f };

// Möller–Trumbore, 与 math.ts rayTriangle 对应
fn ray_triangle(r: Ray, a: vec3f, b: vec3f, c: vec3f, max_t: f32) -> f32 {
  let eps = 1e-7;
  let e1 = b - a;
  let e2 = c - a;
  let h = cross3(r.d, e2);
  let det = dot3(e1, h);
  if (abs(det) < eps) { return -1.0; }
  let f = 1.0 / det;
  let s = r.o - a;
  let u = f * dot3(s, h);
  if (u < -eps || u > 1.0 + eps) { return -1.0; }
  let q = cross3(s, e1);
  let v = f * dot3(r.d, q);
  if (v < -eps || u + v > 1.0 + eps) { return -1.0; }
  let t = f * dot3(e2, q);
  if (t > eps && t < max_t) { return t; }
  return -1.0;
}

fn ray_quad(r: Ray, p: PanelGeom, max_t: f32) -> f32 {
  let a = p.p0.xyz; let b = p.p1.xyz; let c = p.p2.xyz; let d = p.p3.xyz;
  let t1 = ray_triangle(r, a, b, c, max_t);
  let t2 = ray_triangle(r, a, c, d, max_t);
  if (t1 < 0.0) { return t2; }
  if (t2 < 0.0) { return t1; }
  return min(t1, t2);
}

fn ray_sphere(r: Ray, center: vec3f, radius: f32) -> f32 {
  let oc = r.o - center;
  let b = dot3(oc, r.d);
  let cc = dot3(oc, oc) - radius * radius;
  let disc = b * b - cc;
  if (disc < 0.0) { return -1.0; }
  let sq = sqrt(disc);
  let t = -b - sq;
  if (t > 1e-4) { return t; }
  let t2 = -b + sq;
  if (t2 > 1e-4) { return t2; }
  return -1.0;
}

fn ray_aabb(r: Ray, mn: vec3f, mx: vec3f) -> f32 {
  var tmin = -1e9;
  var tmax = 1e9;
  for (var i = 0; i < 3; i++) {
    if (abs(r.d[i]) < 1e-10) {
      if (r.o[i] < mn[i] || r.o[i] > mx[i]) { return -1.0; }
    } else {
      let inv = 1.0 / r.d[i];
      var t1 = (mn[i] - r.o[i]) * inv;
      var t2 = (mx[i] - r.o[i]) * inv;
      if (t1 > t2) { let tmp = t1; t1 = t2; t2 = tmp; }
      tmin = max(tmin, t1);
      tmax = min(tmax, t2);
      if (tmin > tmax) { return -1.0; }
    }
  }
  if (tmin > 1e-4) { return tmin; }
  return -1.0;
}

fn panel_center(p: PanelGeom) -> vec3f {
  return (p.p0.xyz + p.p1.xyz + p.p2.xyz + p.p3.xyz) * 0.25;
}

${''}
`;

// 菲涅尔与风险评分片段(从 TS 模块同步生成, 见 fresnel.ts / risk.ts)
export const WGSL_PHYSICS = /* wgsl */ `
fn fresnel_reflectance(eta: f32, cos_theta: f32) -> f32 {
  let cosi = clampf(cos_theta, 0.0, 1.0);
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

fn effective_reflectance(r0_mat: f32, eta: f32, cos_theta: f32) -> f32 {
  let f0 = fresnel_at_normal(eta);
  let f = fresnel_reflectance(eta, cos_theta);
  let g = (f - f0) / max(1.0 - f0, 1e-6);
  return clampf(r0_mat + (1.0 - r0_mat) * g, 0.0, 1.0);
}

fn greening_risk(distance: f32) -> f32 {
  return clampf(1.0 - (distance - 2.0) / 48.0, 0.0, 1.0);
}

fn floor_risk(fl: f32) -> f32 {
  if (fl <= 2.0) { return clampf(0.25 + fl * 0.1, 0.0, 0.45); }
  if (fl <= 12.0) { return clampf(0.45 + (fl - 2.0) * 0.05, 0.0, 1.0); }
  return clampf(1.0 - (fl - 12.0) * 0.04, 0.2, 1.0);
}

fn see_through_risk(see: bool, corner: bool, corridor: bool) -> f32 {
  if (see) { return 1.0; }
  if (corridor) { return 0.9; }
  if (corner) { return 0.6; }
  return 0.0;
}

fn heat_color(t_in: f32) -> vec3f {
  let t = clampf(t_in, 0.0, 1.0);
  let c0 = vec3f(0.20, 0.75, 0.35);
  let c1 = vec3f(0.95, 0.80, 0.20);
  let c2 = vec3f(0.95, 0.50, 0.15);
  let c3 = vec3f(0.90, 0.15, 0.15);
  if (t <= 0.35) { return mix(c0, c1, t / 0.35); }
  if (t <= 0.65) { return mix(c1, c2, (t - 0.35) / 0.30); }
  return mix(c2, c3, (t - 0.65) / 0.35);
}
`;
