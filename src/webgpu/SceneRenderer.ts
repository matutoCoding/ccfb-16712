// 场景渲染器: 实体 cuboid 实例化 + 玻璃面板实例化 + 水面, 深度缓冲与透明排序
import type { Project, Vec3 } from '../types';
import { OrbitCamera } from './camera';
import { GpuEngine, hexToRgb } from './GpuEngine';
import { OPAQUE_WGSL, PANEL_WGSL, WATER_WGSL } from './shaders/render.wgsl';

export type PanelViewMode = 'risk' | 'reflection' | 'glass' | 'content';
const MODE_INDEX: Record<PanelViewMode, number> = {
  risk: 0,
  reflection: 1,
  glass: 2,
  content: 3,
};

interface Cuboid {
  center: Vec3;
  half: Vec3;
  color: [number, number, number];
}

const CUBOID_FLOATS = 12;
const WATER_INST_FLOATS = 12;
const CAMERA_FLOATS = 28; // WGSL Camera: viewProj(mat4=16) + camPos + sunDir + mode 三个 vec4 = 28 f32 = 112B

export class SceneRenderer {
  private engine: GpuEngine;
  private camera: OrbitCamera;
  private opaquePipeline: GPURenderPipeline;
  private panelPipeline: GPURenderPipeline;
  private waterPipeline: GPURenderPipeline;
  private depthView: GPUTextureView | null = null;
  private depthTex: GPUTexture | null = null;
  private cuboidBuf: GPUBuffer | null = null;
  private waterBuf: GPUBuffer | null = null;
  private cameraBuf: GPUBuffer;
  private cuboidCount = 0;
  private waterCount = 0;
  mode: PanelViewMode = 'risk';
  showBird = true;
  private offscreenColor: GPUTexture | null = null;
  private offscreenDepth: GPUTexture | null = null;
  private offscreenW = 0;
  private offscreenH = 0;

  constructor(engine: GpuEngine, camera: OrbitCamera) {
    this.engine = engine;
    this.camera = camera;
    const device = engine.device;
    const format = engine.format;

    const depthFormat = 'depth24plus';
    const opaqueModule = device.createShaderModule({ code: OPAQUE_WGSL });
    this.opaquePipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: opaqueModule, entryPoint: 'vs_main' },
      fragment: { module: opaqueModule, entryPoint: 'fs_main', targets: [{ format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: depthFormat, depthWriteEnabled: true, depthCompare: 'less' },
    });

