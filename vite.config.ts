import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * After the build: lists every file of dist/web and an id of this build in asset-manifest.json, for the
 * service worker to keep. The id also goes into sw.js, so that the browser sees a new worker each time.
 */
function assetManifest(): Plugin {
  let dir = '';
  return {
    name: 'asset-manifest',
    apply: 'build',
    configResolved: (config) => void (dir = join(config.root, config.build.outDir)),
    closeBundle() {
      const paths = readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
        .filter((path) => path !== 'asset-manifest.json')
        .sort();
      const hash = createHash('sha256');
      for (const path of paths) hash.update(path).update(readFileSync(join(dir, path)));
      const build = hash.digest('hex').slice(0, 16);
      // Photos of dishes are too heavy to fetch ahead; without one its drawn plate is shown.
      const files = paths.filter((path) => path !== 'sw.js' && !/^assets\/.*\.(jpe?g|webp|avif|png)$/.test(path)).map((path) => `/${path}`);
      writeFileSync(join(dir, 'asset-manifest.json'), JSON.stringify({ build, files }));
      const worker = join(dir, 'sw.js');
      writeFileSync(worker, readFileSync(worker, 'utf8').replace('__BUILD__', build));
    },
  };
}

export default defineConfig({
  root: 'web',
  plugins: [react(), assetManifest()],
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    // The CSP allows fonts and scripts only from our own origin, never as data: URLs.
    assetsInlineLimit: 0,
  },
  server: {
    // The object form keeps the browser's Host header, which the server compares with Origin.
    proxy: { '/api': { target: `http://127.0.0.1:${process.env.PORT || 3000}` } },
  },
});
