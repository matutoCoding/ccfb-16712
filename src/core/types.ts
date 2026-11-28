// 领域数据模型 —— 所有持久化到 IndexedDB 的结构
// 单位:距离/尺寸 = 米;角度 = 度;颜色 = 线性 RGB [0,1]

export type Vec3 = [number, number, number];

/** 玻璃图案类型(防鸟撞条纹/点阵) */
export type PatternType = 'none' | 'dots' | 'stripes-vertical' | 'stripes-horizontal';

/** 玻璃类型库条目 */
export interface GlassType {
  id: string;
  name: string;
  /** 基础(法向入射)镜面反射率 R0, 0~1 */
  reflectance: number;
  /** 法向入射透射率 T0, 0~1 */
  transmittance: number;
  /** 折射率(空气侧取 1.0) */
  ior: number;
  /** 镀膜颜色(线性 rgb) */
  tint: Vec3;
  pattern: PatternType;
  /** 图案间距 mm(鸟类友好一般要求 ≤ 50mm 或 ≤100mm,见设置页阈值) */
  patternSpacing: number;
  /** 图案覆盖率 0~1(点/条纹占面积比) */
  patternCoverage: number;
  builtin?: boolean;
}

/** 玻璃面板(每一块幕墙分格) */
export interface GlassPanel {
  id: string;
  /** 面板中心(世界坐标,米) */
  center: Vec3;
  /** 外法线(单位向量,指向室外) */
  normal: Vec3;
  /** 面板宽(沿 localX)、高(沿 localY),米 */
  width: number;
  height: number;
  /** 引用 GlassType.id */
  glassId: string;
  /** 所属立面朝向(度,0=北,顺时针) */
  facadeAzimuth: number;
  /** 楼层(1 起) */
  floor: number;
  /** 分析时标记:转角/可看穿位置 */
  seeThrough?: boolean;
  seeThroughReason?: string;
  /** 措施方案:拟更换的玻璃类型 id(空 = 不更换) */
  retrofitGlassId?: string;
}

/** 不透明建筑体块(OBJ 导入或程序生成) */
export interface BuildingMass {
  id: string;
  name: string;
  /** 三角形顶点,扁平 xyz */
  positions: number[];
  /** 每个三角形的法线(扁平),用于拾取 */
  normals: number[];
}

export type EnvKind = 'tree' | 'water' | 'shrub';

/** 环境简模实例 */
export interface EnvElement {
  id: string;
  kind: EnvKind;
  position: Vec3;
  /** 树冠/水体半径(米),水体用矩形时取外接半径 */
  radius: number;
  /** 高度(树高/灌木高),水体忽略 */
  height: number;
  /** 水体专用:矩形半边长(x,z);树忽略 */
  halfExtents?: Vec3;
  rotationY?: number;
}

/** 反射分析参数 */
export interface AnalysisConfig {
  /** 鸟飞行高度(米) */
  flightHeight: number;
  /** 鸟飞行方向(度,0=北,顺时针;鸟的前进方向) */
  flightAzimuth: number;
  /** 环境反射光线最大追踪距离(米) */
  rayDistance: number;
  /** 统计时纳入的飞行方向扇形半角(度),以 flightAzimuth 为中心 */
  sweepHalfAngle: number;
  /** 方向采样数(扇形内均分) */
  sweepSamples: number;
}

/** 单块面板、单个方向的分析结果 */
export interface PanelResult {
  panelId: string;
  /** 平均入射角(度) */
  incidenceDeg: number;
  /** 菲涅尔反射率(角度相关,0~1) */
  fresnelR: number;
  /** 反射光线命中环境类型 */
  reflectedTarget: 'tree' | 'water' | 'sky' | 'ground' | 'none';
  /** 鸟视角分类 */
  viewClass: 'reflective' | 'transparent' | 'visible-glass';
  /** 到最近绿化(树/灌木)的水平距离(米) */
  nearestGreenDistance: number;
  /** 风险原始分 0~100 */
  riskScore: number;
  riskLevel: 'low' | 'medium' | 'high';
}

/** 项目级分析结果 */
export interface AnalysisResult {
  config: AnalysisConfig;
  panels: PanelResult[];
  /** 汇总 */
  summary: RiskSummary;
  /** 改造后结果(措施方案页生成) */
  retrofitPanels?: PanelResult[];
  retrofitSummary?: RiskSummary;
  analyzedAt: string;
  /** 计算后端:webgpu 或 cpu */
  backend: 'webgpu' | 'cpu';
}

export interface RiskSummary {
  panelCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  seeThroughCount: number;
  avgScore: number;
  maxScore: number;
  /** 玻璃总面积(平方米) */
  totalArea: number;
  highRiskArea: number;
  /** 改造后 */
  retrofitAvgScore?: number;
  retrofitHighCount?: number;
  retrofitArea?: number;
}

/** 风险权重(设置页可调) */
export interface RiskWeights {
  reflection: number;
  greenDistance: number;
  floor: number;
  seeThrough: number;
  /** 高风险阈值 / 中风险阈值 */
  highThreshold: number;
  mediumThreshold: number;
  /** 低楼层截止(超过该层按楼层因子计) */
  floorCutoff: number;
  /** 绿化近距离参考(米,小于它绿化因子趋近满分) */
  greenNear: number;
  /** 绿化远距离参考(米,大于它绿化因子归零) */
  greenFar: number;
}

export interface ProjectSettings {
  weights: RiskWeights;
  /** 鸟类友好图案最大允许间距(mm) */
  birdSafeSpacing: number;
  /** 转角判定:相邻面板法线夹角阈值(度) */
  cornerAngleDeg: number;
  /** 连廊/可看穿:成对反向玻璃的最大净距(米),需小于建筑进深 */
  seeThroughDistance: number;
  /** 连廊判定的横向错位上限系数(×面板宽度) */
  seeThroughLateralFactor: number;
}

export interface ProjectMeta {
  id: string;
  name: string;
  location: string;
  createdAt: string;
  updatedAt: string;
  thumbnail?: string;
}

export interface Project {
  meta: ProjectMeta;
  settings: ProjectSettings;
  glassLibrary: GlassType[];
  masses: BuildingMass[];
  panels: GlassPanel[];
  environment: EnvElement[];
  analysisConfig: AnalysisConfig;
  result?: AnalysisResult;
  schemaVersion: number;
}

/** 导出文件格式 */
export interface ProjectExport {
  format: 'bird-glass-assess';
  schemaVersion: number;
  exportedAt: string;
  project: Project;
}
