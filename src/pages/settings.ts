// 设置页:风险权重、判定阈值,以及菲涅尔 GPU/CPU 逐角度自检(硬要求验证)
import { h, labeled, numInput, toast } from '../ui/dom';
import { projectToolbar } from '../ui/toolbar';
import { store } from '../state/store';
import { coatedReflectance, fresnelDielectric, normalReflectance, schlick } from '../core/fresnel';
import { deg2rad } from '../core/math';
import fresnelWgsl from '../webgpu/shaders/fresnel.wgsl?raw';
import commonWgsl from '../webgpu/shaders/common.wgsl?raw';

interface SelfTestRow {
  angle: number;
  cpu: number;
  gpu: number | null;
  errPct: number | null;
}

export function settingsPage(): HTMLElement {
  const p = store.project!;
  const w = p.settings.weights;

  // ---------- 权重编辑 ----------
  const weightCard = h('div', { class: 'card' },
    h('h3', {}, '风险评分权重与阈值'),
    h('div', { class: 'grid cols-4' },
      labeled('反射权重', numInput(w.reflection, 0.05, (v) => { w.reflection = v; commit(); })),
      labeled('绿化距离权重', numInput(w.greenDistance, 0.05, (v) => { w.greenDistance = v; commit(); })),
      labeled('楼层权重', numInput(w.floor, 0.05, (v) => { w.floor = v; commit(); })),
      labeled('可看穿权重', numInput(w.seeThrough, 0.05, (v) => { w.seeThrough = v; commit(); })),
      labeled('高风险阈值', numInput(w.highThreshold, 1, (v) => { w.highThreshold = v; commit(); })),
      labeled('中风险阈值', numInput(w.mediumThreshold, 1, (v) => { w.mediumThreshold = v; commit(); })),
      labeled('楼层截止层', numInput(w.floorCutoff, 1, (v) => { w.floorCutoff = Math.round(v); commit(); })),
      labeled('绿化近距离 (m)', numInput(w.greenNear, 0.5, (v) => { w.greenNear = v; commit(); })),
      labeled('绿化远距离 (m)', numInput(w.greenFar, 1, (v) => { w.greenFar = v; commit(); })),
      labeled('鸟类友好图案间距 (mm)', numInput(p.settings.birdSafeSpacing, 5, (v) => { p.settings.birdSafeSpacing = v; commit(); })),
      labeled('转角法线夹角阈值 (°)', numInput(p.settings.cornerAngleDeg, 5, (v) => { p.settings.cornerAngleDeg = v; commit(); })),
      labeled('连廊可看穿净距 (m)', numInput(p.settings.seeThroughDistance, 0.5, (v) => { p.settings.seeThroughDistance = v; commit(); })),
      labeled('连廊横向错位系数', numInput(p.settings.seeThroughLateralFactor, 0.1, (v) => { p.settings.seeThroughLateralFactor = v; commit(); })),
    ),
    h('div', { class: 'divider' }),
    h('div', { class: 'callout' },
      '权重在内部归一化,无需手动凑成 1。修改阈值后请重新运行反射分析/风险评估。'),
  );

  function commit(): void {
    store.emit();
  }

  // ---------- 菲涅尔自检 ----------
  const testResult = h('div', { class: 'card' },
    h('h3', {}, '菲涅尔反射率自检(GPU compute ↔ CPU 参考公式)'),
    h('div', { class: 'muted' }, '点击按钮,在 GPU 上以 WGSL 实现逐角度计算镀膜玻璃反射率,与 CPU 精确公式逐点比对。'));

  async function runSelfTest(): Promise<void> {
    const ior = 1.52;
    const r0Coat = 0.32; // 高反射镀膜玻璃
    const angles = [0, 5, 15, 30, 45, 60, 70, 80, 85, 87, 88, 89];
    const rows: SelfTestRow[] = angles.map((angle) => {
      const cpu = coatedReflectance(Math.cos(deg2rad(angle)), ior, r0Coat);
      return { angle, cpu, gpu: null, errPct: null };
    });

    let gpuValues: number[] | null = null;
    if (store.backend === 'webgpu' && store.device) {
      try {
        gpuValues = await gpuFresnelSweep(store.device, angles, ior, r0Coat);
      } catch (err) {
        console.warn('GPU 自检失败', err);
        toast(`GPU 自检失败:${(err as Error).message}`, 'error');
      }
    }

    let maxErr = 0;
    rows.forEach((row, i) => {
      if (gpuValues) {
        row.gpu = gpuValues[i];
        row.errPct = Math.abs(row.gpu - row.cpu) * 100;
        maxErr = Math.max(maxErr, row.errPct!);
      }
    });

    renderTestRows(rows, gpuValues !== null, maxErr, ior, r0Coat);
  }

  function renderTestRows(rows: SelfTestRow[], hasGpu: boolean, maxErr: number, ior: number, r0Coat: number): void {
    const grazing = rows.find((r) => r.angle === 89)!;
    const normal = rows.find((r) => r.angle === 0)!;
    const pass = hasGpu && maxErr < 1.0;
    testResult.replaceChildren(
      h('h3', {}, '菲涅尔反射率自检(GPU compute ↔ CPU 参考公式)'),
      h('div', { class: 'grid cols-3' },
        h('div', { class: 'metric' }, h('div', { class: 'k' }, '法向入射 R(0°) CPU'), h('div', { class: 'v' }, (normal.cpu * 100).toFixed(3) + '%')),
        h('div', { class: 'metric' }, h('div', { class: 'k' }, '掠射角 R(89°) CPU'), h('div', { class: 'v high' }, (grazing.cpu * 100).toFixed(3) + '%')),
        h('div', { class: 'metric' }, h('div', { class: 'k' }, hasGpu ? 'GPU↔CPU 最大误差(百分点)' : 'GPU 不可用'),
          h('div', { class: `v ${pass ? 'low' : 'high'}` }, hasGpu ? maxErr.toFixed(4) + ' pp' : '仅 CPU')),
      ),
      h('div', { class: 'divider' }),
      hasGpu
        ? h('div', { class: `callout ${pass ? '' : 'warn'}` },
            pass ? '✅ 通过:所有入射角的 GPU 与 CPU 反射率误差 < 1 个百分点,满足硬要求。' : '❌ 未达标:存在误差 ≥ 1 个百分点的角度,请检查 WGSL 公式。',
            ` 裸介质理论 R₀(IOR=${ior})=${(normalReflectance(ior) * 100).toFixed(3)}%。`)
        : h('div', { class: 'callout warn' }, '当前浏览器无 WebGPU,仅展示 CPU 精确公式结果;在支持 WebGPU 的浏览器中可验证 GPU 路径误差。'),
      h('div', { class: 'table-wrap', style: 'margin-top:10px' },
        h('table', {},
          h('thead', {}, h('tr', {},
            h('th', { class: 'num' }, '入射角'), h('th', { class: 'num' }, 'CPU 精确公式'),
            h('th', { class: 'num' }, 'GPU WGSL'), h('th', { class: 'num' }, '误差(百分点)'),
            h('th', { class: 'num' }, 'Schlick 近似(对照)'), h('th', { class: 'num' }, '裸介质菲涅尔'))),
          h('tbody', {}, ...rows.map((r) =>
            h('tr', {},
              h('td', { class: 'num' }, `${r.angle}°`),
              h('td', { class: 'num' }, (r.cpu * 100).toFixed(4) + '%'),
              h('td', { class: 'num' }, r.gpu !== null ? (r.gpu * 100).toFixed(4) + '%' : '—'),
              h('td', { class: 'num' }, r.errPct !== null ? h('span', { class: (r.errPct < 1 ? 'low' : 'high') }, r.errPct.toFixed(5)) : '—'),
              h('td', { class: 'num muted' }, (schlick(Math.cos(deg2rad(r.angle)), r0Coat) * 100).toFixed(3) + '%'),
              h('td', { class: 'num muted' }, (fresnelDielectric(Math.cos(deg2rad(r.angle)), ior) * 100).toFixed(3) + '%'),
            ))),
        ),
      ),
    );
  }

  const backendCard = h('div', { class: 'card' },
    h('h3', {}, '计算后端'),
    h('div', { class: 'kv' },
      h('b', {}, '当前后端'), h('span', {}, store.backend === 'webgpu' ? 'WebGPU(渲染 + compute)' : 'CPU 兜底(与 GPU 同公式)'),
      h('b', {}, 'WebGPU 支持'), h('span', {}, !!navigator.gpu ? '浏览器支持' : '浏览器不支持'),
    ),
    h('div', { class: 'divider' }),
    h('button', { class: 'primary', onclick: runSelfTest }, '运行菲涅尔 GPU↔CPU 自检'),
  );

  return h('div', {},
    projectToolbar(),
    h('div', { class: 'page-head' },
      h('h2', {}, '设置'),
      h('span', { class: 'sub' }, '风险权重、判定阈值与菲涅尔公式正确性自检')),
    backendCard,
    testResult,
    weightCard,
  );
}

