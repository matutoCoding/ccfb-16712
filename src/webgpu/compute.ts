// WebGPU compute 封装:打包项目数据 → 调度分析 shader → 读回 PanelResult
import type {
  AnalysisConfig,
  EnvElement,
  GlassPanel,
  GlassType,
  PanelResult,
  Project,
  RiskSummary,
} from '../core/types';
import { levelForScore } from '../core/risk';
import { analyzePanel, summarize } from '../core/analysis';
import commonWgsl from './shaders/common.wgsl?raw';
import fresnelWgsl from './shaders/fresnel.wgsl?raw';
import analysisWgsl from './shaders/analysis.wgsl?raw';

const GLASS_FLOATS = 12;
const ENV_FLOATS = 12;
const PANEL_FLOATS = 12;
const OUT_FLOATS = 8;
const SUMMARY_U32 = 8;

function patternCode(p: GlassType['pattern']): number {
  switch (p) {
    case 'dots': return 1;
    case 'stripes-vertical': return 2;
    case 'stripes-horizontal': return 3;
    default: return 0;
  }
}

function envKindCode(k: EnvElement['kind']): number {
  return k === 'tree' ? 0 : k === 'water' ? 1 : 2;
}

export function isWebGPUAvailable(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.gpu;
}

/** 纯 CPU 后端(也是兜底与单测路径) */
export function runCPU(project: Project): { panels: PanelResult[]; summary: RiskSummary } {
  const panels = project.panels.map((p) =>
    analyzePanel(
      p,
      undefined,
      project.analysisConfig,
      project.settings,
      project.environment,
      project.glassLibrary,
    ),
  );
  return { panels, summary: summarize(project.panels, panels, project.settings) };
}

interface GpuPacked {
  glassBuffer: Float32Array<ArrayBuffer>;
  envBuffer: Float32Array<ArrayBuffer>;
  panelBuffer: Float32Array<ArrayBuffer>;
  configBuffer: Float32Array<ArrayBuffer>;
  indexMap: string[];
}

function pack(project: Project): GpuPacked {
  const glassMap = new Map<string, number>();
  const glassBuffer = new Float32Array(new ArrayBuffer(project.glassLibrary.length * GLASS_FLOATS * 4));
  project.glassLibrary.forEach((g, i) => {
    glassMap.set(g.id, i);
    const o = i * GLASS_FLOATS;
    glassBuffer.set([g.reflectance, g.transmittance, g.ior, g.patternSpacing / 1000], o);
    glassBuffer.set([g.tint[0], g.tint[1], g.tint[2], g.patternCoverage], o + 4);
    glassBuffer.set([patternCode(g.pattern), project.settings.birdSafeSpacing / 1000, 0, 0], o + 8);
  });

  const envBuffer = new Float32Array(new ArrayBuffer(project.environment.length * ENV_FLOATS * 4));
  project.environment.forEach((e, i) => {
    const o = i * ENV_FLOATS;
    envBuffer.set([e.position[0], e.position[1], e.position[2], e.radius], o);
    const he = e.halfExtents ?? [e.radius, 0.15, e.radius];
    envBuffer.set([he[0], he[1], he[2], e.height], o + 4);
    envBuffer.set([envKindCode(e.kind), (e.rotationY ?? 0) * Math.PI / 180, 0, 0], o + 8);
  });

  const indexMap: string[] = [];
  const panelBuffer = new Float32Array(new ArrayBuffer(project.panels.length * PANEL_FLOATS * 4));
  project.panels.forEach((p, i) => {
    indexMap.push(p.id);
    const o = i * PANEL_FLOATS;
    panelBuffer.set([p.center[0], p.center[1], p.center[2], p.width], o);
    panelBuffer.set([p.normal[0], p.normal[1], p.normal[2], p.height], o + 4);
    panelBuffer.set([
      glassMap.get(p.glassId) ?? 0,
      p.floor,
      p.facadeAzimuth,
      p.seeThrough ? 1 : 0,
    ], o + 8);
  });

  const w = project.settings.weights;
  const configBuffer = new Float32Array(new ArrayBuffer(20 * 4));
  const c: AnalysisConfig = project.analysisConfig;
  configBuffer.set([c.flightHeight, c.flightAzimuth, c.rayDistance, c.sweepHalfAngle], 0);
  configBuffer.set([c.sweepSamples, project.glassLibrary.length, project.environment.length, project.panels.length], 4);
  configBuffer.set([w.reflection, w.greenDistance, w.floor, w.seeThrough], 8);
  configBuffer.set([w.highThreshold, w.mediumThreshold, w.floorCutoff, w.greenNear], 12);
  configBuffer.set([w.greenFar, project.settings.birdSafeSpacing / 1000, 0, 0], 16);

  return { glassBuffer, envBuffer, panelBuffer, configBuffer, indexMap };
}

