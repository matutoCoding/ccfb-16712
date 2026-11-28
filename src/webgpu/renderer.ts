// WebGPU 场景渲染器:体块/环境/玻璃面板、热力图、轨道相机、射线拾取
import type { BuildingMass, EnvElement, GlassPanel, GlassType, PanelResult, Project, Vec3 } from '../core/types';
import { clamp, panelBasis } from '../core/math';
import { m4Identity, m4LookAt, m4Multiply, m4Panel, m4Perspective, m4RotationY, m4Scale, m4Translation, type Mat4 } from './matrix';
import renderWgsl from './shaders/render.wgsl?raw';

interface GpuMesh {
  vertexBuffer: GPUBuffer;
  indexBuffer?: GPUBuffer;
  vertexCount: number;
  indexCount?: number;
}

interface CameraState {
  azimuth: number;
  elevation: number;
  distance: number;
  target: Vec3;
}

const UNIT_QUAD = new Float32Array([
  // x,y,z, nx,ny,nz
  -0.5, -0.5, 0, 0, 0, 1,
  0.5, -0.5, 0, 0, 0, 1,
  0.5, 0.5, 0, 0, 0, 1,
  -0.5, -0.5, 0, 0, 0, 1,
  0.5, 0.5, 0, 0, 0, 1,
  -0.5, 0.5, 0, 0, 0, 1,
]);

function cubeMesh(): Float32Array {
  const v = [
    [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5],
    [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5],
  ];
  const faces: [number, number, number, number[]][] = [
    [0, 1, 2, [0, 0, 1]], [0, 2, 3, [0, 0, 1]],
    [5, 4, 7, [0, 0, -1]], [5, 7, 6, [0, 0, -1]],
    [4, 0, 3, [-1, 0, 0]], [4, 3, 7, [-1, 0, 0]],
    [1, 5, 6, [1, 0, 0]], [1, 6, 2, [1, 0, 0]],
    [3, 2, 6, [0, 1, 0]], [3, 6, 7, [0, 1, 0]],
    [4, 5, 1, [0, -1, 0]], [4, 1, 0, [0, -1, 0]],
  ];
  const out: number[] = [];
  for (const [a, b, c, n] of faces) {
    for (const k of [a, b, c]) out.push(...v[k], ...n);
  }
  return new Float32Array(out);
}

function icoSphere(): Float32Array {
  const t = (1 + Math.sqrt(5)) / 2;
  const pts: Vec3[] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map((p) => {
    const l = Math.hypot(p[0], p[1], p[2]);
    return [p[0] / l, p[1] / l, p[2] / l];
  });
  const f: [number, number, number][] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  const out: number[] = [];
  for (const [a, b, c] of f) {
    const pa = pts[a], pb = pts[b], pc = pts[c];
    const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2];
    const vx = pc[0] - pa[0], vy = pc[1] - pa[1], vz = pc[2] - pa[2];
    const n: Vec3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const nl = Math.hypot(n[0], n[1], n[2]) || 1;
    const nn: Vec3 = [n[0] / nl, n[1] / nl, n[2] / nl];
    for (const k of [pa, pb, pc]) out.push(...k, ...nn);
  }
  return new Float32Array(out);
}

export interface HeatOptions {
  enabled: boolean;
  results?: Map<string, PanelResult>;
  showPattern: boolean;
}

export class Renderer {
  device: GPUDevice;
  context: GPUCanvasContext;
  format: GPUTextureFormat;
  private pipeline: GPURenderPipeline;
  private camBuffer: GPUBuffer;
  private drawBuffer: GPUBuffer;
  private bindGroup: GPUBindGroup;
  private quadMesh: GpuMesh;
  private cubeData: Float32Array;
  private sphereData: Float32Array;
  private meshCache = new Map<string, GpuMesh>();
  private depthView: GPUTextureView | null = null;
  private canvas: HTMLCanvasElement;
  camera: CameraState = { azimuth: 35, elevation: 28, distance: 95, target: [0, 10, 0] };
  private raf = 0;
  private project: Project | null = null;
  private heat: HeatOptions = { enabled: false, showPattern: true };
  selectedPanelId: string | null = null;
  onPick?: (panelId: string | null) => void;
  private frame = 0;

