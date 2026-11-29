// CPU 分析引擎: 与 GPU compute shader 同构的参考实现, 无 WebGPU 环境时回退使用
import type {
  GlassMaterial,
  GlassPanel,
  PanelAnalysis,
  Project,
  ReflectedContent,
  RiskWeights,
  Vec3,
} from '../types';
import { clamp, deg2rad, quadCenter, rayAABB, rayQuad, raySphere, v3, type Ray } from '../core/math';
import { effectiveReflectance, fresnelReflectance } from '../core/fresnel';
import { computeRiskParts, riskLevel } from '../core/risk';

const MAX_SEE_THROUGH = 30;
const NO_HIT = 1e9;

export interface AnalyzeOptions {
  useOverride?: boolean;
}

export function analyzeProject(project: Project, opts: AnalyzeOptions = {}): PanelAnalysis[] {
  const matMap = new Map(project.materials.map((m) => [m.id, m]));
  const { bird, settings } = project;
  const birdDir: Vec3 = [Math.cos(deg2rad(bird.direction)), 0, Math.sin(deg2rad(bird.direction))];

  return project.panels.map((panel) => {
    const material = pickMaterial(panel, matMap, opts.useOverride ?? false);
    const center = quadCenter(panel.points);
    const birdPos: Vec3 = [
      center[0] - birdDir[0] * bird.distance,
      bird.flightHeight,
      center[2] - birdDir[2] * bird.distance,
    ];

    // 鸟→玻璃的入射方向; 外法线朝外, 朝向鸟的面板 cosI = -N·V > 0
    const viewDir = v3.normalize(v3.sub(center, birdPos));
    let cosI = -v3.dot(panel.normal, viewDir);
    const visible = cosI > 0.01;
    if (!visible) cosI = 1; // 背面不可见: 按法向基线评估

    // 反射射线 R = V - 2 (V·N) N; 起点沿外法线外移, 避免建筑自身代理自相交
    const reflectDir = v3.normalize(
      v3.sub(viewDir, v3.scale(panel.normal, 2 * v3.dot(viewDir, panel.normal))),
    );
    const reflectOrigin = v3.add(center, v3.scale(panel.normal, 0.5));
    const reflectRay: Ray = { origin: reflectOrigin, dir: reflectDir };

    // 环境求交: 树 / 水体 / 建筑体块, 取最近
    let content: ReflectedContent = visible ? 'sky' : 'none';
    let contentDistance = NO_HIT;
    for (const tree of project.trees) {
      const t = raySphere(reflectRay, tree.position, tree.radius);
      if (t !== null && t < contentDistance) {
        contentDistance = t;
        content = 'tree';
      }
    }
    for (const w of project.waters) {
      const t = rayAABB(reflectRay, w.center.map((c, i) => c - w.size[i] / 2) as Vec3,
        w.center.map((c, i) => c + w.size[i] / 2) as Vec3);
      if (t !== null && t < contentDistance) {
        contentDistance = t;
        content = 'water';
      }
    }
    if (project.mesh) {
      for (const box of project.mesh.boxes) {
        const t = rayAABB(reflectRay, box.min, box.max);
        if (t !== null && t < contentDistance) {
          contentDistance = t;
          content = 'building';
        }
      }
    }
    if (contentDistance === NO_HIT) contentDistance = -1;

    // 绿化距离: 最近树木水平距离(减去树冠半径)
    let greenDistance = NO_HIT;
    for (const tree of project.trees) {
      const dh = Math.hypot(center[0] - tree.position[0], center[2] - tree.position[2]) - tree.radius;
      greenDistance = Math.min(greenDistance, Math.max(0.5, dh));
    }
    if (greenDistance === NO_HIT) greenDistance = 999;

    // 可看穿: 透射方向命中其他玻璃
    const throughRay: Ray = { origin: v3.add(center, v3.scale(viewDir, 0.15)), dir: viewDir };
    let seeThrough = panel.isCorridor;
    if (!seeThrough) {
      for (const other of project.panels) {
        if (other.id === panel.id) continue;
        const t = rayQuad(throughRay, other.points, MAX_SEE_THROUGH);
        if (t !== null) {
          seeThrough = true;
          break;
        }
      }
    }

    const eta = material.ior;
    const incidenceDeg = (Math.acos(clamp(visible ? -v3.dot(panel.normal, viewDir) : 1, 0, 1)) * 180) / Math.PI;
    const fresnelR = fresnelReflectance(eta, clamp(cosI, 0, 1)); // 纯介质菲涅尔 F(η,θ)
    const effectiveR = effectiveReflectance(material.normalReflectance, eta, clamp(cosI, 0, 1));
    const effectiveT = clamp(material.transmittance * (1 - effectiveR), 0, 1);

    const parts = computeRiskParts(
      {
        effectiveR,
        greenDistance,
        floor: panel.floor,
        seeThrough,
        isCorner: panel.isCorner,
        isCorridor: panel.isCorridor,
      },
      settings.weights,
    );

    return {
      panelId: panel.id,
      incidenceDeg,
      fresnelR,
      effectiveR,
      effectiveT,
      content,
      contentDistance,
      greenDistance,
      seeThrough,
      reflectionRisk: parts.reflectionRisk,
      greeningRisk: parts.greeningRisk,
      floorRisk: parts.floorRisk,
      seeThroughRisk: parts.seeThroughRisk,
      riskScore: parts.score,
      riskLevel: riskLevel(parts.score),
    } satisfies PanelAnalysis;
  });
}

function pickMaterial(
  panel: GlassPanel,
  map: Map<string, GlassMaterial>,
  useOverride: boolean,
): GlassMaterial {
  const id = useOverride && panel.overrideMaterialId ? panel.overrideMaterialId : panel.materialId;
  return map.get(id) ?? map.values().next().value!;
}

export function riskWeightsOf(project: Project): RiskWeights {
  return project.settings.weights;
}
