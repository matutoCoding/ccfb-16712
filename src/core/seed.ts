// 种子数据: 默认玻璃库 + 两个测试项目(临湖办公楼 / 玻璃连廊商场)
import type {
  AppSettings,
  BirdParams,
  BoxProxy,
  GlassMaterial,
  GlassPanel,
  MeshData,
  Project,
  TreeModel,
  Vec3,
  WaterBody,
} from '../types';
import { orientationOf, quadNormal, uid } from './math';
import { iorFromR0 } from './fresnel';
import { DEFAULT_WEIGHTS } from './risk';

export const DEFAULT_SETTINGS: AppSettings = {
  weights: { ...DEFAULT_WEIGHTS },
  heatmapMode: 'risk',
  autoSave: true,
  defaultFloorHeight: 3.6,
};

export const DEFAULT_BIRD: BirdParams = {
  flightHeight: 15,
  direction: 90,
  distance: 60,
};

export function defaultMaterials(): GlassMaterial[] {
  return [
    {
      id: 'mat_clear',
      name: '普通透明浮法玻璃',
      normalReflectance: 0.04,
      transmittance: 0.88,
      ior: 1.52,
      coatingColor: '#dfeaf0',
      coatingTint: 0.05,
      pattern: 'none',
      patternSpacing: 0,
      patternCoverage: 0,
      birdSafe: false,
      note: '常规幕墙, 法向反射率约4%',
    },
    {
      id: 'mat_lowe_mid',
      name: '中反射Low-E玻璃',
      normalReflectance: 0.18,
      transmittance: 0.7,
      ior: iorFromR0(0.18),
      coatingColor: '#a9c4d4',
      coatingTint: 0.25,
      pattern: 'none',
      patternSpacing: 0,
      patternCoverage: 0,
      birdSafe: false,
      note: '节能镀膜, 反射天空明显',
    },
    {
      id: 'mat_lowe_high',
      name: '高反射Low-E镀膜玻璃',
      normalReflectance: 0.35,
      transmittance: 0.55,
      ior: iorFromR0(0.35),
      coatingColor: '#7fa6bd',
      coatingTint: 0.4,
      pattern: 'none',
      patternSpacing: 0,
      patternCoverage: 0,
      birdSafe: false,
      note: '镜面幕墙, 鸟撞高风险材料',
    },
    {
      id: 'mat_ultra_clear',
      name: '超白高透玻璃',
      normalReflectance: 0.07,
      transmittance: 0.92,
      ior: 1.52,
      coatingColor: '#eef4f7',
      coatingTint: 0.03,
      pattern: 'none',
      patternSpacing: 0,
      patternCoverage: 0,
      birdSafe: false,
      note: '高透射, 连廊处易造成看穿错觉',
    },
    {
      id: 'mat_bird_dots',
      name: '防鸟点阵玻璃(90mm)',
      normalReflectance: 0.12,
      transmittance: 0.65,
      ior: 1.52,
      coatingColor: '#22282c',
      coatingTint: 0.6,
      pattern: 'dots',
      patternSpacing: 90,
      patternCoverage: 0.18,
      birdSafe: true,
      note: '点阵中心距90mm, 符合2英寸规则',
    },
    {
      id: 'mat_bird_stripes',
      name: '防鸟条纹玻璃(100mm)',
      normalReflectance: 0.1,
      transmittance: 0.62,
      ior: 1.52,
      coatingColor: '#2a2f33',
      coatingTint: 0.6,
      pattern: 'stripes',
      patternSpacing: 100,
      patternCoverage: 0.22,
      birdSafe: true,
      note: '竖向条纹间距100mm',
    },
  ];
}

type Side = 'south' | 'north' | 'east' | 'west';

interface FacadeOptions {
  cx?: number;
  cz?: number;
  y0?: number;
  floorHeight?: number;
  cornerBays?: number; // 两端标记为转角玻璃的跨数
}

