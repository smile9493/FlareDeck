import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
  sourcemap: false,
  logLevel: 'info',
};

await build({
  ...common,
  entryPoints: ['src/main/index.ts'],
  outfile: 'dist-main/index.js',
});

await build({
  ...common,
  entryPoints: ['src/main/preload.ts'],
  outfile: 'dist-main/preload.js',
});
