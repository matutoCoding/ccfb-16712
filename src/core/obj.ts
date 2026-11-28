// 极简 OBJ 解析:支持 v / f(三角面与四边面),vt/vn 可选,组与材质忽略
// 输出统一的三角形 BuildingMass(每三角形带面法线)
import type { BuildingMass, Vec3 } from './types';
import { cross, normalize, sub, uid } from './math';

export function parseOBJ(text: string, name = '导入体块'): BuildingMass {
  const verts: Vec3[] = [];
  const positions: number[] = [];
  const normals: number[] = [];

  const pushTri = (a: Vec3, b: Vec3, c: Vec3) => {
    const n = normalize(cross(sub(b, a), sub(c, a)));
    for (const v of [a, b, c]) positions.push(v[0], v[1], v[2]);
    for (let i = 0; i < 3; i++) normals.push(n[0], n[1], n[2]);
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts[0] === 'v') {
      verts.push([Number(parts[1]), Number(parts[2]), Number(parts[3])]);
    } else if (parts[0] === 'f') {
      const idx = parts
        .slice(1)
        .map((tok) => parseInt(tok.split('/')[0], 10))
        .map((i) => (i < 0 ? verts.length + i : i - 1));
      if (idx.length < 3) continue;
      for (let k = 1; k < idx.length - 1; k++) {
        pushTri(verts[idx[0]], verts[idx[k]], verts[idx[k + 1]]);
      }
    }
  }
  if (!positions.length) throw new Error('OBJ 中没有可解析的三角面');
  return { id: uid('mass'), name, positions, normals };
}