    const panelModule = device.createShaderModule({ code: PANEL_WGSL });
    this.panelPipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: panelModule, entryPoint: 'vs_main' },
      fragment: {
        module: panelModule,
        entryPoint: 'fs_main',
        targets: [
          {
            format,
            blend: {
              color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: 'less' },
    });

    const waterModule = device.createShaderModule({ code: WATER_WGSL });
    this.waterPipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: waterModule, entryPoint: 'vs_main' },
      fragment: {
        module: waterModule,
        entryPoint: 'fs_main',
        targets: [
          {
            format,
            blend: {
              color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
      depthStencil: { format: depthFormat, depthWriteEnabled: true, depthCompare: 'less' },
    });

    this.cameraBuf = device.createBuffer({ size: CAMERA_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  private ensureDepth(w: number, h: number): void {
    if (this.depthTex && this.depthTex.width === w && this.depthTex.height === h) return;
    this.depthTex?.destroy();
    this.depthTex = this.engine.device.createTexture({
      size: [w, h],
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.depthView = this.depthTex.createView();
  }

  /** 根据项目重建实体实例 buffer(建筑/树/地面) */
  syncInstances(project: Project): void {
    const cuboids: Cuboid[] = [];
    // 地面
    cuboids.push({ center: [0, -0.05, 20], half: [160, 0.05, 160], color: [0.32, 0.4, 0.3] });

    // 建筑 AABB 体块(深灰)
    for (const box of project.mesh?.boxes ?? []) {
      const center: Vec3 = [
        (box.min[0] + box.max[0]) / 2,
        (box.min[1] + box.max[1]) / 2,
        (box.min[2] + box.max[2]) / 2,
      ];
      const half: Vec3 = [
        (box.max[0] - box.min[0]) / 2,
        (box.max[1] - box.min[1]) / 2,
        (box.max[2] - box.min[2]) / 2,
      ];
      cuboids.push({ center, half, color: [0.42, 0.44, 0.48] });
    }

    // 树木: 树干 + 树冠球(用 cuboid 代理, 绿色)
    for (const t of project.trees) {
      cuboids.push({
        center: [t.position[0], t.trunkHeight / 2, t.position[2]],
        half: [0.25, t.trunkHeight / 2, 0.25],
        color: [0.35, 0.22, 0.12],
      });
      const crownCenter: Vec3 = [t.position[0], t.trunkHeight + (t.height - t.trunkHeight) / 2, t.position[2]];
      cuboids.push({
        center: crownCenter,
        half: [t.radius * 0.9, (t.height - t.trunkHeight) / 2, t.radius * 0.9],
        color: [0.18, 0.5, 0.2],
      });
    }

    const data = new Float32Array(Math.max(1, cuboids.length) * CUBOID_FLOATS);
    cuboids.forEach((c, i) => {
      const b = i * CUBOID_FLOATS;
      data.set(c.center, b);
      data.set(c.half, b + 4);
      data[b + 8] = c.color[0];
      data[b + 9] = c.color[1];
      data[b + 10] = c.color[2];
      data[b + 11] = 1;
    });
    this.cuboidBuf?.destroy();
    this.cuboidBuf = this.engine.device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.engine.device.queue.writeBuffer(this.cuboidBuf, 0, data);
    this.cuboidCount = cuboids.length;

    const wd = new Float32Array(Math.max(1, project.waters.length) * WATER_INST_FLOATS);
    project.waters.forEach((w, i) => {
      const b = i * WATER_INST_FLOATS;
      wd.set(w.center, b);
      wd[b + 4] = w.size[0] / 2;
      wd[b + 5] = w.size[1] / 2;
      wd[b + 6] = w.size[2] / 2;
      wd[b + 8] = 0.12;
      wd[b + 9] = 0.38;
      wd[b + 10] = 0.55;
      wd[b + 11] = 1;
    });
    this.waterBuf?.destroy();
    this.waterBuf = this.engine.device.createBuffer({
      size: wd.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.engine.device.queue.writeBuffer(this.waterBuf, 0, wd);
    this.waterCount = project.waters.length;
  }

  private writeCamera(viewProj: Float32Array, camPos: Vec3): void {
    // WGSL Camera 布局: viewProj mat4 占 [0..15], camPos [16..19], sunDir [20..23], mode [24..27]
    const cam = new Float32Array(CAMERA_FLOATS);
    cam.set(viewProj, 0);
    cam.set(camPos, 16);
    cam[20] = 0.4; cam[21] = 0.8; cam[22] = 0.5;
    cam[24] = MODE_INDEX[this.mode];
    this.engine.device.queue.writeBuffer(this.cameraBuf, 0, cam);
  }

  private drawScene(pass: GPURenderPassEncoder): void {
    if (this.cuboidBuf && this.cuboidCount > 0) {
      pass.setPipeline(this.opaquePipeline);
      pass.setBindGroup(0, this.engine.device.createBindGroup({
        layout: this.opaquePipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: this.cameraBuf } }, { binding: 1, resource: { buffer: this.cuboidBuf } }],
      }));
      pass.draw(36, this.cuboidCount);
    }
    if (this.waterBuf && this.waterCount > 0) {
      pass.setPipeline(this.waterPipeline);
      pass.setBindGroup(0, this.engine.device.createBindGroup({
        layout: this.waterPipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: this.cameraBuf } }, { binding: 1, resource: { buffer: this.waterBuf } }],
      }));
      pass.draw(6, this.waterCount);
    }
    const panelBuf = this.engine.getPanelBuffer();
    const matBuf = this.engine.getMaterialBuffer();
    const resultBuf = this.engine.getResultBuffer();
    if (panelBuf && matBuf && resultBuf && this.engine.getPanelCount() > 0) {
      pass.setPipeline(this.panelPipeline);
      pass.setBindGroup(0, this.engine.device.createBindGroup({
        layout: this.panelPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.cameraBuf } },
          { binding: 1, resource: { buffer: panelBuf } },
          { binding: 2, resource: { buffer: matBuf } },
          { binding: 3, resource: { buffer: resultBuf } },
        ],
      }));
      pass.draw(6, this.engine.getPanelCount());
    }
  }

  render(viewProj: Float32Array, camPos: Vec3): void {
    const canvas = this.engine.canvas;
    const w = canvas.width;
    const h = canvas.height;
    if (w === 0 || h === 0) return;
    this.ensureDepth(w, h);
    this.writeCamera(viewProj, camPos);

    const encoder = this.engine.device.createCommandEncoder();
    const frameTex = this.engine.context.getCurrentTexture();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: frameTex.createView(),
          clearValue: { r: 0.09, g: 0.12, b: 0.16, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
      depthStencilAttachment: {
        view: this.depthView!,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    this.drawScene(pass);
    pass.end();
    this.engine.device.queue.submit([encoder.finish()]);
  }

  private ensureOffscreen(w: number, h: number): GPUTextureView {
    if (!this.offscreenColor || this.offscreenW !== w || this.offscreenH !== h) {
      this.offscreenColor?.destroy();
      this.offscreenDepth?.destroy();
      this.offscreenColor = this.engine.device.createTexture({
        size: [w, h], format: this.engine.format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
      this.offscreenDepth = this.engine.device.createTexture({
        size: [w, h], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      this.offscreenW = w; this.offscreenH = h;
    }
    return this.offscreenColor.createView();
  }

  /** 离屏渲染并回读一个像素(RGBA 0..1), 用于无头环境自动化验证 */
  async captureOffscreen(viewProj: Float32Array, camPos: Vec3, px: number, py: number, w = 512, h = 512): Promise<[number, number, number, number]> {
    this.writeCamera(viewProj, camPos);
    const colorView = this.ensureOffscreen(w, h);
    const encoder = this.engine.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: colorView, clearValue: { r: 0.09, g: 0.12, b: 0.16, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
      depthStencilAttachment: { view: this.offscreenDepth!.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    this.drawScene(pass);
    pass.end();
    const bpr = Math.ceil((w * 4) / 256) * 256;
    const read = this.engine.device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    encoder.copyTextureToBuffer(
      { texture: this.offscreenColor!, origin: { x: px, y: py } },
      { buffer: read, bytesPerRow: bpr, rowsPerImage: 1 },
      { width: 1, height: 1, depthOrArrayLayers: 1 },
    );
    this.engine.device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const bytes = new Uint8Array(read.getMappedRange().slice(0, 4));
    const out: [number, number, number, number] = [bytes[2] / 255, bytes[1] / 255, bytes[0] / 255, bytes[3] / 255]; // BGRA->RGBA
    read.unmap(); read.destroy();
    return out;
  }

  getCamera(): OrbitCamera {
    return this.camera;
  }

  debugCounts(): { cuboids: number; waters: number; panels: number } {
    return { cuboids: this.cuboidCount, waters: this.waterCount, panels: this.engine.getPanelCount() };
  }

  destroy(): void {
    this.cuboidBuf?.destroy();
    this.waterBuf?.destroy();
    this.cameraBuf.destroy();
    this.depthTex?.destroy();
  }
}

export { hexToRgb };
