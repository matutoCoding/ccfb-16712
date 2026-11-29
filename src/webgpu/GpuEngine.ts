// WebGPU 引擎: 设备/上下文、场景 buffer 同步、反射分析 compute、结果回读、菲涅尔精度校验
import type {
  FresnelSample,
  GlassMaterial,
  PanelAnalysis,
  Project,
  ReflectedContent,
  RiskLevel,
} from '../types';
import { deg2rad, quadCenter } from '../core/math';
import { fresnelReflectance } from '../core/fresnel';
import { riskLevel } from '../core/risk';
import { FRESNEL_CHECK_WGSL, REFLECTION_COMPUTE_WGSL } from './shaders/reflection.compute.wgsl';

// ---- 结构尺寸(与 WGSL struct 对齐, 16 字节对齐) ----
const PANEL_GEOM_FLOATS = 20; // 5 * vec4
const MATERIAL_FLOATS = 16;
const TREE_FLOATS = 8;
const WATER_FLOATS = 8;
const BOX_FLOATS = 8;
const UNIFORM_FLOATS = 20; // 5 * vec4, 无 mat4(compute 不需要)
const RESULT_FLOATS = 16;

const CONTENT_BY_ID: ReflectedContent[] = ['sky', 'tree', 'water', 'building', 'none'];
const LEVEL_BY_SCORE = (s: number): RiskLevel => riskLevel(s);

export interface GpuEngineCapabilities {
  maxPanels: number;
}

export class GpuEngine {
  readonly device: GPUDevice;
  readonly context: GPUCanvasContext;
  readonly format: GPUTextureFormat;
  readonly canvas: HTMLCanvasElement;
  private computePipeline!: GPUComputePipeline;
  private computeBindGroup: GPUBindGroup | null = null;
  private checkPipeline!: GPUComputePipeline;

  // 场景 buffers
  private panelBuf: GPUBuffer | null = null;
  private materialBuf: GPUBuffer | null = null;
  private treeBuf: GPUBuffer | null = null;
  private waterBuf: GPUBuffer | null = null;
  private boxBuf: GPUBuffer | null = null;
  private resultBuf: GPUBuffer | null = null;
  private uniformBuf: GPUBuffer | null = null;
  private panelCount = 0;

  private project: Project | null = null;
  private materialIndex = new Map<string, number>();
  lastResults: PanelAnalysis[] = [];

  private constructor(device: GPUDevice, context: GPUCanvasContext, format: GPUTextureFormat, canvas: HTMLCanvasElement) {
    this.device = device;
    this.context = context;
    this.format = format;
    this.canvas = canvas;
  }

