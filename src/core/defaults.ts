// 默认数据:玻璃库、风险权重、程序化建筑/环境生成、两个测试项目
import type {
  AnalysisConfig,
  BuildingMass,
  EnvElement,
  GlassPanel,
  GlassType,
  Project,
  ProjectSettings,
  Vec3,
} from './types';
import { cross, normalize, sub, uid } from './math';
import { markSpecialPanels } from './geometry';

export const DEFAULT_SETTINGS: ProjectSettings = {
  weights: {
    reflection: 0.45,
    greenDistance: 0.25,
    floor: 0.12,
    seeThrough: 0.18,
    highThreshold: 65,
    mediumThreshold: 35,
    floorCutoff: 8,
    greenNear: 5,
    greenFar: 30,
  },
  birdSafeSpacing: 100,
  cornerAngleDeg: 60,
  seeThroughDistance: 8,
  seeThroughLateralFactor: 0.6,
};

export const DEFAULT_ANALYSIS: AnalysisConfig = {
  flightHeight: 12,
  flightAzimuth: 180,
  rayDistance: 120,
  sweepHalfAngle: 45,
  sweepSamples: 9,
};

export function defaultGlassLibrary(): GlassType[] {
  return [
    {
      id: 'glass-clear',
      name: '普通透明单片玻璃',
      reflectance: 0.08,
      transmittance: 0.85,
      ior: 1.52,
      tint: [0.9, 0.95, 1.0],
      pattern: 'none',
      patternSpacing: 0,
      patternCoverage: 0,
      builtin: true,
    },
    {
      id: 'glass-lowe-reflective',
      name: '高反射 Low-E 镀膜玻璃',
      reflectance: 0.32,
      transmittance: 0.42,
      ior: 1.5,
      tint: [0.55, 0.7, 0.75],
      pattern: 'none',
      patternSpacing: 0,
      patternCoverage: 0,
      builtin: true,
    },
    {
      id: 'glass-lowe-mild',
      name: '低反射 Low-E 玻璃',
      reflectance: 0.16,
      transmittance: 0.66,
      ior: 1.5,
      tint: [0.75, 0.85, 0.9],
      pattern: 'none',
      patternSpacing: 0,
      patternCoverage: 0,
      builtin: true,
    },
    {
      id: 'glass-frit-dots-50',
      name: '点阵彩釉玻璃(间距 50mm)',
      reflectance: 0.14,
      transmittance: 0.5,
      ior: 1.52,
      tint: [0.85, 0.88, 0.9],
      pattern: 'dots',
      patternSpacing: 50,
      patternCoverage: 0.35,
      builtin: true,
    },
    {
      id: 'glass-frit-dots-90',
      name: '点阵彩釉玻璃(间距 90mm)',
      reflectance: 0.14,
      transmittance: 0.55,
      ior: 1.52,
      tint: [0.85, 0.88, 0.9],
      pattern: 'dots',
      patternSpacing: 90,
      patternCoverage: 0.28,
      builtin: true,
    },
    {
      id: 'glass-stripes-50',
      name: '条纹玻璃(竖向,间距 50mm)',
      reflectance: 0.13,
      transmittance: 0.48,
      ior: 1.52,
      tint: [0.88, 0.9, 0.92],
      pattern: 'stripes-vertical',
      patternSpacing: 50,
      patternCoverage: 0.4,
      builtin: true,
    },
    {
      id: 'glass-striped-broad',
      name: '条纹玻璃(横向,间距 150mm)',
      reflectance: 0.12,
      transmittance: 0.6,
      ior: 1.52,
      tint: [0.88, 0.9, 0.92],
      pattern: 'stripes-horizontal',
      patternSpacing: 150,
      patternCoverage: 0.3,
      builtin: true,
    },
  ];
}

// ---------- 几何生成 ----------