const TARGETS: PanelResult['reflectedTarget'][] = ['tree', 'water', 'sky', 'ground', 'none'];
const CLASSES: PanelResult['viewClass'][] = ['reflective', 'transparent', 'visible-glass'];

/** WebGPU 后端 */
export async function runWebGPU(
  device: GPUDevice,
  project: Project,
): Promise<{ panels: PanelResult[]; summary: RiskSummary }> {
  if (!project.panels.length) {
    return runCPU(project); // 空项目直接走 CPU(同样返回空汇总)
  }
  const packed = pack(project);
  const n = project.panels.length;

  const code = [commonWgsl, fresnelWgsl, analysisWgsl].join('\n');
  const module = device.createShaderModule({ code });
  const pipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module, entryPoint: 'main' },
  });

  const makeStorage = (data: Float32Array): GPUBuffer =>
    device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  const glassGpu = makeStorage(packed.glassBuffer);
  const envGpu = makeStorage(packed.envBuffer);
  const panelGpu = makeStorage(packed.panelBuffer);
  const configGpu = device.createBuffer({
    size: packed.configBuffer.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const outGpu = device.createBuffer({
    size: n * OUT_FLOATS * 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const summaryGpu = device.createBuffer({
    size: SUMMARY_U32 * 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  device.queue.writeBuffer(glassGpu, 0, packed.glassBuffer);
  device.queue.writeBuffer(envGpu, 0, packed.envBuffer);
  device.queue.writeBuffer(panelGpu, 0, packed.panelBuffer);
  device.queue.writeBuffer(configGpu, 0, packed.configBuffer);

  const bind = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: configGpu } },
      { binding: 1, resource: { buffer: glassGpu } },
      { binding: 2, resource: { buffer: envGpu } },
      { binding: 3, resource: { buffer: panelGpu } },
      { binding: 4, resource: { buffer: outGpu } },
      { binding: 5, resource: { buffer: summaryGpu } },
    ],
  });

  const readOut = device.createBuffer({
    size: outGpu.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  const readSum = device.createBuffer({
    size: summaryGpu.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });

  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bind);
  pass.dispatchWorkgroups(Math.ceil(n / 64));
  pass.end();
  encoder.copyBufferToBuffer(outGpu, 0, readOut, 0, outGpu.size);
  encoder.copyBufferToBuffer(summaryGpu, 0, readSum, 0, summaryGpu.size);
  device.queue.submit([encoder.finish()]);

  await Promise.all([readOut.mapAsync(GPUMapMode.READ), readSum.mapAsync(GPUMapMode.READ)]);
  const outF = new Float32Array(readOut.getMappedRange().slice(0));
  const sumU = new Uint32Array(readSum.getMappedRange().slice(0));
  readOut.unmap();
  readSum.unmap();
  [glassGpu, envGpu, panelGpu, configGpu, outGpu, summaryGpu, readOut, readSum].forEach((b) => b.destroy());

  const byId = new Map(project.panels.map((p) => [p.id, p] as const));
  const panels: PanelResult[] = [];
  for (let i = 0; i < n; i++) {
    const o = i * OUT_FLOATS;
    // PanelOut.incidence = [入射角°, fresnelR, nearestGreen, riskScore]
    // PanelOut.cls       = [viewClass, target, riskLevel, panelIndex]
    const viewClass = CLASSES[Math.round(outF[o + 4])] ?? 'reflective';
    const reflectedTarget = TARGETS[Math.round(outF[o + 5])] ?? 'sky';
    const riskScore = outF[o + 3];
    panels.push({
      panelId: packed.indexMap[i],
      incidenceDeg: outF[o],
      fresnelR: outF[o + 1],
      nearestGreenDistance: outF[o + 2],
      riskScore,
      reflectedTarget,
      viewClass,
      // 分级阈值口径与 CPU 统一
      riskLevel: levelForScore(riskScore, project.settings.weights),
    });
  }

  const summary = summarize(project.panels, panels, project.settings);
  return { panels, summary };
}