// ---------- GPU 菲涅尔扫描:独立小 compute,只测公式 ----------
async function gpuFresnelSweep(
  device: GPUDevice,
  angles: number[],
  ior: number,
  r0Coat: number,
): Promise<number[]> {
  const code = `${commonWgsl}
${fresnelWgsl}
struct In { theta: array<f32> };
struct Out { value: array<f32> };
@group(0) @binding(0) var<uniform> params: vec4<f32>; // ior, r0Coat, count, unused
@group(0) @binding(1) var<storage, read> inBuf: In;
@group(0) @binding(2) var<storage, read_write> outBuf: Out;
@compute @workgroup_size(32)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= u32(params.z)) { return; }
  let deg = inBuf.theta[i];
  let c = cos(radians(deg));
  outBuf.value[i] = coated_reflectance(c, params.x, params.y);
}`;
  const module = device.createShaderModule({ code });
  const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  const n = angles.length;
  const inData = new Float32Array(angles);
  const inBuf = device.createBuffer({ size: Math.max(16, inData.byteLength), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(inBuf, 0, inData);
  const paramBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(paramBuf, 0, new Float32Array([ior, r0Coat, n, 0]));
  const outBuf = device.createBuffer({ size: Math.max(16, n * 4), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const readBuf = device.createBuffer({ size: outBuf.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const bind = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: paramBuf } },
      { binding: 1, resource: { buffer: inBuf } },
      { binding: 2, resource: { buffer: outBuf } },
    ],
  });
  const enc = device.createCommandEncoder();
  const pass = enc.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bind);
  pass.dispatchWorkgroups(1);
  pass.end();
  enc.copyBufferToBuffer(outBuf, 0, readBuf, 0, readBuf.size);
  device.queue.submit([enc.finish()]);
  await readBuf.mapAsync(GPUMapMode.READ);
  const values = Array.from(new Float32Array(readBuf.getMappedRange().slice(0, n * 4)));
  readBuf.unmap();
  [inBuf, paramBuf, outBuf, readBuf].forEach((b) => b.destroy());
  return values;
}
