// GPU 反射分析 + 风险评估 compute
// 每个 workitem 处理一块玻璃面板,方向扇形循环在 shader 内完成
// (common.wgsl / fresnel.wgsl 在 TS 侧拼接)

@group(0) @binding(0) var<uniform> cfg: Config;
@group(0) @binding(1) var<storage, read> glasses: array<Glass>;
@group(0) @binding(2) var<storage, read> envs: array<EnvItem>;
@group(0) @binding(3) var<storage, read> panels: array<PanelIn>;
@group(0) @binding(4) var<storage, read_write> out: array<PanelOut>;
@group(0) @binding(5) var<storage, read_write> summary: array<atomic<u32>>;
// summary 索引:0 high 1 medium 2 low 3 seeThrough
//             4 scoreSum(整数百分制和) 5 maxScore 6 area*100 7 highArea*100

fn smooth_step(e0: f32, e1: f32, x: f32) -> f32 {
  let t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

fn ray_sphere(o: vec3<f32>, d: vec3<f32>, c: vec3<f32>, r: f32, maxD: f32) -> f32 {
  let oc = o - c;
  let b = dot(oc, d);
  let cc = dot(oc, oc) - r * r;
  let disc = b * b - cc;
  if (disc < 0.0) { return -1.0; }
  let s = sqrt(disc);
  let t1 = -b - s;
  let t2 = -b + s;
  if (t1 > 0.0001 && t1 <= maxD) { return t1; }
  if (t2 > 0.0001 && t2 <= maxD) { return t2; }
  return -1.0;
}

fn ray_box_y(o: vec3<f32>, d: vec3<f32>, center: vec3<f32>, he: vec3<f32>, yaw: f32, maxD: f32) -> f32 {
  let cs = cos(-yaw);
  let sn = sin(-yaw);
  let ro0 = o - center;
  let lo = vec3<f32>(cs * ro0.x - sn * ro0.z, ro0.y, sn * ro0.x + cs * ro0.z);
  let ld = vec3<f32>(cs * d.x - sn * d.z, d.y, sn * d.x + cs * d.z);
  var tmin = 0.0;
  var tmax = maxD;
  for (var i = 0; i < 3; i++) {
    if (abs(ld[i]) < 0.000000001) {
      if (lo[i] < -he[i] || lo[i] > he[i]) { return -1.0; }
    } else {
      var t1 = (-he[i] - lo[i]) / ld[i];
      var t2 = (he[i] - lo[i]) / ld[i];
      if (t1 > t2) { let tmp = t1; t1 = t2; t2 = tmp; }
      tmin = max(tmin, t1);
      tmax = min(tmax, t2);
      if (tmin > tmax) { return -1.0; }
    }
  }
  if (tmin > 0.0001) { return tmin; }
  if (tmax > 0.0001) { return tmax; }
  return -1.0;
}

fn env_sphere(e: EnvItem) -> vec4<f32> {
  // xyz 冠心 + w 半径;冠心高度:树 0.65h、灌木 0.5h
  let cy = select(0.65 * e.ext.w, 0.5 * e.ext.w, i32(e.kind.x) == 2);
  return vec4<f32>(e.pos.x, e.pos.y + cy, e.pos.z, e.pos.w);
}

// 返回 target: 0 tree 1 water 2 sky 3 ground 4 none
fn trace_env(o: vec3<f32>, d: vec3<f32>, maxD: f32) -> i32 {
  var bestT = maxD;
  var best = 4;
  let nEnv = i32(cfg.sweep.z);
  for (var k = 0; k < nEnv; k++) {
    let e = envs[k];
    var t = -1.0;
    if (i32(e.kind.x) == 0 || i32(e.kind.x) == 2) {
      let s = env_sphere(e);
      t = ray_sphere(o, d, s.xyz, s.w, maxD);
      if (t > 0.0 && t < bestT) { bestT = t; best = 0; }
    } else {
      let he = vec3<f32>(e.ext.x, e.ext.y, e.ext.z);
      t = ray_box_y(o, d, e.pos.xyz, he, e.kind.y, maxD);
      if (t > 0.0 && t < bestT) { bestT = t; best = 1; }
    }
  }
  if (d.y < -0.000001) {
    let tg = -o.y / d.y;
    if (tg > 0.0001 && tg <= maxD && tg < bestT) { best = 3; }
  }
  if (best == 4 && d.y > 0.02) { best = 2; }
  return best;
}

fn target_hazard(t: i32) -> f32 {
  // tree 1.0 / water 0.8 / sky 0.45 / ground 0.35 / none 0.4
  if (t == 0) { return 1.0; }
  if (t == 1) { return 0.8; }
  if (t == 2) { return 0.45; }
  if (t == 3) { return 0.35; }
  return 0.4;
}

fn pattern_deterrence(g: Glass, safeSpacing: f32) -> f32 {
  let ptype = i32(g.meta.x);
  if (ptype == 0) { return 1.0; }
  if (g.base.w > safeSpacing) { return 1.0; }
  if (g.tint.w < 0.2) { return 1.0; }
  return max(0.15, 1.0 - 0.8 * g.tint.w);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  let nPanels = i32(cfg.sweep.w);
  if (idx >= u32(nPanels)) { return; }

  let p = panels[idx];
  let gIdx = i32(p.attrs.x);
  let g = glasses[gIdx];
  let n = normalize(p.normal.xyz);
  let height = cfg.params.x;
  let rayDist = cfg.params.z;

  // 水平法线与切线(与 CPU birdIncidence 同式)
  let nH = normalize(vec3<f32>(n.x, 0.0, n.z));
  let tH = vec3<f32>(nH.z, 0.0, -nH.x);
  let facadeAz = p.attrs.z;

  let nSamp = max(1, i32(cfg.sweep.x));
  let half = cfg.params.w;
  var cosSum = 0.0;
  var rSum = 0.0;
  var facingCount = 0;
  var allCount = 0;
  // 目标危害最大值 + 代表目标
  var bestHazard = -1.0;
  var bestTarget = 4;
  var cosAll = 0.0;
  var rAll = 0.0;

  for (var s = 0; s < nSamp; s++) {
    let az = cfg.params.y - half + (2.0 * half * f32(s)) / f32(max(1, nSamp - 1));
    let off = radians(az - facadeAz);
    let co = cos(off);
    let so = sin(off);
    let approach = normalize(nH * co + tH * so);
    let bird = vec3<f32>(
      p.center.x - approach.x * 20.0,
      height,
      p.center.z - approach.z * 20.0,
    );
    let incoming = normalize(p.center.xyz - bird);
    let facing = co > 0.02;
    // 入射角基于水平偏航,避免飞行高度差造成伪掠射
    let cosT = clamp(co, 0.0, 1.0);
    let rF = coated_reflectance(cosT, g.base.z, g.base.x);
    let refl = reflect(incoming, n);
    let origin = p.center.xyz + n * 0.05;
    let target = trace_env(origin, refl, rayDist);
    cosAll += cosT;
    rAll += rF;
    allCount++;
    if (facing) {
      cosSum += cosT;
      rSum += rF;
      facingCount++;
      let hz = target_hazard(target);
      if (hz > bestHazard) {
        bestHazard = hz;
        bestTarget = target;
      }
    }
  }

  var avgCos: f32;
  var avgR: f32;
  if (facingCount > 0) {
    avgCos = cosSum / f32(facingCount);
    avgR = rSum / f32(facingCount);
  } else {
    avgCos = cosAll / f32(allCount);
    avgR = rAll / f32(allCount);
    // 无朝向样本时仍给一个目标(按全部样本取最高危害)
    bestTarget = 2;
  }
  let incidenceDeg = degrees(acos(clamp(avgCos, 0.0, 1.0)));

  // 最近绿化距离
  var green = 9999.0;
  let nEnv = i32(cfg.sweep.z);
  for (var k = 0; k < nEnv; k++) {
    let e = envs[k];
    if (i32(e.kind.x) == 0 || i32(e.kind.x) == 2) {
      let dx = p.center.x - e.pos.x;
      let dz = p.center.z - e.pos.z;
      let d = sqrt(dx * dx + dz * dz) - e.pos.w;
      green = min(green, max(0.0, d));
    }
  }

  // 鸟视角分类
  let trans = clamp(g.base.y, 0.0, 1.0);
  var viewClass: f32;
  if (avgR >= trans) { viewClass = 0.0; }       // reflective
  else if (trans >= 0.35) { viewClass = 1.0; }  // transparent
  else { viewClass = 2.0; }                      // visible-glass
  if (p.attrs.w > 0.5 && viewClass != 0.0) { viewClass = 1.0; }

  // 风险评分(与 risk.ts 同式)
  let reflFactor = avgR * target_hazard(bestTarget);
  let greenFactor = 1.0 - smooth_step(cfg.thresholds.w, cfg.greenFar.x, green);
  let floorFactor = 1.0 - smooth_step(1.0, max(2.0, cfg.thresholds.z), p.attrs.y);
  let seeFactor = select(0.0, 1.0, p.attrs.w > 0.5);
  let wSum = cfg.weights.x + cfg.weights.y + cfg.weights.z + cfg.weights.w;
  var raw = (
    cfg.weights.x * reflFactor +
    cfg.weights.y * greenFactor +
    cfg.weights.z * floorFactor +
    cfg.weights.w * seeFactor
  ) / wSum * 100.0;
  raw = min(100.0, raw * pattern_deterrence(g, cfg.greenFar.y));

  var level: f32 = 0.0; // 0 low 1 medium 2 high
  if (raw >= cfg.thresholds.x) { level = 2.0; }
  else if (raw >= cfg.thresholds.y) { level = 1.0; }

  out[idx] = PanelOut(
    vec4<f32>(incidenceDeg, avgR, green, raw),
    vec4<f32>(viewClass, f32(bestTarget), level, f32(idx)),
  );

  // 汇总(原子)
  let area = p.center.w * p.normal.w;
  if (level == 2.0) {
    atomicAdd(&summary[0], 1u);
    atomicAdd(&summary[7], u32(area * 100.0));
  } else if (level == 1.0) {
    atomicAdd(&summary[1], 1u);
  } else {
    atomicAdd(&summary[2], 1u);
  }
  if (p.attrs.w > 0.5) { atomicAdd(&summary[3], 1u); }
  atomicAdd(&summary[4], u32(raw));
  atomicMax(&summary[5], u32(raw));
  atomicAdd(&summary[6], u32(area * 100.0));
}
