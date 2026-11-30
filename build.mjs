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

const options = {
  entryPoints: { app: 'src/main.tsx', styles: 'src/ui/styles.css' },
  bundle: true,
  outdir: 'dist',
  format: 'esm',
  target: ['es2022', 'safari16'],
  jsx: 'automatic',
  minify: !watch,
  sourcemap: watch,
  legalComments: 'linked',
  external: ['/fonts/*'],
  define: { 'process.env.NODE_ENV': watch ? '"development"' : '"production"' },
  logLevel: 'info',
};

async function serviceWorker() {
  const files = ['/', ...(await readdir('dist', { recursive: true, withFileTypes: true }))
    .filter((f) => f.isFile() && f.name !== 'sw.js' && !f.name.endsWith('.map'))
    .map((f) => `${f.parentPath ?? f.path}/${f.name}`.replace(/^.*?dist/, ''))];
  const hash = createHash('sha256');
  for (const f of files.slice(1).sort()) hash.update(await readFile(`dist${f}`));
  const template = await readFile('public/sw.js', 'utf8');
  await writeFile('dist/sw.js', template.replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(files)));
}

if (watch) {
  const ctx = await esbuild.context({ ...options, plugins: [{ name: 'sw', setup: (b) => b.onEnd(serviceWorker) }] });
  await ctx.watch();
} else {
  await esbuild.build(options);
  await serviceWorker();
}
