// 渲染着色器: 实体 cuboid 实例 / 玻璃面板实例 / 水面

import { WGSL_COMMON, WGSL_PHYSICS } from './common.wgsl';

export const OPAQUE_WGSL = /* wgsl */ `
struct Camera { viewProj: mat4x4f, camPos: vec4f, sunDir: vec4f, _pad: vec4f };

@group(0) @binding(0) var<uniform> cam: Camera;

struct CuboidInstance {
  center: vec4f,   // xyz + 类型(0体块 1树干 2树冠 3地面)
  half: vec4f,     // xyz + 颜色打包
  color: vec4f,
};
@group(0) @binding(1) var<storage, read> cuboids: array<CuboidInstance>;

struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) normal: vec3f,
  @location(1) color: vec3f,
  @location(2) worldY: f32,
};

// 单位立方体 36 顶点(6 面 × 2 三角形 × 3 顶点), 由 instance 缩放
struct CubeV { pos: vec3f, n: vec3f };
fn cube_vertex(vi: u32) -> CubeV {
  let p = array<vec3f, 8>(
    vec3f(-1,-1, 1), vec3f( 1,-1, 1), vec3f( 1, 1, 1), vec3f(-1, 1, 1),
    vec3f(-1,-1,-1), vec3f( 1,-1,-1), vec3f( 1, 1,-1), vec3f(-1, 1,-1));
  // 每面: 4 个角点索引 + 法线; 三角形 (a,b,c)(a,c,d)
  let face_corners = array<vec4i, 6>(
    vec4i(0,1,2,3), vec4i(4,7,6,5), vec4i(1,5,6,2),
    vec4i(4,0,3,7), vec4i(3,2,6,7), vec4i(4,5,1,0));
  let face_normal = array<vec3f, 6>(
    vec3f(0,0,1), vec3f(0,0,-1), vec3f(1,0,0),
    vec3f(-1,0,0), vec3f(0,1,0), vec3f(0,-1,0));
  let face = vi / 6u;
  let within = vi % 6u;
  let tri_order = array<u32, 6>(0u, 1u, 2u, 0u, 2u, 3u);
  let corner_idx = face_corners[face][tri_order[within]];
  return CubeV(p[corner_idx], face_normal[face]);
}

@vertex
fn vs_main(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VSOut {
  let inst = cuboids[ii];
  let cv = cube_vertex(vi);
  let world = inst.center.xyz + cv.pos * inst.half.xyz;
  var out: VSOut;
  out.pos = cam.viewProj * vec4f(world, 1.0);
  out.normal = cv.n;
  out.color = inst.color.rgb;
  out.worldY = world.y;
  return out;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4f {
  let sun = normalize(cam.sunDir.xyz);
  let lambert = clamp(dot(normalize(in.normal), sun) * 0.5 + 0.5, 0.25, 1.0);
  return vec4f(in.color * lambert, 1.0);
}
`;

