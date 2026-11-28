import { describe, it, expect } from 'vitest';
import {
  coatedReflectance,
  coatedReflectanceDeg,
  fresnelDielectric,
  normalReflectance,
  schlick,
} from '../src/core/fresnel';

describe('精确菲涅尔公式(空气→玻璃)', () => {
  const IOR = 1.52;

  it('法向入射与解析 R0 一致', () => {
    const expected = normalReflectance(IOR); // ((n-1)/(n+1))²
    expect(expected).toBeCloseTo(0.04258, 4);
    expect(fresnelDielectric(1, IOR)).toBeCloseTo(expected, 12);
  });

  it('掠射角反射率接近 1', () => {
    // 精确菲涅尔(n=1.52):89°≈0.905,89.9°≈0.984,严格极限 θ→90° 等于 1
    const r89 = fresnelDielectric(Math.cos((89 * Math.PI) / 180), IOR);
    expect(r89).toBeGreaterThan(0.85);
    const r899 = fresnelDielectric(Math.cos((89.9 * Math.PI) / 180), IOR);
    expect(r899).toBeGreaterThan(0.97);
    // 严格极限
    expect(fresnelDielectric(0, IOR)).toBeCloseTo(1, 12);
  });

  it('反射率随入射角单调不减', () => {
    let prev = -1;
    for (let d = 0; d <= 89; d++) {
      const r = fresnelDielectric(Math.cos((d * Math.PI) / 180), IOR);
      expect(r).toBeGreaterThanOrEqual(prev - 1e-15);
      prev = r;
    }
  });

  it('45° 与独立计算的 s/p 偏振均值相符', () => {
    const n1 = 1, n2 = IOR;
    const ci = Math.cos(Math.PI / 4);
    const st = (n1 / n2) * Math.sin(Math.PI / 4);
    const ct = Math.sqrt(1 - st * st);
    const rs = (n1 * ci - n2 * ct) / (n1 * ci + n2 * ct);
    const rp = (n2 * ci - n1 * ct) / (n2 * ci + n1 * ct);
    const expected = 0.5 * (rs * rs + rp * rp);
    expect(fresnelDielectric(ci, IOR)).toBeCloseTo(expected, 12);
  });

  it('能量反射率始终在 [0,1]', () => {
    for (let ior = 1.3; ior <= 2.5; ior += 0.1) {
      for (let d = 0; d <= 90; d += 3) {
        const r = fresnelDielectric(Math.cos((d * Math.PI) / 180), ior);
        expect(r).toBeGreaterThanOrEqual(0);
        expect(r).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('镀膜玻璃反射率', () => {
  const IOR = 1.5;
  const R0 = 0.32;

  it('法向入射等于录入的 R0', () => {
    expect(coatedReflectance(1, IOR, R0)).toBeCloseTo(R0, 12);
    expect(coatedReflectanceDeg(0, IOR, R0)).toBeCloseTo(R0, 12);
  });

  it('掠射角趋近 1', () => {
    expect(coatedReflectanceDeg(89.9, IOR, R0)).toBeGreaterThan(0.99);
    expect(coatedReflectance(0, IOR, R0)).toBeCloseTo(1, 10);
  });

  it('单调递增且不越界', () => {
    let prev = -1;
    for (let d = 0; d <= 90; d++) {
      const r = coatedReflectanceDeg(d, IOR, R0);
      expect(r).toBeGreaterThanOrEqual(prev - 1e-15);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThanOrEqual(1);
      prev = r;
    }
  });

  it('无镀膜(R0=介质 R0)时退化为精确菲涅尔', () => {
    const r0 = normalReflectance(IOR);
    for (let d = 0; d <= 88; d += 7) {
      const c = Math.cos((d * Math.PI) / 180);
      expect(coatedReflectance(c, IOR, r0)).toBeCloseTo(fresnelDielectric(c, IOR), 12);
    }
  });

  it('Schlick 近似仅作对照:大角度与精确公式存在可见偏差', () => {
    const r0 = normalReflectance(IOR);
    const c45 = Math.cos(Math.PI / 4);
    // 45° 两者接近
    expect(Math.abs(coatedReflectance(c45, IOR, R0) - schlick(c45, R0))).toBeLessThan(0.08);
    // 80° 时裸介质精确菲涅尔与 Schlick 已有可观差异(说明不能用 Schlick 代替精确公式)
    const c80 = Math.cos((80 * Math.PI) / 180);
    expect(Math.abs(fresnelDielectric(c80, IOR) - schlick(c80, r0))).toBeGreaterThan(0.02);
  });
});
