// Node 物理自检: 菲涅尔公式 / 有效反射率 / CPU 引擎 / 种子项目 / OBJ 解析
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresnelReflectance, fresnelAtNormal, effectiveReflectance, iorFromR0 } from '../src/core/fresnel';
import { analyzeProject } from '../src/cpu/analyzer';
import { seedOfficeProject, seedMallProject } from '../src/core/seed';
import { parseObj, boxObj } from '../src/core/objParser';
import { quadArea, quadNormal } from '../src/core/math';
import { computeRiskParts, riskLevel, DEFAULT_WEIGHTS } from '../src/core/risk';

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} !≈ ${b}`);

test('菲涅尔: 法向入射 F0 = ((n-1)/(n+1))^2 (n=1.52 → 0.0426)', () => {
  const f0 = fresnelReflectance(1.52, 1);
  close(f0, fresnelAtNormal(1.52));
  close(f0, ((0.52 / 2.52) ** 2), 1e-4);
  assert.ok(f0 > 0.04 && f0 < 0.045);
});

test('菲涅尔: 掠射角(89°)反射率趋近 1', () => {
  const r89 = fresnelReflectance(1.52, Math.cos((89 * Math.PI) / 180));
  assert.ok(r89 > 0.85, `89° 反射率 ${r89} 应 > 0.85(物理值约 0.905)`);
  const r899 = fresnelReflectance(1.52, Math.cos((89.9 * Math.PI) / 180));
  assert.ok(r899 > 0.98, `89.9° 反射率 ${r899} 应 > 0.98`);
  // 极限掠射 89.99° 几乎为 1
  const rNear = fresnelReflectance(1.52, Math.cos((89.99 * Math.PI) / 180));
  assert.ok(rNear > 0.998, `89.99° 反射率 ${rNear} 应 > 0.998`);
});

test('菲涅尔: 单调递增且有界, 全角度在 [F0, 1]', () => {
  let prev = -1;
  for (let a = 0; a <= 89.5; a += 0.5) {
    const r = fresnelReflectance(1.52, Math.cos((a * Math.PI) / 180));
    assert.ok(r >= prev - 1e-12 && r <= 1 && r >= 0);
    prev = r;
  }
});

test('有效反射率: 法向=材料R0, 掠射→1', () => {
  const r0 = 0.18;
  const eta = iorFromR0(r0);
  close(effectiveReflectance(r0, eta, 1), r0, 1e-9);
  const grazing = effectiveReflectance(r0, eta, Math.cos((89.9 * Math.PI) / 180));
  assert.ok(grazing > 0.98, `掠射有效反射率 ${grazing} 应 > 0.98`);
  // 任意角度有效反射率都应 >= 法向 R0
  for (let a = 0; a <= 89; a += 1) {
    const r = effectiveReflectance(r0, eta, Math.cos((a * Math.PI) / 180));
    assert.ok(r >= r0 - 1e-9 && r <= 1);
  }
});

test('IOR 反推: R0 往返一致', () => {
  for (const r0 of [0.04, 0.1, 0.18, 0.35]) {
    const eta = iorFromR0(r0);
    close(fresnelAtNormal(eta), r0, 1e-9);
  }
});

test('风险评分: 值域 0..100, 分级阈值正确', () => {
  assert.equal(riskLevel(10), 'low');
  assert.equal(riskLevel(40), 'medium');
  assert.equal(riskLevel(60), 'high');
  assert.equal(riskLevel(80), 'critical');
  const parts = computeRiskParts(
    { effectiveR: 0.8, greenDistance: 3, floor: 8, seeThrough: true, isCorner: false, isCorridor: true },
    DEFAULT_WEIGHTS,
  );
  assert.ok(parts.score > 0 && parts.score <= 100);
  assert.ok(parts.seeThroughRisk === 1);
});

test('种子项目-办公楼: 面板/树木/水体齐全且法线归一化', () => {
  const p = seedOfficeProject();
  assert.ok(p.panels.length > 100, `面板数 ${p.panels.length}`);
  assert.ok(p.trees.length >= 10);
  assert.equal(p.waters.length, 1);
  for (const panel of p.panels) {
    const n = quadNormal(panel.points);
    close(n.reduce((s, x) => s + x * x, 0), 1, 1e-5);
    assert.ok(quadArea(panel.points) > 1);
  }
});

test('种子项目-商场: 含连廊可看穿面板且被正确标记', () => {
  const p = seedMallProject();
  const corridor = p.panels.filter((x) => x.isCorridor);
  assert.ok(corridor.length >= 8, `连廊面板 ${corridor.length}`);
  const corners = p.panels.filter((x) => x.isCorner);
  assert.ok(corners.length > 0);
});

test('CPU 分析: 每个面板都有完整结果且数值合法', () => {
  for (const project of [seedOfficeProject(), seedMallProject()]) {
    const results = analyzeProject(project);
    assert.equal(results.length, project.panels.length);
    for (const r of results) {
      assert.ok(r.effectiveR >= 0 && r.effectiveR <= 1);
      assert.ok(r.riskScore >= 0 && r.riskScore <= 100);
      assert.ok(r.incidenceDeg >= 0 && r.incidenceDeg <= 90.01);
      assert.ok(['sky', 'tree', 'water', 'building', 'none'].includes(r.content));
    }
  }
});

test('CPU 分析: 临湖办公楼南立面(迎鸟方向)应检出树木/天空反射', () => {
  const p = seedOfficeProject();
  const results = analyzeProject(p);
  const contents = new Set(results.map((r) => r.content));
  assert.ok(contents.has('tree') || contents.has('sky'), `实际内容: ${[...contents].join(',')}`);
});

test('OBJ 解析: 立方体 12 三角形 + AABB 正确', () => {
  const mesh = parseObj(boxObj('test', 10, 20, 30));
  assert.equal(mesh.indices.length / 3, 12);
  assert.equal(mesh.boxes.length, 1);
  const b = mesh.boxes[0];
  close(b.max[1] - b.min[1], 20);
  close(b.max[0] - b.min[0], 10);
});
