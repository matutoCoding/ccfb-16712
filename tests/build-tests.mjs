// 测试构建器: esbuild 打包 TS 测试 -> 临时 ESM -> node --test
import { build } from 'esbuild';
import { rmSync } from 'node:fs';

const outfile = '.tmp-tests.mjs';
await build({
  entryPoints: ['tests/physics.test.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile,
  logLevel: 'warning',
});