export const PANEL_WGSL = /* wgsl */ `
${WGSL_COMMON}
${WGSL_PHYSICS}

struct Camera { viewProj: mat4x4f, camPos: vec4f, sunDir: vec4f, mode: vec4f };

@group(0) @binding(0) var<uniform> cam: Camera;
@group(0) @binding(1) var<storage, read> panels: array<PanelGeom>;
@group(0) @binding(2) var<storage, read> materials: array<MaterialGpu>;
@group(0) @binding(3) var<storage, read> results: array<PanelResult>;

struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) @interpolate(flat) panelIdx: u32,
  @location(3) uv: vec2f,
};

@vertex
fn vs_main(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VSOut {
  let p = panels[ii];
  var corners = array<vec3f, 4>(p.p0.xyz, p.p1.xyz, p.p2.xyz, p.p3.xyz);
  var uvs = array<vec2f, 4>(
    vec2f(0,0), vec2f(1,0), vec2f(1,1), vec2f(0,1));
  // 两个三角形: 0,1,2 / 0,2,3
  let order = array<u32, 6>(0u, 1u, 2u, 0u, 2u, 3u);
  let ci = order[vi];
  var out: VSOut;
  out.world = corners[ci];
  out.pos = cam.viewProj * vec4f(out.world, 1.0);
  out.normal = nrm(p.normal.xyz);
  out.panelIdx = ii;
  out.uv = uvs[ci];
  return out;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4f {
  let p = panels[in.panelIdx];
  let r = results[in.panelIdx];
  let mat = materials[u32(p.p3.w)];
  let mode = u32(cam.mode.x); // 0 risk 1 reflection 2 glass 3 bird
  let view_dir = nrm(cam.camPos.xyz - in.world);
  let cos_i = clampf(abs(dot(normalize(in.normal), view_dir)), 0.0, 1.0);
  let fres = effective_reflectance(mat.r0, mat.ior, cos_i);

  // 防鸟图案(点阵/条纹), 世界尺度 spacing 以米计(材料里 mm /1000)
  let spacing_m = max(mat.spacing / 1000.0, 0.001);
  let basis_u = nrm(p.p1.xyz - p.p0.xyz);
  let basis_v = nrm(p.p2.xyz - p.p1.xyz);
  let lp = in.world - p.p0.xyz;
  let cu = dot(lp, basis_u) / spacing_m;
  let cv = dot(lp, basis_v) / spacing_m;
  var pattern_mask = 0.0;
  if (mat.pattern > 0.5 && mat.pattern < 1.5) {
    // 点阵: 网格单元内圆点
    let gu = fract(cu) - 0.5;
    let gv = fract(cv) - 0.5;
    let rad = sqrt(mat.coverage / 3.14159265);
    pattern_mask = select(0.0, 1.0, length(vec2f(gu, gv)) < rad);
  } else if (mat.pattern > 1.5) {
    // 竖条纹
    pattern_mask = select(0.0, 1.0, fract(cu) < mat.coverage);
  }

  if (mode == 0u) {
    // 风险热力图
    let col = heat_color(r.risk / 100.0);
    let base = mix(col, mat.color.rgb * 0.25, 0.25);
    let final_col = mix(base, vec3f(0.05, 0.06, 0.07), pattern_mask * 0.85);
    return vec4f(final_col, 0.92);
  }
  if (mode == 1u) {
    // 反射强度 + 反射内容着色
    var content_col = vec3f(0.55, 0.7, 0.95); // 天空蓝
    if (r.content > 0.5 && r.content < 1.5) { content_col = vec3f(0.25, 0.55, 0.25); } // 树绿
    else if (r.content > 1.5 && r.content < 2.5) { content_col = vec3f(0.2, 0.45, 0.6); } // 水
    else if (r.content > 2.5 && r.content < 3.5) { content_col = vec3f(0.5, 0.5, 0.55); } // 建筑
    else if (r.content > 3.5) { content_col = vec3f(0.3, 0.3, 0.32); } // 不可见
    let col = content_col * (0.25 + 0.9 * fres);
    let final_col = mix(col, vec3f(0.05, 0.06, 0.07), pattern_mask * 0.85);
    return vec4f(final_col, 0.9);
  }
  if (mode == 2u) {
    // 真实玻璃: 镀膜色 + 菲涅尔反射天空
    let sky = vec3f(0.55, 0.72, 0.98);
    let base = mix(mat.color.rgb * (1.0 - mat.tint), mat.color.rgb, mat.tint);
    var col = mix(base * (1.0 - fres), sky, fres);
    col = mix(col, vec3f(0.05, 0.06, 0.07), pattern_mask * 0.9);
    // 转角/连廊描边提示
    if (p.p2.w > 0.5) { col += vec3f(0.9, 0.5, 0.05) * 0.15; }
    if (p.p1.w > 0.5) { col += vec3f(0.9, 0.2, 0.8) * 0.2; }
    return vec4f(col, 0.78);
  }
  // mode 3: 鸟视角内容分类纯色
  var cc = vec3f(0.55, 0.7, 0.95);
  if (r.content > 0.5 && r.content < 1.5) { cc = vec3f(0.2, 0.6, 0.2); }
  else if (r.content > 1.5 && r.content < 2.5) { cc = vec3f(0.2, 0.5, 0.7); }
  else if (r.content > 2.5 && r.content < 3.5) { cc = vec3f(0.55, 0.55, 0.6); }
  else if (r.content > 3.5) { cc = vec3f(0.25, 0.25, 0.28); }
  return vec4f(cc, 0.95);
}
`;

export const WATER_WGSL = /* wgsl */ `
struct Camera { viewProj: mat4x4f, camPos: vec4f, sunDir: vec4f, _pad: vec4f };
@group(0) @binding(0) var<uniform> cam: Camera;

struct WaterInstance { center: vec4f, half: vec4f, color: vec4f };
@group(0) @binding(1) var<storage, read> waters: array<WaterInstance>;

struct VSOut { @builtin(position) pos: vec4f, @location(0) world: vec3f };

@vertex
fn vs_main(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VSOut {
  let w = waters[ii];
  let order = array<u32, 6>(0u, 1u, 2u, 0u, 2u, 3u);
  var corners = array<vec2f, 4>(
    vec2f(-1,-1), vec2f(1,-1), vec2f(1,1), vec2f(-1,1));
  let c = corners[order[vi]];
  let world = vec3f(w.center.x + c.x * w.half.x, w.center.y, w.center.z + c.y * w.half.z);
  var out: VSOut;
  out.world = world;
  out.pos = cam.viewProj * vec4f(world, 1.0);
  return out;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4f {
  let ripple = sin(in.world.x * 0.6) * sin(in.world.z * 0.5) * 0.04;
  return vec4f(vec3f(0.12, 0.38, 0.55) + ripple, 0.85);
}
`;
