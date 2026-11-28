// 菲涅尔 WGSL 实现 —— 与 src/core/fresnel.ts 逐项对应
// 空气 n1=1 → 玻璃 n2=ior,非偏振能量反射率 R=(rs²+rp²)/2

fn fresnel_dielectric(cosThetaIn: f32, ior: f32) -> f32 {
  let n1 = 1.0;
  let n2 = ior;
  let c = clamp(cosThetaIn, 0.0, 1.0);
  let sin2i = 1.0 - c * c;
  let sin2t = (n1 * n1 * sin2i) / (n2 * n2);
  if (sin2t >= 1.0) {
    return 1.0; // 全反射兜底
  }
  let cosT = sqrt(1.0 - sin2t);
  let rs = (n1 * c - n2 * cosT) / (n1 * c + n2 * cosT);
  let rp = (n2 * c - n1 * cosT) / (n2 * c + n1 * cosT);
  return 0.5 * (rs * rs + rp * rp);
}

// 镀膜玻璃:R_coat(θ)= R0 + (1−R0)·shape,shape=(F(θ)−F0)/(1−F0)
fn coated_reflectance(cosThetaIn: f32, ior: f32, r0Coat: f32) -> f32 {
  let r0 = clamp(r0Coat, 0.0, 1.0);
  let f0 = fresnel_dielectric(1.0, ior);
  let fTheta = fresnel_dielectric(cosThetaIn, ior);
  let shape = clamp((fTheta - f0) / (1.0 - f0), 0.0, 1.0);
  return r0 + (1.0 - r0) * shape;
}

// Schlick 近似(仅对照)
fn schlick(c: f32, r0: f32) -> f32 {
  let cc = clamp(c, 0.0, 1.0);
  return r0 + (1.0 - r0) * pow(1.0 - cc, 5.0);
}
