// 领域模型: 建筑玻璃防鸟撞评估系统的全部持久化数据结构

export type Vec3 = [number, number, number];

export type PatternType = 'none' | 'dots' | 'stripes';

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type ReflectedContent = 'sky' | 'tree' | 'water' | 'building' | 'none';

/** 玻璃材料(玻璃库条目) */
export interface GlassMaterial {
  id: string;
  name: string;
  /** 法向入射角(0°)反射率 R0, 厂家实测值 0..1 */
  normalReflectance: number;
  /** 可见光透射率 0..1 */
  transmittance: number;
  /** 等效折射率, 由 R0 反推: n=(1+√R0)/(1-√R0) */
  ior: number;
  /** 镀膜颜色 hex, 如 #9fb8c8 */
  coatingColor: string;
  /** 镀膜着色强度 0..1 */
  coatingTint: number;
  /** 防鸟撞图案: 无 / 点阵 / 条纹 */
  pattern: PatternType;
  /** 图案间距 mm (点阵中心距或条纹间距), 标准建议点阵≤100mm、条纹≤50mm宽 */
  patternSpacing: number;
  /** 图案覆盖率 0..1 */
  patternCoverage: number;
  /** 是否防鸟玻璃(带图案且间距合规) */
  birdSafe: boolean;
  note?: string;
}

/** 一块玻璃面板(立面四边形) */
export interface GlassPanel {
  id: string;
  name: string;
  materialId: string;
  /** 四个角点(世界坐标, m), 三角形时第 4 点与第 3 点相同 */
  points: [Vec3, Vec3, Vec3, Vec3];
  /** 外法线 */
  normal: Vec3;
  /** 楼层, 1 起 */
  floor: number;
  /** 朝向标签 */
  orientation: string;
  /** 转角玻璃标记 */
  isCorner: boolean;
  /** 连廊/可看穿玻璃标记 */
  isCorridor: boolean;
  /** 措施方案: 替换用的防鸟玻璃材料 id */
  overrideMaterialId?: string;
}

/** 树木简模(树冠球 + 树干) */
export interface TreeModel {
  id: string;
  name: string;
  position: Vec3;
  /** 树冠半径 m */
  radius: number;
  /** 树高 m */
  height: number;
  /** 树干高 m */
  trunkHeight: number;
}

/** 水体简模(矩形) */
export interface WaterBody {
  id: string;
  name: string;
  center: Vec3;
  /** 长宽厚 m */
  size: Vec3;
}

/** 建筑实体代理 AABB(用于反射射线求交) */
export interface BoxProxy {
  min: Vec3;
  max: Vec3;
}

/** OBJ 导入的非玻璃实体网格(可序列化形式) */
export interface MeshData {
  positions: number[];
  normals: number[];
  indices: number[];
  boxes: BoxProxy[];
}

export interface BirdParams {
  /** 飞行高度 m */
  flightHeight: number;
  /** 水平飞行方向角(度), 0 = +X, 逆时针为正 */
  direction: number;
  /** 鸟距建筑的观察/评估距离 m */
  distance: number;
}

export interface RiskWeights {
  reflection: number;
  greening: number;
  floor: number;
  seeThrough: number;
}

export interface AppSettings {
  weights: RiskWeights;
  /** 热力图渲染模式 */
  heatmapMode: 'risk' | 'reflection';
  autoSave: boolean;
  defaultFloorHeight: number;
}

export interface ProjectMeta {
  id: string;
  name: string;
  location: string;
  createdAt: number;
  updatedAt: number;
  description?: string;
}

export interface Project {
  schemaVersion: 1;
  meta: ProjectMeta;
  bird: BirdParams;
  settings: AppSettings;
  materials: GlassMaterial[];
  panels: GlassPanel[];
  trees: TreeModel[];
  waters: WaterBody[];
  mesh: MeshData | null;
}

/** 单块玻璃的 GPU 分析结果(与 WGSL 输出布局对应) */
export interface PanelAnalysis {
  panelId: string;
  /** 入射角(度) */
  incidenceDeg: number;
  /** 菲涅尔原始反射率(纯介质公式) */
  fresnelR: number;
  /** 结合材料 R0 的有效反射率 0..1 */
  effectiveR: number;
  /** 有效透射率 */
  effectiveT: number;
  /** 反射内容 */
  content: ReflectedContent;
  /** 反射内容距离 m */
  contentDistance: number;
  /** 最近绿化距离 m */
  greenDistance: number;
  /** 是否可看穿(透射射线命中另一块玻璃) */
  seeThrough: boolean;
  reflectionRisk: number;
  greeningRisk: number;
  floorRisk: number;
  seeThroughRisk: number;
  /** 综合风险分 0..100 */
  riskScore: number;
  riskLevel: RiskLevel;
}

export interface FresnelSample {
  angleDeg: number;
  cosTheta: number;
  cpu: number;
  gpu: number;
  absError: number;
  relErrorPct: number;
}
