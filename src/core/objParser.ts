// 极简 OBJ 解析器: 支持 v / vn / f (v, v//vn, v/vt, v/vt/vn), 输出三角网格 + AABB 代理
import type { BoxProxy, MeshData, Vec3 } from '../types';

interface RawFace {
  indices: number[]; // 位置索引(三角化后每 3 个一组)
}

export function parseObj(text: string): MeshData {
  const positions: Vec3[] = [];
  const normals: Vec3[] = [];
  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outIdx: number[] = [];
  let vertexCount = 0;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const tag = parts[0];
    if (tag === 'v') {
      positions.push([Number(parts[1]), Number(parts[2]), Number(parts[3])]);
    } else if (tag === 'vn') {
      normals.push([Number(parts[1]), Number(parts[2]), Number(parts[3])]);
    } else if (tag === 'f') {
      const face: RawFace = { indices: [] };
      for (let i = 1; i < parts.length; i++) {
        const segs = parts[i].split('/');
        const vi = parseIndex(segs[0], positions.length);
        const ni = segs.length > 2 && segs[2] ? parseIndex(segs[2], normals.length) : -1;
        face.indices.push(vi, ni);
      }
      // fan 三角化
      const verts = face.indices.length / 2;
      for (let k = 1; k < verts - 1; k++) {
        emitFaceVertex(face.indices, 0);
        emitFaceVertex(face.indices, k);
        emitFaceVertex(face.indices, k + 1);
      }
    }
  }

  function emitFaceVertex(flat: number[], k: number): void {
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
    boxes: meshBoxes(outPos),
  };
}

function parseIndex(token: string, count: number): number {
  const n = Number(token);
  return n > 0 ? n - 1 : count + n; // OBJ 负索引
}

/** 整体 AABB(体块级代理, 求交用) */
function meshBoxes(pos: number[]): BoxProxy[] {
  if (pos.length === 0) return [];
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], pos[i + k]);
      max[k] = Math.max(max[k], pos[i + k]);
    }
  }
  return [{ min, max }];
}

/** 生成一个简单的 OBJ 体块字符串(演示/测试导出用) */
export function boxObj(name: string, w: number, h: number, d: number): string {
  const x = w / 2,
    z = d / 2;
  const v: Vec3[] = [
    [-x, 0, -z], [x, 0, -z], [x, 0, z], [-x, 0, z],
    [-x, h, -z], [x, h, -z], [x, h, z], [-x, h, z],
  ];
  const faces: Array<[number, number, number, number]> = [
    [1, 2, 3, 4], [5, 8, 7, 6], [1, 5, 6, 2],
    [2, 6, 7, 3], [3, 7, 8, 4], [4, 8, 5, 1],
  ];
  return (
    `# ${name}\n` +
    v.map((p) => `v ${p[0]} ${p[1]} ${p[2]}`).join('\n') +
    '\n' +
    faces.map((f) => `f ${f.join(' ')}`).join('\n') +
    '\n'
  );
}
