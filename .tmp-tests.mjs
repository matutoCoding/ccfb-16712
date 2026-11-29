// tests/physics.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";

// src/core/math.ts
var v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  normalize(a) {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
};
function quadCenter(p) {
  return [
    (p[0][0] + p[1][0] + p[2][0] + p[3][0]) / 4,
    (p[0][1] + p[1][1] + p[2][1] + p[3][1]) / 4,
    (p[0][2] + p[1][2] + p[2][2] + p[3][2]) / 4
  ];
}
function quadNormal(p) {
  return v3.normalize(v3.cross(v3.sub(p[1], p[0]), v3.sub(p[2], p[0])));
}
function quadArea(p) {
  const tri = (a, b, c) => 0.5 * v3.len(v3.cross(v3.sub(b, a), v3.sub(c, a)));
  return tri(p[0], p[1], p[2]) + tri(p[0], p[2], p[3]);
}
function rayTriangle(r, a, b, c, maxT = Infinity) {
  const eps = 1e-8;
  const e1 = v3.sub(b, a);
  const e2 = v3.sub(c, a);
  const h = v3.cross(r.dir, e2);
  const det = v3.dot(e1, h);
  if (Math.abs(det) < eps) return null;
  const f = 1 / det;
  const s = v3.sub(r.origin, a);
  const u = f * v3.dot(s, h);
  if (u < -eps || u > 1 + eps) return null;
  const q = v3.cross(s, e1);
  const v = f * v3.dot(r.dir, q);
  if (v < -eps || u + v > 1 + eps) return null;
  const t = f * v3.dot(e2, q);
  return t > eps && t < maxT ? t : null;
}
function rayQuad(r, p, maxT = Infinity) {
  const t1 = rayTriangle(r, p[0], p[1], p[2], maxT);
  const t2 = rayTriangle(r, p[0], p[2], p[3], maxT);
  if (t1 === null) return t2;
  if (t2 === null) return t1;
  return Math.min(t1, t2);
}
function raySphere(r, center, radius, maxT = Infinity) {
  const oc = v3.sub(r.origin, center);
  const b = v3.dot(oc, r.dir);
  const c = v3.dot(oc, oc) - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t = -b - sq;
  if (t > 1e-4 && t < maxT) return t;
  const t2 = -b + sq;
  return t2 > 1e-4 && t2 < maxT ? t2 : null;
}
function rayAABB(r, min, max, maxT = Infinity) {
  let tmin = -Infinity;
  let tmax = maxT;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(r.dir[i]) < 1e-10) {
      if (r.origin[i] < min[i] || r.origin[i] > max[i]) return null;
    } else {
      const inv = 1 / r.dir[i];
      let t1 = (min[i] - r.origin[i]) * inv;
      let t2 = (max[i] - r.origin[i]) * inv;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin > 1e-4 ? tmin : null;
}
function clamp(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}
function deg2rad(d) {
  return d * Math.PI / 180;
}
function uid(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
function orientationOf(n) {
  const [x, , z] = n;
  const ang = Math.atan2(z, x) * 180 / Math.PI;
  const a = (ang % 360 + 360) % 360;
  if (a >= 315 || a < 45) return "\u4E1C";
  if (a < 135) return "\u5357";
  if (a < 225) return "\u897F";
  return "\u5317";
}

// src/core/fresnel.ts
function iorFromR0(r0) {
  const s = Math.sqrt(clamp(r0, 1e-4, 0.99));
  return (1 + s) / (1 - s);
}
function fresnelReflectance(eta, cosTheta) {
  const cosi = clamp(cosTheta, 0, 1);
  const sin2i = 1 - cosi * cosi;
  const sin2t = sin2i / (eta * eta);
  const cost = Math.sqrt(Math.max(0, 1 - sin2t));
  const rs = (eta * cosi - cost) / (eta * cosi + cost);
  const rp = (cosi - eta * cost) / (cosi + eta * cost);
  return 0.5 * (rs * rs + rp * rp);
}
function fresnelAtNormal(eta) {
  const r = (eta - 1) / (eta + 1);
  return r * r;
}
function effectiveReflectance(r0Material, eta, cosTheta) {
  const f0 = fresnelAtNormal(eta);
  const f = fresnelReflectance(eta, cosTheta);
  const g = (f - f0) / (1 - f0);
  return clamp(r0Material + (1 - r0Material) * g, 0, 1);
}

// src/core/risk.ts
function reflectionRisk(r) {
  return clamp(r, 0, 1);
}
function greeningRisk(distance) {
  return clamp(1 - (distance - 2) / 48, 0, 1);
}
function floorRisk(floor) {
  if (floor <= 2) return clamp(0.25 + floor * 0.1, 0, 0.45);
  if (floor <= 12) return clamp(0.45 + (floor - 2) * 0.05, 0, 1);
  return clamp(1 - (floor - 12) * 0.04, 0.2, 1);
}
function seeThroughRisk(seeThrough, corner, corridor) {
  let v = 0;
  if (seeThrough) v = 1;
  else if (corridor) v = 0.9;
  else if (corner) v = 0.6;
  return v;
}
function computeRiskParts(inp, w) {
  const reflection = reflectionRisk(inp.effectiveR);
  const greening = greeningRisk(inp.greenDistance);
  const floor = floorRisk(inp.floor);
  const seeThrough = seeThroughRisk(inp.seeThrough, inp.isCorner, inp.isCorridor);
  const totalW = w.reflection + w.greening + w.floor + w.seeThrough || 1;
  const score = (reflection * w.reflection + greening * w.greening + floor * w.floor + seeThrough * w.seeThrough) / totalW * 100;
  return {
    reflectionRisk: reflection,
    greeningRisk: greening,
    floorRisk: floor,
    seeThroughRisk: seeThrough,
    score: clamp(score, 0, 100)
  };
}
function riskLevel(score) {
  if (score >= 75) return "critical";
  if (score >= 55) return "high";
  if (score >= 35) return "medium";
  return "low";
}
var DEFAULT_WEIGHTS = {
  reflection: 0.4,
  greening: 0.25,
  floor: 0.15,
  seeThrough: 0.2
};

// src/cpu/analyzer.ts
var MAX_SEE_THROUGH = 30;
var NO_HIT = 1e9;
function analyzeProject(project, opts = {}) {
  const matMap = new Map(project.materials.map((m) => [m.id, m]));
  const { bird, settings } = project;
  const birdDir = [Math.cos(deg2rad(bird.direction)), 0, Math.sin(deg2rad(bird.direction))];
  return project.panels.map((panel) => {
    const material = pickMaterial(panel, matMap, opts.useOverride ?? false);
    const center = quadCenter(panel.points);
    const birdPos = [
      center[0] - birdDir[0] * bird.distance,
      bird.flightHeight,
      center[2] - birdDir[2] * bird.distance
    ];
    const viewDir = v3.normalize(v3.sub(center, birdPos));
    let cosI = -v3.dot(panel.normal, viewDir);
    const visible = cosI > 0.01;
    if (!visible) cosI = 1;
    const reflectDir = v3.normalize(
      v3.sub(viewDir, v3.scale(panel.normal, 2 * v3.dot(viewDir, panel.normal)))
    );
    const reflectOrigin = v3.add(center, v3.scale(panel.normal, 0.5));
    const reflectRay = { origin: reflectOrigin, dir: reflectDir };
    let content = visible ? "sky" : "none";
    let contentDistance = NO_HIT;
    for (const tree2 of project.trees) {
      const t = raySphere(reflectRay, tree2.position, tree2.radius);
      if (t !== null && t < contentDistance) {
        contentDistance = t;
        content = "tree";
      }
    }
    for (const w of project.waters) {
      const t = rayAABB(
        reflectRay,
        w.center.map((c, i) => c - w.size[i] / 2),
        w.center.map((c, i) => c + w.size[i] / 2)
      );
      if (t !== null && t < contentDistance) {
        contentDistance = t;
        content = "water";
      }
    }
    if (project.mesh) {
      for (const box of project.mesh.boxes) {
        const t = rayAABB(reflectRay, box.min, box.max);
        if (t !== null && t < contentDistance) {
          contentDistance = t;
          content = "building";
        }
      }
    }
    if (contentDistance === NO_HIT) contentDistance = -1;
    let greenDistance = NO_HIT;
    for (const tree2 of project.trees) {
      const dh = Math.hypot(center[0] - tree2.position[0], center[2] - tree2.position[2]) - tree2.radius;
      greenDistance = Math.min(greenDistance, Math.max(0.5, dh));
    }
    if (greenDistance === NO_HIT) greenDistance = 999;
    const throughRay = { origin: v3.add(center, v3.scale(viewDir, 0.15)), dir: viewDir };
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
    const incidenceDeg = Math.acos(clamp(visible ? -v3.dot(panel.normal, viewDir) : 1, 0, 1)) * 180 / Math.PI;
    const fresnelR = fresnelReflectance(eta, clamp(cosI, 0, 1));
    const effectiveR = effectiveReflectance(material.normalReflectance, eta, clamp(cosI, 0, 1));
    const effectiveT = clamp(material.transmittance * (1 - effectiveR), 0, 1);
    const parts = computeRiskParts(
      {
        effectiveR,
        greenDistance,
        floor: panel.floor,
        seeThrough,
        isCorner: panel.isCorner,
        isCorridor: panel.isCorridor
      },
      settings.weights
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
      riskLevel: riskLevel(parts.score)
    };
  });
}
function pickMaterial(panel, map, useOverride) {
  const id = useOverride && panel.overrideMaterialId ? panel.overrideMaterialId : panel.materialId;
  return map.get(id) ?? map.values().next().value;
}

// src/core/seed.ts
var DEFAULT_SETTINGS = {
  weights: { ...DEFAULT_WEIGHTS },
  heatmapMode: "risk",
  autoSave: true,
  defaultFloorHeight: 3.6
};
var DEFAULT_BIRD = {
  flightHeight: 15,
  direction: 90,
  distance: 60
};
function defaultMaterials() {
  return [
    {
      id: "mat_clear",
      name: "\u666E\u901A\u900F\u660E\u6D6E\u6CD5\u73BB\u7483",
      normalReflectance: 0.04,
      transmittance: 0.88,
      ior: 1.52,
      coatingColor: "#dfeaf0",
      coatingTint: 0.05,
      pattern: "none",
      patternSpacing: 0,
      patternCoverage: 0,
      birdSafe: false,
      note: "\u5E38\u89C4\u5E55\u5899, \u6CD5\u5411\u53CD\u5C04\u7387\u7EA64%"
    },
    {
      id: "mat_lowe_mid",
      name: "\u4E2D\u53CD\u5C04Low-E\u73BB\u7483",
      normalReflectance: 0.18,
      transmittance: 0.7,
      ior: iorFromR0(0.18),
      coatingColor: "#a9c4d4",
      coatingTint: 0.25,
      pattern: "none",
      patternSpacing: 0,
      patternCoverage: 0,
      birdSafe: false,
      note: "\u8282\u80FD\u9540\u819C, \u53CD\u5C04\u5929\u7A7A\u660E\u663E"
    },
    {
      id: "mat_lowe_high",
      name: "\u9AD8\u53CD\u5C04Low-E\u9540\u819C\u73BB\u7483",
      normalReflectance: 0.35,
      transmittance: 0.55,
      ior: iorFromR0(0.35),
      coatingColor: "#7fa6bd",
      coatingTint: 0.4,
      pattern: "none",
      patternSpacing: 0,
      patternCoverage: 0,
      birdSafe: false,
      note: "\u955C\u9762\u5E55\u5899, \u9E1F\u649E\u9AD8\u98CE\u9669\u6750\u6599"
    },
    {
      id: "mat_ultra_clear",
      name: "\u8D85\u767D\u9AD8\u900F\u73BB\u7483",
      normalReflectance: 0.07,
      transmittance: 0.92,
      ior: 1.52,
      coatingColor: "#eef4f7",
      coatingTint: 0.03,
      pattern: "none",
      patternSpacing: 0,
      patternCoverage: 0,
      birdSafe: false,
      note: "\u9AD8\u900F\u5C04, \u8FDE\u5ECA\u5904\u6613\u9020\u6210\u770B\u7A7F\u9519\u89C9"
    },
    {
      id: "mat_bird_dots",
      name: "\u9632\u9E1F\u70B9\u9635\u73BB\u7483(90mm)",
      normalReflectance: 0.12,
      transmittance: 0.65,
      ior: 1.52,
      coatingColor: "#22282c",
      coatingTint: 0.6,
      pattern: "dots",
      patternSpacing: 90,
      patternCoverage: 0.18,
      birdSafe: true,
      note: "\u70B9\u9635\u4E2D\u5FC3\u8DDD90mm, \u7B26\u54082\u82F1\u5BF8\u89C4\u5219"
    },
    {
      id: "mat_bird_stripes",
      name: "\u9632\u9E1F\u6761\u7EB9\u73BB\u7483(100mm)",
      normalReflectance: 0.1,
      transmittance: 0.62,
      ior: 1.52,
      coatingColor: "#2a2f33",
      coatingTint: 0.6,
      pattern: "stripes",
      patternSpacing: 100,
      patternCoverage: 0.22,
      birdSafe: true,
      note: "\u7AD6\u5411\u6761\u7EB9\u95F4\u8DDD100mm"
    }
  ];
}
function buildFacade(side, length, floors, bays, materialId, opts = {}) {
  const cx = opts.cx ?? 0;
  const cz = opts.cz ?? 0;
  const y0 = opts.y0 ?? 0;
  const fh = opts.floorHeight ?? 3.6;
  const cornerBays = opts.cornerBays ?? 1;
  const panels = [];
  const bayW = length / bays;
  for (let f = 0; f < floors; f++) {
    for (let b = 0; b < bays; b++) {
      const t0 = -length / 2 + b * bayW;
      const t1 = t0 + bayW;
      const ya = y0 + f * fh;
      const yb = ya + fh;
      let pts;
      switch (side) {
        case "south":
          pts = [
            [cx + t0, ya, cz],
            [cx + t1, ya, cz],
            [cx + t1, yb, cz],
            [cx + t0, yb, cz]
          ];
          break;
        case "north":
          pts = [
            [cx + t1, ya, cz],
            [cx + t0, ya, cz],
            [cx + t0, yb, cz],
            [cx + t1, yb, cz]
          ];
          break;
        case "east":
          pts = [
            [cx, ya, cz + t0],
            [cx, ya, cz + t1],
            [cx, yb, cz + t1],
            [cx, yb, cz + t0]
          ];
          break;
        default: {
          pts = [
            [cx, ya, cz + t1],
            [cx, ya, cz + t0],
            [cx, yb, cz + t0],
            [cx, yb, cz + t1]
          ];
          break;
        }
      }
      const normal = quadNormal(pts);
      panels.push({
        id: uid("pnl"),
        name: `${sideLabel(side)} ${f + 1}\u5C42-${b + 1}`,
        materialId,
        points: pts,
        normal,
        floor: f + 1,
        orientation: orientationOf(normal),
        isCorner: b < cornerBays || b >= bays - cornerBays,
        isCorridor: false
      });
    }
  }
  return panels;
}
function sideLabel(s) {
  return { south: "\u5357\u7ACB\u9762", north: "\u5317\u7ACB\u9762", east: "\u4E1C\u7ACB\u9762", west: "\u897F\u7ACB\u9762" }[s];
}
function boxMesh(boxes) {
  return { positions: [], normals: [], indices: [], boxes };
}
function tree(id, x, z, r = 3.5, h = 9) {
  const trunk = 2.5;
  return {
    id: `tree_${id}`,
    name: `\u4E54\u6728${id}`,
    position: [x, trunk + (h - trunk) / 2, z],
    radius: r,
    height: h,
    trunkHeight: trunk
  };
}
function seedOfficeProject() {
  const L = 40, D = 22, floors = 14, fh = 3.6;
  const panels = [
    ...buildFacade("south", L, floors, 10, "mat_lowe_high", { floorHeight: fh }),
    ...buildFacade("west", D, floors, 5, "mat_lowe_high", { floorHeight: fh }),
    ...buildFacade("east", D, floors, 5, "mat_lowe_mid", { floorHeight: fh }),
    ...buildFacade("north", L, floors, 10, "mat_clear", { floorHeight: fh })
  ];
  const inset = 1.2;
  const core = { min: [-L / 2 + inset, 0, -D / 2 + inset], max: [L / 2 - inset, floors * fh - 0.2, D / 2 - inset] };
  const trees = [];
  let tid = 1;
  for (let x = -36; x <= 36; x += 8) trees.push(tree(tid++, x, 24));
  for (let x = -30; x <= 30; x += 10) trees.push(tree(tid++, x, 38));
  for (let z = -10; z <= 12; z += 9) {
    trees.push(tree(tid++, -28, z));
    trees.push(tree(tid++, 28, z));
  }
  const waters = [
    { id: "water_lake", name: "\u955C\u6E56", center: [0, -0.3, 75], size: [140, 0.6, 50] }
  ];
  return {
    schemaVersion: 1,
    meta: {
      id: uid("prj"),
      name: "\u4E34\u6E56\u529E\u516C\u697C(\u793A\u4F8B)",
      location: "\u6EE8\u6E56\u65B0\u533A \u6E56\u7554\u8DEF88\u53F7",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      description: "14\u5C42\u73BB\u7483\u5E55\u5899\u529E\u516C\u697C, \u5357/\u897F\u7ACB\u9762\u4E3A\u9AD8\u53CD\u5C04Low-E\u73BB\u7483, \u5357\u4FA7\u4E34\u6E56\u4E14\u6709\u4E54\u6728\u5E26, \u9E1F\u649E\u9AD8\u98CE\u9669\u573A\u666F\u3002"
    },
    bird: { ...DEFAULT_BIRD, flightHeight: 12, direction: 270, distance: 60 },
    settings: structuredClone(DEFAULT_SETTINGS),
    materials: defaultMaterials(),
    panels,
    trees,
    waters,
    mesh: boxMesh([core])
  };
}
function seedMallProject() {
  const fh = 5.4;
  const panels = [
    ...buildFacade("south", 50, 3, 12, "mat_lowe_mid", { cx: -15, cz: 0, floorHeight: fh }),
    ...buildFacade("north", 50, 3, 12, "mat_clear", { cx: -15, cz: 0, floorHeight: fh }),
    ...buildFacade("east", 30, 3, 7, "mat_ultra_clear", { cx: 10, cz: 0, floorHeight: fh }),
    ...buildFacade("west", 30, 3, 7, "mat_lowe_mid", { cx: -40, cz: 0, floorHeight: fh }),
    ...buildFacade("south", 30, 3, 7, "mat_lowe_mid", { cx: -15, cz: 0, floorHeight: fh })
  ];
  const corridor = buildCorridor(
    { x0: 10, x1: 28, z: 0, y0: 8, y1: 11.6, width: 6 },
    "mat_ultra_clear"
  );
  panels.push(...corridor.south, ...corridor.north, ...corridor.top);
  const mainBox = { min: [-38.8, 0, -13.8], max: [8.8, 3 * fh - 0.2, 13.8] };
  const annexBox = { min: [29.2, 0, -10.8], max: [46.8, 2 * 5 - 0.2, 10.8] };
  const trees = [];
  let tid = 1;
  for (let x = -45; x <= 5; x += 10) trees.push(tree(tid++, x, 24, 3, 8));
  for (let x = 24; x <= 52; x += 9) trees.push(tree(tid++, x, 20, 3, 8));
  for (let z = -20; z <= 10; z += 10) trees.push(tree(tid++, 55, z, 3.2, 8.5));
  trees.push(tree(tid++, -48, -22), tree(tid++, 18, -20));
  return {
    schemaVersion: 1,
    meta: {
      id: uid("prj"),
      name: "\u73BB\u7483\u8FDE\u5ECA\u5546\u573A(\u793A\u4F8B)",
      location: "\u57CE\u4E1C\u5546\u5708 \u5929\u8857\u8DEF1\u53F7",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      description: "\u4E09\u5C42\u5546\u573A\u542B\u67B6\u7A7A\u5168\u73BB\u7483\u8FDE\u5ECA, \u8FDE\u5ECA\u4E0E\u8F6C\u89D2\u53EF\u770B\u7A7F\u533A\u57DF\u4E3A\u9E1F\u649E\u81F4\u547D\u70B9, \u5468\u8FB9\u4E54\u6728\u5BC6\u96C6\u3002"
    },
    bird: { ...DEFAULT_BIRD, flightHeight: 10, direction: 180, distance: 70 },
    settings: structuredClone(DEFAULT_SETTINGS),
    materials: defaultMaterials(),
    panels,
    trees,
    waters: [],
    mesh: boxMesh([mainBox, annexBox])
  };
}
function buildCorridor(g, materialId) {
  const south = [];
  const north = [];
  const top = [];
  const seg = 4;
  const segLen = (g.x1 - g.x0) / seg;
  const zS = g.z + g.width / 2;
  const zN = g.z - g.width / 2;
  for (let i = 0; i < seg; i++) {
    const x0 = g.x0 + i * segLen;
    const x1 = x0 + segLen;
    const sPts = [
      [x0, g.y0, zS],
      [x1, g.y0, zS],
      [x1, g.y1, zS],
      [x0, g.y1, zS]
    ];
    const nPts = [
      [x1, g.y0, zN],
      [x0, g.y0, zN],
      [x0, g.y1, zN],
      [x1, g.y1, zN]
    ];
    const tPts = [
      [x0, g.y1, zN],
      [x1, g.y1, zN],
      [x1, g.y1, zS],
      [x0, g.y1, zS]
    ];
    for (const [pts, list, side] of [
      [sPts, south, "\u5357"],
      [nPts, north, "\u5317"],
      [tPts, top, "\u9876"]
    ]) {
      const normal = quadNormal(pts);
      list.push({
        id: uid("pnl"),
        name: `\u73BB\u7483\u8FDE\u5ECA${side}-${i + 1}`,
        materialId,
        points: pts,
        normal,
        floor: 3,
        orientation: orientationOf(normal),
        isCorner: false,
        isCorridor: true
      });
    }
  }
  return { south, north, top };
}

// src/core/objParser.ts
function parseObj(text) {
  const positions = [];
  const normals = [];
  const outPos = [];
  const outNorm = [];
  const outIdx = [];
  let vertexCount = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(/\s+/);
    const tag = parts[0];
    if (tag === "v") {
      positions.push([Number(parts[1]), Number(parts[2]), Number(parts[3])]);
    } else if (tag === "vn") {
      normals.push([Number(parts[1]), Number(parts[2]), Number(parts[3])]);
    } else if (tag === "f") {
      const face = { indices: [] };
      for (let i = 1; i < parts.length; i++) {
        const segs = parts[i].split("/");
        const vi = parseIndex(segs[0], positions.length);
        const ni = segs.length > 2 && segs[2] ? parseIndex(segs[2], normals.length) : -1;
        face.indices.push(vi, ni);
      }
      const verts = face.indices.length / 2;
      for (let k = 1; k < verts - 1; k++) {
        emitFaceVertex(face.indices, 0);
        emitFaceVertex(face.indices, k);
        emitFaceVertex(face.indices, k + 1);
      }
    }
  }
  function emitFaceVertex(flat, k) {
    const vi = flat[k * 2];
    const ni = flat[k * 2 + 1];
    const p = positions[vi] ?? [0, 0, 0];
    outPos.push(p[0], p[1], p[2]);
    if (ni >= 0 && normals[ni]) {
      const n = normals[ni];
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      outNorm.push(n[0] / l, n[1] / l, n[2] / l);
    } else {
      outNorm.push(0, 1, 0);
    }
    outIdx.push(vertexCount++);
  }
  return {
    positions: outPos,
    normals: outNorm,
    indices: outIdx,
    boxes: meshBoxes(outPos)
  };
}
function parseIndex(token, count) {
  const n = Number(token);
  return n > 0 ? n - 1 : count + n;
}
function meshBoxes(pos) {
  if (pos.length === 0) return [];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], pos[i + k]);
      max[k] = Math.max(max[k], pos[i + k]);
    }
  }
  return [{ min, max }];
}
function boxObj(name, w, h, d) {
  const x = w / 2, z = d / 2;
  const v = [
    [-x, 0, -z],
    [x, 0, -z],
    [x, 0, z],
    [-x, 0, z],
    [-x, h, -z],
    [x, h, -z],
    [x, h, z],
    [-x, h, z]
  ];
  const faces = [
    [1, 2, 3, 4],
    [5, 8, 7, 6],
    [1, 5, 6, 2],
    [2, 6, 7, 3],
    [3, 7, 8, 4],
    [4, 8, 5, 1]
  ];
  return `# ${name}
` + v.map((p) => `v ${p[0]} ${p[1]} ${p[2]}`).join("\n") + "\n" + faces.map((f) => `f ${f.join(" ")}`).join("\n") + "\n";
}

