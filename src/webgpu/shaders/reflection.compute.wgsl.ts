// 反射分析 compute: 每块玻璃一个 invocation, 与 cpu/analyzer.ts 同构
import { WGSL_COMMON, WGSL_PHYSICS } from './common.wgsl';

export const REFLECTION_COMPUTE_WGSL = /* wgsl */ `
${WGSL_COMMON}
${WGSL_PHYSICS}

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var<storage, read> panels: array<PanelGeom>;
@group(0) @binding(2) var<storage, read> materials: array<MaterialGpu>;
@group(0) @binding(3) var<storage, read> trees: array<TreeGpu>;
@group(0) @binding(4) var<storage, read> waters: array<WaterGpu>;
@group(0) @binding(5) var<storage, read> boxes: array<BoxGpu>;
@group(0) @binding(6) var<storage, read_write> results: array<PanelResult>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  let panel_count = u32(u.birdPos.w);
  if (idx >= panel_count) { return; }

  let panel = panels[idx];
  let center = panel_center(panel);
  let normal = nrm(panel.normal.xyz);

  // uniform 编码:
  // birdPos = (飞行高度, dirX, dirZ, panelCount)
  // birdDir = (dirX, 0, dirZ, 观察距离)
  let bird_dir = nrm(vec3f(u.birdDir.x, 0.0, u.birdDir.z));
  let bird_pos = vec3f(
    center.x - bird_dir.x * u.birdDir.w,
    u.birdPos.x,
    center.z - bird_dir.z * u.birdDir.w);

  // 鸟 -> 玻璃入射方向; 外法线朝外, 朝向鸟的面板 cosI = -N·V > 0
  let view_dir = nrm(center - bird_pos);
  var cos_i = -dot3(normal, view_dir);
  let visible = cos_i > 0.01;
  if (!visible) { cos_i = 1.0; }
  let cos_clamped = clampf(cos_i, 0.0, 1.0);

  // 反射方向: R = V - 2 N (N·V); 起点沿外法线外移避免体块自相交
  let reflect_dir = nrm(view_dir - normal * (2.0 * dot3(view_dir, normal)));
  let reflect_ray = Ray(center + normal * 0.5, reflect_dir);

  // 环境求交: 树/水/体块, 取最近
  var content = select(4.0, 0.0, visible); // 可见默认天空(0), 不可见 none(4)
  var best_t = 1e9;
  let tree_count = u.counts.z;
  for (var i = 0u; i < u32(tree_count); i++) {
    let t = ray_sphere(reflect_ray, trees[i].center.xyz, trees[i].radius);
    if (t > 0.0 && t < best_t) { best_t = t; content = 1.0; }
  }
  let water_count = u.counts.x;
  for (var i = 0u; i < u32(water_count); i++) {
    let t = ray_aabb(reflect_ray, waters[i].center.xyz - waters[i].half.xyz,
                     waters[i].center.xyz + waters[i].half.xyz);
    if (t > 0.0 && t < best_t) { best_t = t; content = 2.0; }
  }
  let box_count = u.counts.y;
  for (var i = 0u; i < u32(box_count); i++) {
    let t = ray_aabb(reflect_ray, boxes[i].minP.xyz, boxes[i].maxP.xyz);
    if (t > 0.0 && t < best_t) { best_t = t; content = 3.0; }
  }
  let content_dist = select(-1.0, best_t, best_t < 1e8);

  // 绿化最近水平距离
  var green = 1e9;
  for (var i = 0u; i < u32(tree_count); i++) {
    let dh = distance(center.xz, trees[i].center.xz) - trees[i].radius;
    green = min(green, max(0.5, dh));
  }
  let green_dist = select(999.0, green, green < 1e8);

  // 可看穿: 透射方向(沿视线穿过去)命中其他玻璃
  let through_ray = Ray(center + view_dir * 0.15, view_dir);
  var see = panel.p1.w > 0.5; // corridor 标记
  if (!see) {
    for (var j = 0u; j < u32(panel_count); j++) {
      if (j == idx) { continue; }
      let t = ray_quad(through_ray, panels[j], u.counts.w);
      if (t > 0.0) { see = true; }
    }
  }

  let mat_idx = u32(panel.p3.w);
  let mat = materials[mat_idx];
  let eta = mat.ior;

  let incidence = acos(clampf(select(1.0, -dot3(normal, view_dir), visible), 0.0, 1.0));
  let f_pure = fresnel_reflectance(eta, cos_clamped); // 纯介质菲涅尔 F(η,θ), 与 CPU 一致
  let eff_r = effective_reflectance(mat.r0, eta, cos_clamped);
  let eff_t = clampf(mat.transmittance * (1.0 - eff_r), 0.0, 1.0);

  // 风险评分(与 risk.ts 对应)
  // p1.w = corridor 标记, p2.w = corner 标记
  let rr = clampf(eff_r, 0.0, 1.0);
  let rg = greening_risk(green_dist);
  let rf = floor_risk(panel.p0.w);
  let rs = see_through_risk(see, panel.p2.w > 0.5, panel.p1.w > 0.5);
  let total_w = u.weights.x + u.weights.y + u.weights.z + u.weights.w;
  let score = clampf(
    (rr * u.weights.x + rg * u.weights.y + rf * u.weights.z + rs * u.weights.w) /
    max(total_w, 1e-6) * 100.0, 0.0, 100.0);

  results[idx] = PanelResult(
    incidence * 180.0 / 3.14159265,
    f_pure,
    eff_r,
    eff_t,
    content,
    content_dist,
    green_dist,
    select(0.0, 1.0, see),
    score,
    rr, rg, rf, rs,
    select(0.0, 1.0, visible),
    0.0, 0.0
  );
}
`;

// 菲涅尔精度校验: 独立 buffer, 每个 invocation 算一个 (eta, cos) 点
export const FRESNEL_CHECK_WGSL = /* wgsl */ `
${WGSL_COMMON}
${WGSL_PHYSICS}

struct CheckUniforms {
  eta: vec4f,        // x = eta
  angles: vec4f,     // x = 角度(度), 每个 dispatch 一个角度
};

@group(0) @binding(0) var<uniform> cu: CheckUniforms;
@group(0) @binding(1) var<storage, read_write> out_vals: array<f32>;

@compute @workgroup_size(1)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let rad = cu.angles.x * 3.14159265 / 180.0;
  let cos_t = cos(rad);
  // 两个公式都输出: 纯菲涅尔 + 有效反射率(r0=0.04 的普通玻璃)
  out_vals[gid.x * 2u] = fresnel_reflectance(cu.eta.x, cos_t);
  out_vals[gid.x * 2u + 1u] = effective_reflectance(0.04, cu.eta.x, cos_t);
}
`;