  static async create(canvas: HTMLCanvasElement): Promise<GpuEngine> {
    if (!navigator.gpu) throw new Error('当前浏览器不支持 WebGPU');
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('未找到可用 GPU 适配器');
    const device = await adapter.requestDevice();
    const context = canvas.getContext('webgpu');
    if (!context) throw new Error('无法获取 WebGPU canvas 上下文');
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({
      device,
      format,
      alphaMode: 'premultiplied',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const engine = new GpuEngine(device, context, format, canvas);
    engine.initPipelines();
    return engine;
  }

  private initPipelines(): void {
    const module = this.device.createShaderModule({ code: REFLECTION_COMPUTE_WGSL });
    this.computePipeline = this.device.createComputePipeline({
      layout: 'auto',
      compute: { module, entryPoint: 'main' },
    });
    const checkModule = this.device.createShaderModule({ code: FRESNEL_CHECK_WGSL });
    this.checkPipeline = this.device.createComputePipeline({
      layout: 'auto',
      compute: { module: checkModule, entryPoint: 'main' },
    });
  }

  // ---- 场景上传 ----
  syncScene(project: Project): void {
    this.project = project;
    const n = project.panels.length;
    this.panelCount = n;

    this.materialIndex.clear();
    const matData = new Float32Array(Math.max(1, project.materials.length) * MATERIAL_FLOATS);
    project.materials.forEach((m, i) => {
      this.materialIndex.set(m.id, i);
      packMaterial(matData, i * MATERIAL_FLOATS, m);
    });

    const panelData = new Float32Array(Math.max(1, n) * PANEL_GEOM_FLOATS);
    project.panels.forEach((p, i) => {
      const base = i * PANEL_GEOM_FLOATS;
      const useOverride = p.overrideMaterialId && this.materialIndex.has(p.overrideMaterialId);
      const matIdx = this.materialIndex.get(useOverride ? p.overrideMaterialId! : p.materialId) ?? 0;
      for (let k = 0; k < 4; k++) {
        panelData[base + k * 4 + 0] = p.points[k][0];
        panelData[base + k * 4 + 1] = p.points[k][1];
        panelData[base + k * 4 + 2] = p.points[k][2];
      }
      panelData[base + 3] = p.floor;        // p0.w
      panelData[base + 7] = p.isCorridor ? 1 : 0; // p1.w
      panelData[base + 11] = p.isCorner ? 1 : 0;  // p2.w
      panelData[base + 15] = matIdx;        // p3.w
      panelData[base + 16] = p.normal[0];
      panelData[base + 17] = p.normal[1];
      panelData[base + 18] = p.normal[2];
      panelData[base + 19] = 0;
    });

    const treeData = new Float32Array(Math.max(1, project.trees.length) * TREE_FLOATS);
    project.trees.forEach((t, i) => {
      const b = i * TREE_FLOATS;
      treeData.set(t.position, b);
      treeData[b + 4] = t.radius;
      treeData[b + 5] = t.height;
      treeData[b + 6] = t.trunkHeight;
    });

    const waterData = new Float32Array(Math.max(1, project.waters.length) * WATER_FLOATS);
    project.waters.forEach((w, i) => {
      const b = i * WATER_FLOATS;
      waterData.set(w.center, b);
      waterData[b + 4] = w.size[0] / 2;
      waterData[b + 5] = w.size[1] / 2;
      waterData[b + 6] = w.size[2] / 2;
    });

    const boxCount = project.mesh?.boxes.length ?? 0;
    const boxData = new Float32Array(Math.max(1, boxCount) * BOX_FLOATS);
    project.mesh?.boxes.forEach((bx, i) => {
      const b = i * BOX_FLOATS;
      boxData.set(bx.min, b);
      boxData.set(bx.max, b + 4);
    });

    this.panelBuf = this.upload(this.panelBuf, panelData, GPUBufferUsage.STORAGE);
    this.materialBuf = this.upload(this.materialBuf, matData, GPUBufferUsage.STORAGE);
    this.treeBuf = this.upload(this.treeBuf, treeData, GPUBufferUsage.STORAGE);
    this.waterBuf = this.upload(this.waterBuf, waterData, GPUBufferUsage.STORAGE);
    this.boxBuf = this.upload(this.boxBuf, boxData, GPUBufferUsage.STORAGE);
    this.uniformBuf = this.device.createBuffer({
      size: UNIFORM_FLOATS * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.resultBuf = this.device.createBuffer({
      size: Math.max(1, n) * RESULT_FLOATS * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
  }

  private upload(old: GPUBuffer | null, data: Float32Array<ArrayBuffer>, usage: number): GPUBuffer {
    old?.destroy();
    const buf = this.device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(buf, 0, data);
    return buf;
  }

  private writeUniforms(): void {
    if (!this.project || !this.uniformBuf) return;
    const p = this.project;
    const u = new Float32Array(UNIFORM_FLOATS);
    // 鸟位由 compute 内部按每块面板中心计算, 这里只给方向/高度/距离参数
    // birdPos.xyz 存飞行高度与方向角编码(见下), w=panelCount
    const dirRad = deg2rad(p.bird.direction);
    const dirX = Math.cos(dirRad);
    const dirZ = Math.sin(dirRad);
    // [0..3] birdPos: 高度, dirX, dirZ, panelCount
    u[0] = p.bird.flightHeight;
    u[1] = dirX;
    u[2] = dirZ;
    u[3] = this.panelCount;
    // [4..7] birdDir: dirX, 0, dirZ, 观察距离
    u[4] = dirX;
    u[5] = 0;
    u[6] = dirZ;
    u[7] = p.bird.distance;
    // [8..11] weights
    u[8] = p.settings.weights.reflection;
    u[9] = p.settings.weights.greening;
    u[10] = p.settings.weights.floor;
    u[11] = p.settings.weights.seeThrough;
    // [12..15] heatMode
    u[12] = p.settings.heatmapMode === 'reflection' ? 1 : 0;
    // [16..19] counts: water, box, tree, maxSeeThrough
    u[16] = p.waters.length;
    u[17] = p.mesh?.boxes.length ?? 0;
    u[18] = p.trees.length;
    u[19] = 30;
    this.device.queue.writeBuffer(this.uniformBuf, 0, u);
  }

  /** 执行反射分析并回读结果 */
  async runAnalysis(): Promise<PanelAnalysis[]> {
    if (!this.project || this.panelCount === 0) {
      this.lastResults = [];
      return [];
    }
    this.writeUniforms();
    const readback = this.device.createBuffer({
      size: this.panelCount * RESULT_FLOATS * 4,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.computePipeline);
    this.computeBindGroup = this.device.createBindGroup({
      layout: this.computePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf! } },
        { binding: 1, resource: { buffer: this.panelBuf! } },
        { binding: 2, resource: { buffer: this.materialBuf! } },
        { binding: 3, resource: { buffer: this.treeBuf! } },
        { binding: 4, resource: { buffer: this.waterBuf! } },
        { binding: 5, resource: { buffer: this.boxBuf! } },
        { binding: 6, resource: { buffer: this.resultBuf! } },
      ],
    });
    pass.setBindGroup(0, this.computeBindGroup);
    pass.dispatchWorkgroups(Math.ceil(this.panelCount / 64));
    pass.end();
    encoder.copyBufferToBuffer(this.resultBuf!, 0, readback, 0, readback.size);
    this.device.queue.submit([encoder.finish()]);

    await readback.mapAsync(GPUMapMode.READ);
    const raw = new Float32Array(readback.getMappedRange().slice(0)) as Float32Array;
    readback.unmap();
    readback.destroy();

    this.lastResults = this.project.panels.map((panel, i) => {
      const b = i * RESULT_FLOATS;
      const score = raw[b + 8];
      return {
        panelId: panel.id,
        incidenceDeg: raw[b + 0],
        fresnelR: raw[b + 1],
        effectiveR: raw[b + 2],
        effectiveT: raw[b + 3],
        content: CONTENT_BY_ID[Math.round(raw[b + 4])] ?? 'none',
        contentDistance: raw[b + 5],
        greenDistance: raw[b + 6],
        seeThrough: raw[b + 7] > 0.5,
        reflectionRisk: raw[b + 9],
        greeningRisk: raw[b + 10],
        floorRisk: raw[b + 11],
        seeThroughRisk: raw[b + 12],
        riskScore: score,
        riskLevel: LEVEL_BY_SCORE(score),
      } satisfies PanelAnalysis;
    });
    return this.lastResults;
  }

  /**
   * 菲涅尔精度校验: GPU 各角度结果 vs TS 公式参考值。
   * 要求最大绝对误差 < 0.01 (1%)。
   */
  async verifyFresnel(eta = 1.52): Promise<{ samples: FresnelSample[]; maxError: number; passed: boolean }> {
    const angles: number[] = [];
    for (let a = 0; a <= 89; a++) angles.push(a);
    const samples: FresnelSample[] = [];
    let maxError = 0;

    for (const angle of angles) {
      const uni = this.device.createBuffer({
        size: 32,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      const u = new Float32Array(8);
      u[0] = eta;
      u[4] = angle;
      this.device.queue.writeBuffer(uni, 0, u);
      const out = this.device.createBuffer({ size: 8 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
      const read = this.device.createBuffer({ size: 8 * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const bg = this.device.createBindGroup({
        layout: this.checkPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uni } },
          { binding: 1, resource: { buffer: out } },
        ],
      });
      const enc = this.device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(this.checkPipeline);
      pass.setBindGroup(0, bg);
      pass.dispatchWorkgroups(1);
      pass.end();
      enc.copyBufferToBuffer(out, 0, read, 0, read.size);
      this.device.queue.submit([enc.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const gpuVals = new Float32Array(read.getMappedRange().slice(0));
      read.unmap();
      uni.destroy();
      out.destroy();
      read.destroy();

      const cos = Math.cos(deg2rad(angle));
      const cpu = fresnelReflectance(eta, cos);
      const gpu = gpuVals[0];
      const absError = Math.abs(cpu - gpu);
      maxError = Math.max(maxError, absError);
      samples.push({
        angleDeg: angle,
        cosTheta: cos,
        cpu,
        gpu,
        absError,
        relErrorPct: cpu > 1e-6 ? (absError / cpu) * 100 : 0,
      });
    }
    return { samples, maxError, passed: maxError < 0.01 };
  }

  getPanelBuffer(): GPUBuffer | null { return this.panelBuf; }
  getMaterialBuffer(): GPUBuffer | null { return this.materialBuf; }
  getTreeBuffer(): GPUBuffer | null { return this.treeBuf; }
  getWaterBuffer(): GPUBuffer | null { return this.waterBuf; }
  getBoxBuffer(): GPUBuffer | null { return this.boxBuf; }
  getResultBuffer(): GPUBuffer | null { return this.resultBuf; }
  getUniformBuffer(): GPUBuffer | null { return this.uniformBuf; }
  getPanelCount(): number { return this.panelCount; }
  getProject(): Project | null { return this.project; }

  destroy(): void {
    for (const b of [this.panelBuf, this.materialBuf, this.treeBuf, this.waterBuf, this.boxBuf, this.resultBuf, this.uniformBuf]) {
      b?.destroy();
    }
  }
}

function packMaterial(dst: Float32Array, b: number, m: GlassMaterial): void {
  dst[b + 0] = m.normalReflectance;
  dst[b + 1] = m.transmittance;
  dst[b + 2] = m.ior;
  dst[b + 3] = m.coatingTint;
  const [r, g, bl] = hexToRgb(m.coatingColor);
  dst[b + 4] = r / 255;
  dst[b + 5] = g / 255;
  dst[b + 6] = bl / 255;
  dst[b + 7] = 1;
  dst[b + 8] = m.pattern === 'dots' ? 1 : m.pattern === 'stripes' ? 2 : 0;
  dst[b + 9] = m.patternSpacing;
  dst[b + 10] = m.patternCoverage;
  dst[b + 11] = m.birdSafe ? 1 : 0;
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 鸟位计算(供 CPU 回退与 HUD 显示复用, 与 compute 逻辑一致) */
export function birdPosition(project: Project, panelCenter: [number, number, number]): [number, number, number] {
  const rad = deg2rad(project.bird.direction);
  const dx = Math.cos(rad);
  const dz = Math.sin(rad);
  return [
    panelCenter[0] - dx * project.bird.distance,
    project.bird.flightHeight,
    panelCenter[2] - dz * project.bird.distance,
  ];
}

export { quadCenter };