// tests/physics.test.ts
var close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} !\u2248 ${b}`);
test("\u83F2\u6D85\u5C14: \u6CD5\u5411\u5165\u5C04 F0 = ((n-1)/(n+1))^2 (n=1.52 \u2192 0.0426)", () => {
  const f0 = fresnelReflectance(1.52, 1);
  close(f0, fresnelAtNormal(1.52));
  close(f0, (0.52 / 2.52) ** 2, 1e-4);
  assert.ok(f0 > 0.04 && f0 < 0.045);
});
test("\u83F2\u6D85\u5C14: \u63A0\u5C04\u89D2(89\xB0)\u53CD\u5C04\u7387\u8D8B\u8FD1 1", () => {
  const r89 = fresnelReflectance(1.52, Math.cos(89 * Math.PI / 180));
  assert.ok(r89 > 0.85, `89\xB0 \u53CD\u5C04\u7387 ${r89} \u5E94 > 0.85(\u7269\u7406\u503C\u7EA6 0.905)`);
  const r899 = fresnelReflectance(1.52, Math.cos(89.9 * Math.PI / 180));
  assert.ok(r899 > 0.98, `89.9\xB0 \u53CD\u5C04\u7387 ${r899} \u5E94 > 0.98`);
  const rNear = fresnelReflectance(1.52, Math.cos(89.99 * Math.PI / 180));
  assert.ok(rNear > 0.998, `89.99\xB0 \u53CD\u5C04\u7387 ${rNear} \u5E94 > 0.998`);
});
test("\u83F2\u6D85\u5C14: \u5355\u8C03\u9012\u589E\u4E14\u6709\u754C, \u5168\u89D2\u5EA6\u5728 [F0, 1]", () => {
  let prev = -1;
  for (let a = 0; a <= 89.5; a += 0.5) {
    const r = fresnelReflectance(1.52, Math.cos(a * Math.PI / 180));
    assert.ok(r >= prev - 1e-12 && r <= 1 && r >= 0);
    prev = r;
  }
});
test("\u6709\u6548\u53CD\u5C04\u7387: \u6CD5\u5411=\u6750\u6599R0, \u63A0\u5C04\u21921", () => {
  const r0 = 0.18;
  const eta = iorFromR0(r0);
  close(effectiveReflectance(r0, eta, 1), r0, 1e-9);
  const grazing = effectiveReflectance(r0, eta, Math.cos(89.9 * Math.PI / 180));
  assert.ok(grazing > 0.98, `\u63A0\u5C04\u6709\u6548\u53CD\u5C04\u7387 ${grazing} \u5E94 > 0.98`);
  for (let a = 0; a <= 89; a += 1) {
    const r = effectiveReflectance(r0, eta, Math.cos(a * Math.PI / 180));
    assert.ok(r >= r0 - 1e-9 && r <= 1);
  }
});
test("IOR \u53CD\u63A8: R0 \u5F80\u8FD4\u4E00\u81F4", () => {
  for (const r0 of [0.04, 0.1, 0.18, 0.35]) {
    const eta = iorFromR0(r0);
    close(fresnelAtNormal(eta), r0, 1e-9);
  }
});
test("\u98CE\u9669\u8BC4\u5206: \u503C\u57DF 0..100, \u5206\u7EA7\u9608\u503C\u6B63\u786E", () => {
  assert.equal(riskLevel(10), "low");
  assert.equal(riskLevel(40), "medium");
  assert.equal(riskLevel(60), "high");
  assert.equal(riskLevel(80), "critical");
  const parts = computeRiskParts(
    { effectiveR: 0.8, greenDistance: 3, floor: 8, seeThrough: true, isCorner: false, isCorridor: true },
    DEFAULT_WEIGHTS
  );
  assert.ok(parts.score > 0 && parts.score <= 100);
  assert.ok(parts.seeThroughRisk === 1);
});
test("\u79CD\u5B50\u9879\u76EE-\u529E\u516C\u697C: \u9762\u677F/\u6811\u6728/\u6C34\u4F53\u9F50\u5168\u4E14\u6CD5\u7EBF\u5F52\u4E00\u5316", () => {
  const p = seedOfficeProject();
  assert.ok(p.panels.length > 100, `\u9762\u677F\u6570 ${p.panels.length}`);
  assert.ok(p.trees.length >= 10);
  assert.equal(p.waters.length, 1);
  for (const panel of p.panels) {
    const n = quadNormal(panel.points);
    close(n.reduce((s, x) => s + x * x, 0), 1, 1e-5);
    assert.ok(quadArea(panel.points) > 1);
  }
});
test("\u79CD\u5B50\u9879\u76EE-\u5546\u573A: \u542B\u8FDE\u5ECA\u53EF\u770B\u7A7F\u9762\u677F\u4E14\u88AB\u6B63\u786E\u6807\u8BB0", () => {
  const p = seedMallProject();
  const corridor = p.panels.filter((x) => x.isCorridor);
  assert.ok(corridor.length >= 8, `\u8FDE\u5ECA\u9762\u677F ${corridor.length}`);
  const corners = p.panels.filter((x) => x.isCorner);
  assert.ok(corners.length > 0);
});
test("CPU \u5206\u6790: \u6BCF\u4E2A\u9762\u677F\u90FD\u6709\u5B8C\u6574\u7ED3\u679C\u4E14\u6570\u503C\u5408\u6CD5", () => {
  for (const project of [seedOfficeProject(), seedMallProject()]) {
    const results = analyzeProject(project);
    assert.equal(results.length, project.panels.length);
    for (const r of results) {
      assert.ok(r.effectiveR >= 0 && r.effectiveR <= 1);
      assert.ok(r.riskScore >= 0 && r.riskScore <= 100);
      assert.ok(r.incidenceDeg >= 0 && r.incidenceDeg <= 90.01);
      assert.ok(["sky", "tree", "water", "building", "none"].includes(r.content));
    }
  }
});
test("CPU \u5206\u6790: \u4E34\u6E56\u529E\u516C\u697C\u5357\u7ACB\u9762(\u8FCE\u9E1F\u65B9\u5411)\u5E94\u68C0\u51FA\u6811\u6728/\u5929\u7A7A\u53CD\u5C04", () => {
  const p = seedOfficeProject();
  const results = analyzeProject(p);
  const contents = new Set(results.map((r) => r.content));
  assert.ok(contents.has("tree") || contents.has("sky"), `\u5B9E\u9645\u5185\u5BB9: ${[...contents].join(",")}`);
});
test("OBJ \u89E3\u6790: \u7ACB\u65B9\u4F53 12 \u4E09\u89D2\u5F62 + AABB \u6B63\u786E", () => {
  const mesh = parseObj(boxObj("test", 10, 20, 30));
  assert.equal(mesh.indices.length / 3, 12);
  assert.equal(mesh.boxes.length, 1);
  const b = mesh.boxes[0];
  close(b.max[1] - b.min[1], 20);
  close(b.max[0] - b.min[0], 10);
});