/** 沿矩形体块某一面生成玻璃面板网格 */
export function buildFacade(
  side: Side,
  length: number,
  floors: number,
  bays: number,
  materialId: string,
  opts: FacadeOptions = {},
): GlassPanel[] {
  const cx = opts.cx ?? 0;
  const cz = opts.cz ?? 0;
  const y0 = opts.y0 ?? 0;
  const fh = opts.floorHeight ?? 3.6;
  const cornerBays = opts.cornerBays ?? 1;
  const panels: GlassPanel[] = [];
  const bayW = length / bays;

  for (let f = 0; f < floors; f++) {
    for (let b = 0; b < bays; b++) {
      const t0 = -length / 2 + b * bayW;
      const t1 = t0 + bayW;
      const ya = y0 + f * fh;
      const yb = ya + fh;
      let pts: [Vec3, Vec3, Vec3, Vec3];
      switch (side) {
        case 'south': // 法线 +Z
          pts = [
            [cx + t0, ya, cz], [cx + t1, ya, cz], [cx + t1, yb, cz], [cx + t0, yb, cz],
          ];
          break;
        case 'north': // 法线 -Z
          pts = [
            [cx + t1, ya, cz], [cx + t0, ya, cz], [cx + t0, yb, cz], [cx + t1, yb, cz],
          ];
          break;
        case 'east': // 法线 +X, t 沿 Z
          pts = [
            [cx, ya, cz + t0], [cx, ya, cz + t1], [cx, yb, cz + t1], [cx, yb, cz + t0],
          ];
          break;
        default: {
          // west 法线 -X
          pts = [
            [cx, ya, cz + t1], [cx, ya, cz + t0], [cx, yb, cz + t0], [cx, yb, cz + t1],
          ];
          break;
        }
      }
      const normal = quadNormal(pts);
      panels.push({
        id: uid('pnl'),
        name: `${sideLabel(side)} ${f + 1}层-${b + 1}`,
        materialId,
        points: pts,
        normal,
        floor: f + 1,
        orientation: orientationOf(normal),
        isCorner: b < cornerBays || b >= bays - cornerBays,
        isCorridor: false,
      });
    }
  }
  return panels;
}

function sideLabel(s: Side): string {
  return { south: '南立面', north: '北立面', east: '东立面', west: '西立面' }[s];
}

function boxMesh(boxes: BoxProxy[]): MeshData {
  return { positions: [], normals: [], indices: [], boxes };
}

function tree(id: number, x: number, z: number, r = 3.5, h = 9): TreeModel {
  const trunk = 2.5;
  return {
    id: `tree_${id}`,
    name: `乔木${id}`,
    position: [x, trunk + (h - trunk) / 2, z],
    radius: r,
    height: h,
    trunkHeight: trunk,
  };
}

/** 项目一: 临湖办公楼 */
export function seedOfficeProject(): Project {
  const L = 40,
    D = 22,
    floors = 14,
    fh = 3.6;
  const panels = [
    ...buildFacade('south', L, floors, 10, 'mat_lowe_high', { floorHeight: fh }),
    ...buildFacade('west', D, floors, 5, 'mat_lowe_high', { floorHeight: fh }),
    ...buildFacade('east', D, floors, 5, 'mat_lowe_mid', { floorHeight: fh }),
    ...buildFacade('north', L, floors, 10, 'mat_clear', { floorHeight: fh }),
  ];
  // 体块代理退入幕墙内侧 1.2m, 避免外立面反射射线自相交
  const inset = 1.2;
  const core: BoxProxy = { min: [-L / 2 + inset, 0, -D / 2 + inset], max: [L / 2 - inset, floors * fh - 0.2, D / 2 - inset] };

  // 湖在南侧, 树在建筑与湖之间及东西两侧
  const trees: TreeModel[] = [];
  let tid = 1;
  for (let x = -36; x <= 36; x += 8) trees.push(tree(tid++, x, 24));
  for (let x = -30; x <= 30; x += 10) trees.push(tree(tid++, x, 38));
  for (let z = -10; z <= 12; z += 9) {
    trees.push(tree(tid++, -28, z));
    trees.push(tree(tid++, 28, z));
  }
  const waters: WaterBody[] = [
    { id: 'water_lake', name: '镜湖', center: [0, -0.3, 75], size: [140, 0.6, 50] },
  ];

  return {
    schemaVersion: 1,
    meta: {
      id: uid('prj'),
      name: '临湖办公楼(示例)',
      location: '滨湖新区 湖畔路88号',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      description: '14层玻璃幕墙办公楼, 南/西立面为高反射Low-E玻璃, 南侧临湖且有乔木带, 鸟撞高风险场景。',
    },
    bird: { ...DEFAULT_BIRD, flightHeight: 12, direction: 270, distance: 60 },
    settings: structuredClone(DEFAULT_SETTINGS),
    materials: defaultMaterials(),
    panels,
    trees,
    waters,
    mesh: boxMesh([core]),
  };
}

