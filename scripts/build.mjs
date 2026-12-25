import { existsSync } from 'node:fs';
import { cp, rm } from 'node:fs/promises';
import { build } from 'esbuild';

if (!existsSync('public/data/index.json')) {
  console.error('public/data is missing. Generate it first: python3 -I tools/build-data.py');
  process.exit(1);
}
await rm('dist', { recursive: true, force: true });
await cp('public', 'dist', { recursive: true });
await cp('src/style.css', 'dist/assets/style.css');
if (existsSync('NOTICE')) await cp('NOTICE', 'dist/NOTICE');
await cp('LICENSE', 'dist/LICENSE');
// Loaded as a module (see index.html); one file, so nothing else is imported.
await build({
  entryPoints: ['src/main.tsx'],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  jsx: 'automatic',
  // Preact instead of React, also for the SDK's React entry: a quarter of the size.
  alias: {
    react: 'preact/compat',
    'react-dom': 'preact/compat',
    'react-dom/client': 'preact/compat/client',
    'react/jsx-runtime': 'preact/jsx-runtime',
  },
  define: { 'process.env.NODE_ENV': '"production"' },
  minify: true,
  outfile: 'dist/assets/main.js',
});