function boxMesh(name: string, cx: number, cz: number, w: number, d: number, h: number): BuildingMass {
  const x0 = cx - w / 2, x1 = cx + w / 2;
  const z0 = cz - d / 2, z1 = cz + d / 2;
  const y0 = 0, y1 = h;
  const v: Vec3[] = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const faces: [number, number, number][] = [
    [0, 1, 2], [0, 2, 3], // 南(+z 朝 180)
    [5, 4, 7], [5, 7, 6], // 北
    [4, 0, 3], [4, 3, 7], // 西
    [1, 5, 6], [1, 6, 2], // 东
    [3, 2, 6], [3, 6, 7], // 顶
    [4, 5, 1], [4, 1, 0], // 底
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  for (const [ia, ib, ic] of faces) {
    const n = normalize(cross(sub(v[ib], v[ia]), sub(v[ic], v[ia])));
    for (const k of [ia, ib, ic]) {
      positions.push(v[k][0], v[k][1], v[k][2]);
      normals.push(n[0], n[1], n[2]);
    }
  }
  return { id: uid('mass'), name, positions, normals };
}

interface FacadeDef {
  normal: Vec3;
  azimuth: number;
  length: number;
  bays: number;
  /** 立面中心(立面所在平面上) */
  center: Vec3;
  tangent: Vec3;
}

function facadePanels(
  facade: FacadeDef,
  floors: number,
  floorH: number,
  panelH: number,
  glassId: string,
  prefix: string,
): GlassPanel[] {
  const out: GlassPanel[] = [];
  const bayW = facade.length / facade.bays;
  for (let f = 0; f < floors; f++) {
    const y = f * floorH + panelH / 2 + 0.3;
    for (let b = 0; b < facade.bays; b++) {
      const t = -facade.length / 2 + bayW * (b + 0.5);
      const center: Vec3 = [
        facade.center[0] + facade.tangent[0] * t,
        y,
        facade.center[2] + facade.tangent[2] * t,
      ];
      out.push({
        id: `${prefix}-f${f + 1}-b${b + 1}`,
        center,
        normal: [...facade.normal],
        width: bayW * 0.92,
        height: panelH,
        glassId,
        facadeAzimuth: facade.azimuth,
        floor: f + 1,
      });
    }
  }
  return out;
}

const TANGENT_SOUTH: Vec3 = [1, 0, 0];
const TANGENT_NORTH: Vec3 = [-1, 0, 0];
const TANGENT_EAST: Vec3 = [0, 0, 1];
const TANGENT_WEST: Vec3 = [0, 0, -1];

function tree(x: number, z: number, r = 2.2, h = 7): EnvElement {
  return { id: uid('env'), kind: 'tree', position: [x, 0, z], radius: r, height: h };
}
function shrub(x: number, z: number, r = 1.1, h = 1.2): EnvElement {
  return { id: uid('env'), kind: 'shrub', position: [x, 0, z], radius: r, height: h };
}
function water(cx: number, cz: number, hx: number, hz: number, rot = 0): EnvElement {
  return {
    id: uid('env'),
    kind: 'water',
    position: [cx, 0, cz],
    radius: Math.max(hx, hz),
    height: 0,
    halfExtents: [hx, 0.15, hz],
    rotationY: rot,
  };
}

function baseProject(name: string, location: string): Project {
  const now = new Date().toISOString();
  return {
    meta: { id: uid('proj'), name, location, createdAt: now, updatedAt: now },
    settings: structuredClone(DEFAULT_SETTINGS),
    glassLibrary: defaultGlassLibrary(),
    masses: [],
    panels: [],
    environment: [],
    analysisConfig: structuredClone(DEFAULT_ANALYSIS),
    schemaVersion: 1,
  };
}

// ---------- 项目一:临湖办公楼 ----------

export function createOfficeProject(): Project {
  const p = baseProject('临湖办公楼评估项目', '滨湖新区·湖畔路 88 号');
  const W = 36, D = 18, H = 36, floors = 10, floorH = H / floors;
  const panelH = floorH * 0.72;
  p.masses.push(boxMesh('办公楼主体', 0, 0, W, D, H));

  const glassId = 'glass-lowe-reflective';
  const south: FacadeDef = {
    normal: [0, 0, 1], azimuth: 180, length: W, bays: 9,
    center: [0, H / 2, D / 2 + 0.06], tangent: TANGENT_SOUTH,
  };
  const north: FacadeDef = {
    normal: [0, 0, -1], azimuth: 0, length: W, bays: 9,
    center: [0, H / 2, -D / 2 - 0.06], tangent: TANGENT_NORTH,
  };
  const east: FacadeDef = {
    normal: [1, 0, 0], azimuth: 90, length: D, bays: 4,
    center: [W / 2 + 0.06, H / 2, 0], tangent: TANGENT_EAST,
  };
  const west: FacadeDef = {
    normal: [-1, 0, 0], azimuth: 270, length: D, bays: 4,
    center: [-W / 2 - 0.06, H / 2, 0], tangent: TANGENT_WEST,
  };
  p.panels.push(
    ...facadePanels(south, floors, floorH, panelH, glassId, 'S'),
    ...facadePanels(north, floors, floorH, panelH, glassId, 'N'),
    ...facadePanels(east, floors, floorH, panelH, glassId, 'E'),
    ...facadePanels(west, floors, floorH, panelH, glassId, 'W'),
  );

  // 临湖:南侧 18m 起为湖面
  p.environment.push(water(0, 52, 42, 26));
  // 楼与湖之间的行道树:贴近南立面密植,进入低楼层反射光路(高风险)
  for (let i = -4; i <= 4; i++) p.environment.push(tree(i * 4, 11.5, 2.6, 9));
  for (let i = -3; i <= 3; i++) p.environment.push(tree(i * 5, 16, 2.4, 8));
  // 东、北侧绿化
  for (let i = 0; i < 5; i++) {
    p.environment.push(tree(22 + (i % 2) * 3, -10 + i * 6, 2.2, 7));
    p.environment.push(tree(-22, -8 + i * 7, 2.2, 7));
  }
  p.environment.push(shrub(6, 10.5), shrub(-6, 10.5), shrub(12, 11));

  p.analysisConfig.flightHeight = 14;
  p.analysisConfig.flightAzimuth = 180; // 鸟从湖面方向飞来
  markSpecialPanels(p.panels, p.settings);
  return p;
}

// ---------- 项目二:带玻璃连廊的商场 ----------

export function createMallProject(): Project {
  const p = baseProject('玻璃连廊商场评估项目', '城东商圈·连通天街 1 号');
  const WA = 30, DA = 22, HA = 18;
  const WB = 26, DB = 20, HB = 15;
  const gap = 14; // 两楼净距,连廊跨越
  const czA = -gap / 2 - DA / 2;
  const czB = gap / 2 + DB / 2;

  p.masses.push(boxMesh('商场 A 座', 0, czA, WA, DA, HA));
  p.masses.push(boxMesh('商场 B 座', 0, czB, WB, DB, HB));
  // 连廊体块(透明,仅作体量参考)
  p.masses.push(boxMesh('玻璃连廊', 0, 0, 6, gap, 4.2));

  const floorsA = 4, floorHA = HA / floorsA;
  const floorsB = 3, floorHB = HB / floorsB;
  const mild = 'glass-lowe-mild';
  const clear = 'glass-clear';

  const mkFacade = (
    normal: Vec3, azimuth: number, length: number, bays: number,
    center: Vec3, tangent: Vec3,
  ): FacadeDef => ({ normal, azimuth, length, bays, center, tangent });

  // A 座四面
  p.panels.push(
    ...facadePanels(
      mkFacade([0, 0, 1], 180, WA, 8, [0, HA / 2, czA + DA / 2 + 0.06], TANGENT_SOUTH),
      floorsA, floorHA, floorHA * 0.7, mild, 'AS'),
    ...facadePanels(
      mkFacade([0, 0, -1], 0, WA, 8, [0, HA / 2, czA - DA / 2 - 0.06], TANGENT_NORTH),
      floorsA, floorHA, floorHA * 0.7, mild, 'AN'),
    ...facadePanels(
      mkFacade([1, 0, 0], 90, DA, 6, [WA / 2 + 0.06, HA / 2, czA], TANGENT_EAST),
      floorsA, floorHA, floorHA * 0.7, clear, 'AE'),
    ...facadePanels(
      mkFacade([-1, 0, 0], 270, DA, 6, [-WA / 2 - 0.06, HA / 2, czA], TANGENT_WEST),
      floorsA, floorHA, floorHA * 0.7, clear, 'AW'),
  );
  // B 座四面
  p.panels.push(
    ...facadePanels(
      mkFacade([0, 0, 1], 180, WB, 7, [0, HB / 2, czB + DB / 2 + 0.06], TANGENT_SOUTH),
      floorsB, floorHB, floorHB * 0.7, mild, 'BS'),
    ...facadePanels(
      mkFacade([0, 0, -1], 0, WB, 7, [0, HB / 2, czB - DB / 2 - 0.06], TANGENT_NORTH),
      floorsB, floorHB, floorHB * 0.7, mild, 'BN'),
    ...facadePanels(
      mkFacade([1, 0, 0], 90, DB, 5, [WB / 2 + 0.06, HB / 2, czB], TANGENT_EAST),
      floorsB, floorHB, floorHB * 0.7, clear, 'BE'),
    ...facadePanels(
      mkFacade([-1, 0, 0], 270, DB, 5, [-WB / 2 - 0.06, HB / 2, czB], TANGENT_WEST),
      floorsB, floorHB, floorHB * 0.7, clear, 'BW'),
  );

  // 连廊两侧玻璃:法线反向成对,间距 6m → 可看穿
  for (const side of [-1, 1]) {
    const x = side * 3.06;
    const normal: Vec3 = [side, 0, 0];
    for (let k = 0; k < 4; k++) {
      const z = -gap / 2 + (gap / 4) * (k + 0.5);
      p.panels.push({
        id: `BR-s${side}-${k + 1}`,
        center: [x, 3.2, z],
        normal,
        width: gap / 4 - 0.15,
        height: 3.4,
        glassId: clear,
        facadeAzimuth: side > 0 ? 90 : 270,
        floor: 2,
      });
    }
  }
  // 连廊南北端面
  for (const z of [-gap / 2 - 0.06, gap / 2 + 0.06]) {
    p.panels.push({
      id: `BR-end-${z > 0 ? 'S' : 'N'}`,
      center: [0, 3.2, z],
      normal: [0, 0, z > 0 ? 1 : -1],
      width: 5.6,
      height: 3.4,
      glassId: clear,
      facadeAzimuth: z > 0 ? 180 : 0,
      floor: 2,
    });
  }

  // 密集周边绿化(商场常见的中庭绿化/行道树)
  for (let i = -4; i <= 4; i++) {
    p.environment.push(tree(i * 5, 26, 2.3, 7));
    p.environment.push(tree(i * 5, -26, 2.3, 7));
  }
  for (let i = -2; i <= 2; i++) {
    p.environment.push(tree(20, i * 6, 2.1, 6.5));
    p.environment.push(tree(-20, i * 6, 2.1, 6.5));
  }
  // 连廊下方景观水池与灌木
  p.environment.push(water(0, 0, 2.2, 5));
  p.environment.push(shrub(8, 0), shrub(-8, 0), shrub(8, 6), shrub(-8, -6));

  p.analysisConfig.flightHeight = 6;
  p.analysisConfig.flightAzimuth = 90;
  markSpecialPanels(p.panels, p.settings);
  return p;
}