/** 项目二: 带玻璃连廊的商场 */
export function seedMallProject(): Project {
  const fh = 5.4;
  const panels = [
    ...buildFacade('south', 50, 3, 12, 'mat_lowe_mid', { cx: -15, cz: 0, floorHeight: fh }),
    ...buildFacade('north', 50, 3, 12, 'mat_clear', { cx: -15, cz: 0, floorHeight: fh }),
    ...buildFacade('east', 30, 3, 7, 'mat_ultra_clear', { cx: 10, cz: 0, floorHeight: fh }),
    ...buildFacade('west', 30, 3, 7, 'mat_lowe_mid', { cx: -40, cz: 0, floorHeight: fh }),
    ...buildFacade('south', 30, 3, 7, 'mat_lowe_mid', { cx: -15, cz: 0, floorHeight: fh }),
  ];

  // 玻璃连廊: 连接主楼(x=-40..10)与附楼, 沿 +X 方向, 架空 8~11.6m
  const corridor = buildCorridor(
    { x0: 10, x1: 28, z: 0, y0: 8, y1: 11.6, width: 6 },
    'mat_ultra_clear',
  );
  panels.push(...corridor.south, ...corridor.north, ...corridor.top);

  const mainBox: BoxProxy = { min: [-38.8, 0, -13.8], max: [8.8, 3 * fh - 0.2, 13.8] };
  const annexBox: BoxProxy = { min: [29.2, 0, -10.8], max: [46.8, 2 * 5 - 0.2, 10.8] };

  const trees: TreeModel[] = [];
  let tid = 1;
  for (let x = -45; x <= 5; x += 10) trees.push(tree(tid++, x, 24, 3, 8));
  for (let x = 24; x <= 52; x += 9) trees.push(tree(tid++, x, 20, 3, 8));
  for (let z = -20; z <= 10; z += 10) trees.push(tree(tid++, 55, z, 3.2, 8.5));
  trees.push(tree(tid++, -48, -22), tree(tid++, 18, -20));

  return {
    schemaVersion: 1,
    meta: {
      id: uid('prj'),
      name: '玻璃连廊商场(示例)',
      location: '城东商圈 天街路1号',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      description: '三层商场含架空全玻璃连廊, 连廊与转角可看穿区域为鸟撞致命点, 周边乔木密集。',
    },
    bird: { ...DEFAULT_BIRD, flightHeight: 10, direction: 180, distance: 70 },
    settings: structuredClone(DEFAULT_SETTINGS),
    materials: defaultMaterials(),
    panels,
    trees,
    waters: [],
    mesh: boxMesh([mainBox, annexBox]),
  };
}

interface CorridorGeom {
  x0: number;
  x1: number;
  z: number;
  y0: number;
  y1: number;
  width: number;
}

function buildCorridor(g: CorridorGeom, materialId: string) {
  const south: GlassPanel[] = [];
  const north: GlassPanel[] = [];
  const top: GlassPanel[] = [];
  const seg = 4;
  const segLen = (g.x1 - g.x0) / seg;
  const zS = g.z + g.width / 2;
  const zN = g.z - g.width / 2;
  for (let i = 0; i < seg; i++) {
    const x0 = g.x0 + i * segLen;
    const x1 = x0 + segLen;
    const sPts: [Vec3, Vec3, Vec3, Vec3] = [
      [x0, g.y0, zS], [x1, g.y0, zS], [x1, g.y1, zS], [x0, g.y1, zS],
    ];
    const nPts: [Vec3, Vec3, Vec3, Vec3] = [
      [x1, g.y0, zN], [x0, g.y0, zN], [x0, g.y1, zN], [x1, g.y1, zN],
    ];
    const tPts: [Vec3, Vec3, Vec3, Vec3] = [
      [x0, g.y1, zN], [x1, g.y1, zN], [x1, g.y1, zS], [x0, g.y1, zS],
    ];
    for (const [pts, list, side] of [
      [sPts, south, '南'],
      [nPts, north, '北'],
      [tPts, top, '顶'],
    ] as const) {
      const normal = quadNormal(pts);
      list.push({
        id: uid('pnl'),
        name: `玻璃连廊${side}-${i + 1}`,
        materialId,
        points: pts,
        normal,
        floor: 3,
        orientation: orientationOf(normal),
        isCorner: false,
        isCorridor: true,
      });
    }
  }
  return { south, north, top };
}

export function blankProject(name: string): Project {
  return {
    schemaVersion: 1,
    meta: {
      id: uid('prj'),
      name,
      location: '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
    bird: { ...DEFAULT_BIRD },
    settings: structuredClone(DEFAULT_SETTINGS),
    materials: defaultMaterials(),
    panels: [],
    trees: [],
    waters: [],
    mesh: null,
  };
}
