// 共享 WGSL 定义:结构体布局(CPU 侧 mirror 见 webgpu/compute.ts)

struct Glass {
  base: vec4<f32>,   // reflectance, transmittance, ior, patternSpacing(mm)
  tint: vec4<f32>,   // rgb + patternCoverage
  meta: vec4<f32>,   // patternType(0无/1点/2竖条/3横条), safeSpacing, unused, unused
};

struct EnvItem {
  pos: vec4<f32>,    // xyz 中心 + radius
  ext: vec4<f32>,    // halfX, halfY, halfZ, height
  kind: vec4<f32>,   // 0 tree, 1 water, 2 shrub; yaw, unused, unused
};

struct PanelIn {
  center: vec4<f32>,          // xyz + width
  normal: vec4<f32>,          // xyz + height
  attrs: vec4<f32>,           // glassId(f32), floor, facadeAzimuth, seeThrough
};

struct PanelOut {
  incidence: vec4<f32>,       // 入射角°, fresnelR, nearestGreen, riskScore
  cls: vec4<f32>,             // viewClass, target, riskLevel, panelIndex
};

struct Config {
  params: vec4<f32>,  // flightHeight, flightAzimuth, rayDistance, sweepHalf
  sweep: vec4<f32>,   // samples, glassCount, envCount, panelCount
  weights: vec4<f32>, // wRefl, wGreen, wFloor, wSee
  thresholds: vec4<f32>, // high, medium, floorCutoff, greenNear
  greenFar: vec4<f32>,  // greenFar, safeSpacing, unused, unused
};
