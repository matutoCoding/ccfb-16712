// 场景渲染:不透明体块、环境简模、玻璃面板(含热力图与防鸟撞图案)
struct Camera {
  viewProj: mat4x4<f32>,
  eye: vec4<f32>,       // xyz + 时间
};

struct DrawUniform {
  model: mat4x4<f32>,
  color: vec4<f32>,     // rgb + alpha
  params: vec4<f32>,    // mode, fresnelR, patternType, patternSpacing(米)
  params2: vec4<f32>,   // coverage, heat(0~1), _, _
};

@group(0) @binding(0) var<uniform> cam: Camera;
@group(0) @binding(1) var<uniform> du: DrawUniform;

struct VSIn {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
};
struct VSOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) local: vec3<f32>,
};

@vertex
fn vs(in: VSIn) -> VSOut {
  let world = du.model * vec4<f32>(in.position, 1.0);
  var o: VSOut;
  o.clip = cam.viewProj * world;
  o.world = world.xyz;
  o.normal = (du.model * vec4<f32>(in.normal, 0.0)).xyz;
  o.local = in.position;
  return o;
}

fn heat_color(t: f32) -> vec3<f32> {
  // 蓝(低)→ 青 → 黄 → 红(高)
  let stops = array<vec3<f32>, 4>(
    vec3<f32>(0.10, 0.35, 0.90),
    vec3<f32>(0.15, 0.80, 0.75),
    vec3<f32>(0.95, 0.85, 0.20),
    vec3<f32>(0.90, 0.15, 0.15),
  );
  let x = clamp(t, 0.0, 1.0) * 3.0;
  let i = min(2, i32(x));
  let f = x - f32(i);
  return mix(stops[i], stops[i + 1], f);
}

// 防鸟撞图案:点/条纹,世界尺度由 patternSpacing(米)控制
fn pattern_mask(p: vec3<f32>) -> f32 {
  let ptype = i32(du.params.z);
  let sp = max(0.01, du.params.w);
  let cov = du.params2.x;
  if (ptype == 0) { return 0.0; }
  if (ptype == 1) {
    // 点阵:交错网格
    let row = floor(p.y / (sp * 0.866));
    let off = select(0.0, sp * 0.5, (i32(row) & 1) == 1);
    let cx = (floor((p.x + off) / sp) + 0.5) * sp - off;
    let cy = (floor(p.y / (sp * 0.866)) + 0.5) * (sp * 0.866);
    let d = distance(vec2<f32>(p.x, p.y), vec2<f32>(cx, cy));
    let r = sp * sqrt(cov / 3.1415926);
    return select(0.0, 1.0, d < r);
  }
  if (ptype == 2) {
    // 竖条纹
    let x = (fract((p.x + sp * 0.5) / sp) - 0.5) * sp;
    return select(0.0, 1.0, abs(x) < sp * cov * 0.5);
  }
  // 横条纹
  let y = (fract((p.y + sp * 0.5) / sp) - 0.5) * sp;
  return select(0.0, 1.0, abs(y) < sp * cov * 0.5);
}

@fragment
fn fs(in: VSOut) -> @location(0) vec4<f32> {
  let mode = i32(du.params.x);
  let n = normalize(in.normal);
  let V = normalize(cam.eye.xyz - in.world);
  let ndv = clamp(dot(n, V), 0.0, 1.0);
  let skyTint = vec3<f32>(0.55, 0.70, 0.92);

  // 天空漫反射 + 方向光的简易光照
  let sunDir = normalize(vec3<f32>(0.5, 0.9, 0.35));
  let diff = max(dot(n, sunDir), 0.0) * 0.75 + 0.35;

  if (mode == 0) {
    // 不透明体块
    return vec4<f32>(du.color.rgb * diff, 1.0);
  }
  if (mode == 1) {
    // 环境(树/水/灌木)
    if (du.color.a > 1.5) {
      // 水面:菲涅尔反光
      let f = pow(1.0 - ndv, 3.0);
      return vec4<f32>(mix(du.color.rgb, skyTint, f * 0.8), 0.92);
    }
    return vec4<f32>(du.color.rgb * diff, 1.0);
  }

  // mode 2:玻璃
  let base = du.color.rgb;
  let r = du.params.y;
  let reflCol = mix(base, skyTint, 0.65);
  var col = mix(base * (0.55 + 0.45 * diff), reflCol, r);

  // 图案(驱鸟点/条纹用高对比浅色)
  let pm = pattern_mask(in.local);
  col = mix(col, vec3<f32>(0.95, 0.95, 0.9), pm * 0.85);

  // 热力图叠加
  if (du.params2.y >= 0.0) {
    let hc = heat_color(du.params2.y);
    col = mix(col, hc, 0.62);
  }
  let alpha = max(du.color.a, 0.22 + r * 0.5);
  return vec4<f32>(col, alpha);
}
