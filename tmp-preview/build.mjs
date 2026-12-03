import * as esbuild from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
const rawPlugin = {
  name: 'raw',
  setup(build) {
    build.onResolve({ filter: /\?raw$/ }, (args) => ({ path: path.resolve(args.resolveDir, args.path.replace(/\?raw$/, '')), namespace: 'raw' }));
    build.onLoad({ filter: /.*/, namespace: 'raw' }, async (args) => ({ contents: await fs.readFile(args.path, 'utf8'), loader: 'text' }));
  },
};
await esbuild.build({
  entryPoints: ['tmp-preview/entry.mjs'], bundle: true, platform: 'node', format: 'esm', jsx: 'automatic',
  external: ['react', 'react-dom'], alias: { 'socket.io-client': './tmp-preview/stub-socket.mjs' },
  plugins: [rawPlugin], outfile: 'tmp-preview/out.mjs', logLevel: 'error',
});