  constructor(canvas: HTMLCanvasElement, device: GPUDevice) {
    this.canvas = canvas;
    this.device = device;
    const ctx = canvas.getContext('webgpu');
    if (!ctx) throw new Error('无法获取 WebGPU canvas context');
    this.context = ctx;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device, format: this.format, alphaMode: 'opaque' });

    const module = device.createShaderModule({ code: renderWgsl });
    this.pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module,
        entryPoint: 'vs',
        buffers: [{ arrayStride: 24, attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x3' },
          { shaderLocation: 1, offset: 12, format: 'float32x3' },
        ] }],
      },
      fragment: { module, entryPoint: 'fs', targets: [{
        format: this.format,
        blend: {
          color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        },
      }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: {
        depthWriteEnabled: true,
        depthCompare: 'less',
        format: 'depth24plus',
      },
    });
    this.camBuffer = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.drawBuffer = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.bindGroup = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.camBuffer } },
        { binding: 1, resource: { buffer: this.drawBuffer } },
      ],
    });
    this.quadMesh = this.meshFromData(UNIT_QUAD);
    this.cubeData = cubeMesh();
    this.sphereData = icoSphere();
    this.attachControls();
  }

  private meshFromData(data: Float32Array): GpuMesh {
    const vertexBuffer = this.device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(vertexBuffer, 0, data as Float32Array<ArrayBuffer>);
    return { vertexBuffer, vertexCount: data.length / 6 };
  }

  private massMesh(mass: BuildingMass): GpuMesh {
    const cached = this.meshCache.get(mass.id);
    if (cached) return cached;
    const data = new Float32Array(mass.positions.length * 2);
    for (let i = 0; i < mass.positions.length / 3; i++) {
      data[i * 6] = mass.positions[i * 3];
      data[i * 6 + 1] = mass.positions[i * 3 + 1];
      data[i * 6 + 2] = mass.positions[i * 3 + 2];
      data[i * 6 + 3] = mass.normals[i * 3];
      data[i * 6 + 4] = mass.normals[i * 3 + 1];
      data[i * 6 + 5] = mass.normals[i * 3 + 2];
    }
    const mesh = this.meshFromData(data);
    this.meshCache.set(mass.id, mesh);
    return mesh;
  }

  setProject(project: Project): void {
    this.project = project;
    this.frame = 0;
    this.render();
  }

  setHeat(opts: Partial<HeatOptions>): void {
    this.heat = { ...this.heat, ...opts };
    this.render();
  }

  // ---------- 相机 ----------
  private eyePos(): Vec3 {
    const a = (this.camera.azimuth * Math.PI) / 180;
    const e = (this.camera.elevation * Math.PI) / 180;
    const d = this.camera.distance;
    return [
      this.camera.target[0] + d * Math.cos(e) * Math.sin(a),
      this.camera.target[1] + d * Math.sin(e),
      this.camera.target[2] + d * Math.cos(e) * Math.cos(a),
    ];
  }

  private attachControls(): void {
    let dragging = false;
    let lastX = 0, lastY = 0;
    const canvas = this.canvas;
    canvas.addEventListener('pointerdown', (ev) => {
      if (ev.button === 2) return;
      dragging = true; lastX = ev.clientX; lastY = ev.clientY;
      canvas.setPointerCapture(ev.pointerId);
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      const dx = ev.clientX - lastX, dy = ev.clientY - lastY;
      lastX = ev.clientX; lastY = ev.clientY;
      this.camera.azimuth -= dx * 0.35;
      this.camera.elevation = clamp(this.camera.elevation + dy * 0.3, 5, 85);
      this.render();
    });
    canvas.addEventListener('pointerup', (ev) => {
      if (!dragging) return;
      dragging = false;
      const moved = Math.hypot(ev.clientX - lastX, ev.clientY - lastY);
      if (moved < 4) this.pick(ev.clientX, ev.clientY);
    });
    canvas.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      this.camera.distance = clamp(this.camera.distance * (1 + ev.deltaY * 0.001), 15, 400);
      this.render();
    }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  resetView(): void {
    this.camera = { azimuth: 35, elevation: 28, distance: 95, target: [0, 10, 0] };
    this.render();
  }

  /** 立面正交视角(用于报告快照):azimuth 度 */
  setFacadeView(azimuth: number): void {
    this.camera.azimuth = azimuth;
    this.camera.elevation = 4;
    this.camera.distance = 110;
    this.render();
  }

  // ---------- 拾取 ----------
  private pick(clientX: number, clientY: number): void {
    if (!this.project) return;
    const rect = this.canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -(((clientY - rect.top) / rect.height) * 2 - 1);
    const eye = this.eyePos();
    const aspect = this.canvas.clientWidth / this.canvas.clientHeight;
    const proj = m4Perspective((55 * Math.PI) / 180, aspect, 0.1, 1000);
    const view = m4LookAt(eye, this.camera.target, [0, 1, 0]);
    const vp = m4Multiply(proj, view);
    // 反投影取射线
    const inv = invert4(vp);
    const near4 = apply4(inv, [nx, ny, -1, 1]);
    const far4 = apply4(inv, [nx, ny, 1, 1]);
    const near: Vec3 = [near4[0] / near4[3], near4[1] / near4[3], near4[2] / near4[3]];
    const far: Vec3 = [far4[0] / far4[3], far4[1] / far4[3], far4[2] / far4[3]];
    const dir = norm3(sub3(far, near));

    let best: { id: string; t: number } | null = null;
    for (const p of this.project.panels) {
      const t = rayPanel(near, dir, p);
      if (t !== null && (!best || t < best.t)) best = { id: p.id, t };
    }
    this.selectedPanelId = best?.id ?? null;
    this.onPick?.(this.selectedPanelId);
    this.render();
  }

  // ---------- 绘制 ----------
  private ensureDepth(): GPUTextureView {
    const w = this.canvas.width, h = this.canvas.height;
    if (!this.depthView) {
      const tex = this.device.createTexture({
        size: [w, h], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      this.depthView = tex.createView();
    }
    return this.depthView;
  }

  /** 画布尺寸变化后重建深度缓冲 */
  resize(): void {
    this.depthView = null;
    this.render();
  }

  render(): void {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.draw());
  }

  private drawUniform(model: Mat4, color: Vec3, alpha: number, params: number[], params2: number[]): void {
    // DrawUniform: mat4(64B) + color(16B) + params(16B) + params2(16B) = 96B
    const full = new Float32Array(new ArrayBuffer(96));
    full.set(model, 0);
    full.set([color[0], color[1], color[2], alpha], 16);
    full.set(params, 20);
    full.set(params2, 24);
    this.device.queue.writeBuffer(this.drawBuffer, 0, full);
  }

  private drawMesh(pass: GPURenderPassEncoder, mesh: GpuMesh): void {
    pass.setVertexBuffer(0, mesh.vertexBuffer);
    pass.setBindGroup(0, this.bindGroup);
    if (mesh.indexBuffer && mesh.indexCount) {
      pass.setIndexBuffer(mesh.indexBuffer, 'uint32');
      pass.drawIndexed(mesh.indexCount);
    } else {
      pass.draw(mesh.vertexCount);
    }
  }

  private draw(): void {
    if (!this.project) return;
    const w = this.canvas.width, h = this.canvas.height;
    if (!w || !h) return;
    const eye = this.eyePos();
    const aspect = w / h;
    const proj = m4Perspective((55 * Math.PI) / 180, aspect, 0.1, 1000);
    const view = m4LookAt(eye, this.camera.target, [0, 1, 0]);
    const viewProj = m4Multiply(proj, view);
    const cam = new Float32Array(new ArrayBuffer(80));
    cam.set(viewProj, 0);
    cam.set([eye[0], eye[1], eye[2], this.frame++], 16);
    this.device.queue.writeBuffer(this.camBuffer, 0, cam);

    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.context.getCurrentTexture().createView(),
        clearValue: { r: 0.86, g: 0.9, b: 0.95, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
      depthStencilAttachment: {
        view: this.ensureDepth(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    pass.setPipeline(this.pipeline);

    // 地面网格参考面
    this.drawUniform(
      m4Multiply(m4Translation(0, -0.02, 0), m4Scale(160, 1, 160)),
      [0.78, 0.82, 0.72], 1, [0, 0, 0, 0], [0, -1, 0, 0],
    );
    this.drawMesh(pass, this.meshFromDataCached('ground', this.cubeData));

    // 不透明体块
    for (const mass of this.project.masses) {
      this.drawUniform(m4Identity(), [0.62, 0.6, 0.58], 1, [0, 0, 0, 0], [0, -1, 0, 0]);
      this.drawMesh(pass, this.massMesh(mass));
    }

    // 环境
    for (const e of this.project.environment) this.drawEnv(pass, e);

    // 玻璃面板
    for (const p of this.project.panels) this.drawPanel(pass, p);

    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  private meshFromDataCached(key: string, data: Float32Array): GpuMesh {
    const cached = this.meshCache.get(key);
    if (cached) return cached;
    const mesh = this.meshFromData(data);
    this.meshCache.set(key, mesh);
    return mesh;
  }

  private drawEnv(pass: GPURenderPassEncoder, e: EnvElement): void {
    if (e.kind === 'tree') {
      // 树干
      const trunk = m4Multiply(m4Translation(e.position[0], e.height * 0.25, e.position[2]), m4Scale(0.35, e.height * 0.5, 0.35));
      this.drawUniform(trunk, [0.45, 0.3, 0.18], 1, [1, 0, 0, 0], [0, -1, 0, 0]);
      this.drawMesh(pass, this.meshFromDataCached('cube', this.cubeData));
      // 树冠
      const cy = e.position[1] + e.height * 0.65;
      const crown = m4Multiply(m4Translation(e.position[0], cy, e.position[2]), m4Scale(e.radius, e.radius * 0.9, e.radius));
      this.drawUniform(crown, [0.2, 0.55, 0.22], 1, [1, 0, 0, 0], [0, -1, 0, 0]);
      this.drawMesh(pass, this.meshFromDataCached('sphere', this.sphereData));
    } else if (e.kind === 'shrub') {
      const m = m4Multiply(m4Translation(e.position[0], e.height * 0.4, e.position[2]), m4Scale(e.radius, e.height * 0.8, e.radius));
      this.drawUniform(m, [0.3, 0.6, 0.25], 1, [1, 0, 0, 0], [0, -1, 0, 0]);
      this.drawMesh(pass, this.meshFromDataCached('sphere', this.sphereData));
    } else {
      const he = e.halfExtents ?? [e.radius, 0.15, e.radius];
      const m = m4Multiply(
        m4Translation(e.position[0], e.position[1] + 0.05, e.position[2]),
        m4Multiply(m4RotationY((e.rotationY ?? 0) * Math.PI / 180), m4Scale(he[0] * 2, 0.2, he[2] * 2)),
      );
      this.drawUniform(m, [0.18, 0.42, 0.6], 2, [1, 0, 0, 0], [0, -1, 0, 0]); // alpha=2 标记水面
      this.drawMesh(pass, this.meshFromDataCached('cube', this.cubeData));
    }
  }

  private drawPanel(pass: GPURenderPassEncoder, p: GlassPanel): void {
    const project = this.project!;
    const glass = project.glassLibrary.find((g) => g.id === p.glassId);
    const model = m4Panel(p.center, p.normal, p.width, p.height);
    const tint: Vec3 = glass ? glass.tint : [0.7, 0.8, 0.85];
    const r = this.heat.results?.get(p.id)?.fresnelR ?? glass?.reflectance ?? 0.1;
    const result = this.heat.results?.get(p.id);
    let heatVal = -1;
    if (this.heat.enabled && result) heatVal = result.riskScore / 100;
    const patternType = this.heat.showPattern && glass ? patternCode(glass.pattern) : 0;
    const spacingM = (glass?.patternSpacing ?? 0) / 1000;
    const selected = this.selectedPanelId === p.id;
    const alpha = selected ? 0.85 : 0.55;
    this.drawUniform(
      model, tint, alpha,
      [2, r, patternType, spacingM],
      [glass?.patternCoverage ?? 0, heatVal, selected ? 1 : 0, 0],
    );
    this.drawMesh(pass, this.quadMesh);
    if (selected) {
      // 选中描边:略放大的线框感(再画一圈暗色 quad)
      const big = m4Panel(
        [p.center[0] + p.normal[0] * 0.02, p.center[1] + p.normal[1] * 0.02, p.center[2] + p.normal[2] * 0.02],
        p.normal, p.width * 1.04, p.height * 1.04,
      );
      this.drawUniform(big, [1, 0.85, 0.2], 0.9, [2, 1, 0, 0], [0, -1, 0, 0]);
      this.drawMesh(pass, this.quadMesh);
    }
  }

  /** 当前帧画布(报告导出时用 toDataURL 抓图) */
  snapshot(): HTMLCanvasElement {
    return this.canvas;
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.meshCache.forEach((m) => m.vertexBuffer.destroy());
    this.quadMesh.vertexBuffer.destroy();
    this.camBuffer.destroy();
    this.drawBuffer.destroy();
  }
}

function patternCode(p: GlassType['pattern']): number {
  switch (p) {
    case 'dots': return 1;
    case 'stripes-vertical': return 2;
    case 'stripes-horizontal': return 3;
    default: return 0;
  }
}

// ---------- 射线-面板求交 ----------
function rayPanel(o: Vec3, d: Vec3, p: GlassPanel): number | null {
  const { localX, localY } = panelBasis(p.normal);
  const denom = dot3(d, p.normal);
  if (Math.abs(denom) < 1e-6) return null;
  const t = dot3(sub3(p.center, o), p.normal) / denom;
  if (t < 0) return null;
  const hit: Vec3 = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
  const rel = sub3(hit, p.center);
  const lx = dot3(rel, localX), ly = dot3(rel, localY);
  if (Math.abs(lx) <= p.width / 2 && Math.abs(ly) <= p.height / 2) return t;
  return null;
}

function dot3(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function sub3(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function norm3(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

function apply4(m: Mat4, v: number[]): number[] {
  return [
    m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12] * v[3],
    m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13] * v[3],
    m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14] * v[3],
    m[3] * v[0] + m[7] * v[1] + m[11] * v[2] + m[15] * v[3],
  ];
}

function invert4(m: Mat4): Mat4 {
  const out = new Float32Array(16);
  const a = [...m];
  for (let i = 0; i < 4; i++) {
    out[i * 4 + i] = 1;
  }
  // 高斯消元
  const mat = a.map((v, idx) => (idx % 5 === 0 ? v : v));
  const aug: number[][] = [];
  for (let r = 0; r < 4; r++) {
    aug.push([a[r], a[r + 4], a[r + 8], a[r + 12], out[r], out[r + 4], out[r + 8], out[r + 12]]);
  }
  for (let col = 0; col < 4; col++) {
    let piv = col;
    for (let r = col + 1; r < 4; r++) if (Math.abs(aug[r][col]) > Math.abs(aug[piv][col])) piv = r;
    [aug[col], aug[piv]] = [aug[piv], aug[col]];
    const div = aug[col][col] || 1e-12;
    for (let k = 0; k < 8; k++) aug[col][k] /= div;
    for (let r = 0; r < 4; r++) {
      if (r === col) continue;
      const f = aug[r][col];
      for (let k = 0; k < 8; k++) aug[r][k] -= f * aug[col][k];
    }
  }
  const res = new Float32Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) res[c * 4 + r] = aug[r][c + 4];
  void mat;
  return res;
}
