import { build } from 'esbuild';

const bundled = await build({
  entryPoints: ['scripts/simulator-smoke.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  write: false,
});
const source = bundled.outputFiles[0].text;
const url = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
await import(url);
