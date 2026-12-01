/** Production build into dist/. Use --watch while developing. */
import { createRequire } from 'node:module';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const watch = process.argv.includes('--watch');

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await cp('public', 'dist', { recursive: true });

const common = {
  bundle: true, outdir: 'dist', target: ['es2022', 'safari16'], minify: !watch, sourcemap: watch, logLevel: 'info',
  define: { 'process.env.NODE_ENV': watch ? '"development"' : '"production"' },
};
const app = { ...common, entryPoints: { app: 'src/main.tsx', styles: 'src/ui/styles.css' }, format: 'esm', jsx: 'automatic', legalComments: 'linked', external: ['./fonts/*'] };
const worker = { ...common, entryPoints: { 'sketch-worker': 'src/core/sketch-worker.ts' }, format: 'iife' };

async function serviceWorker() {
  const files = ['./', ...(await readdir('dist', { recursive: true, withFileTypes: true }))
    .filter((f) => f.isFile() && f.name !== 'sw.js' && !f.name.endsWith('.map'))
    .map((f) => `${f.parentPath ?? f.path}/${f.name}`.replace(/^.*?dist\//, './'))];
  const hash = createHash('sha256');
  for (const f of files.slice(1).sort()) hash.update(await readFile(`dist/${f}`));
  const template = await readFile('public/sw.js', 'utf8');
  await writeFile('dist/sw.js', template.replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(files)));
}

if (watch) {
  const sw = { name: 'sw', setup: (b) => b.onEnd(serviceWorker) };
  await (await esbuild.context({ ...app, plugins: [sw] })).watch();
  await (await esbuild.context(worker)).watch();
} else {
  await Promise.all([esbuild.build(app), esbuild.build(worker)]);
  await serviceWorker();
}
