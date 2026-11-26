import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import pkg from './package.json' with { type: 'json' };

// The fingering engine (knoguchi/violin-fingering, GPL-3.0) is plain JavaScript written
// for MuseScore's QML engine. This plugin serves it unchanged as an ES module: it drops
// the QML ".pragma library" line and appends an export list. No eval at runtime.
const CORE = fileURLToPath(new URL('./vendor/violin-fingering/violin_fingering_core.js', import.meta.url));
const CORE_EXPORTS = ['solveChords', 'candidatesForPitch', 'chordLocalCost', 'chordTransCost',
  'positionLabel', 'hlLabel', 'fingerPitch', 'INSTRUMENTS', 'resolveInst'];
function fingeringCore(): Plugin {
  return {
    name: 'fingering-core',
    resolveId: (id) => (id === 'virtual:fingering-core' ? '\0fingering-core' : null),
    load(id) {
      if (id !== '\0fingering-core') return null;
      const src = readFileSync(CORE, 'utf8').replace(/^\.pragma[^\n]*\n/, '');
      return `${src}\nexport { ${CORE_EXPORTS.join(', ')} };\n`;
    },
  };
}

// "cdn" mode (npm run build:cdn): three.js, OpenSheetMusicDisplay and JSZip load from
// cdn.jsdelivr.net at the exact versions in package.json, so the bundle holds only this
// app's code and the fingering engine. The default build is fully self-contained.
const ver = (name: keyof typeof pkg.dependencies) => pkg.dependencies[name].replace(/^[\^~]/, '');
const CDN = 'https://cdn.jsdelivr.net/npm';
function cdnHtml(): Plugin {
  const importMap = { imports: { three: `${CDN}/three@${ver('three')}/build/three.module.js`, 'three/addons/': `${CDN}/three@${ver('three')}/examples/jsm/` } };
  return {
    name: 'cdn-html',
    transformIndexHtml: () => [
      { tag: 'script', attrs: { type: 'importmap' }, children: JSON.stringify(importMap), injectTo: 'head-prepend' },
      { tag: 'script', attrs: { src: `${CDN}/opensheetmusicdisplay@${ver('opensheetmusicdisplay')}/build/opensheetmusicdisplay.min.js` }, injectTo: 'head' },
      { tag: 'script', attrs: { src: `${CDN}/jszip@${ver('jszip')}/dist/jszip.min.js` }, injectTo: 'head' },
    ],
  };
}

export default defineConfig(({ mode }) => {
  const cdn = mode === 'cdn';
  const shim = (f: string) => fileURLToPath(new URL(`./src/shims/${f}`, import.meta.url));
  return {
    base: './',
    plugins: [fingeringCore(), ...(cdn ? [cdnHtml()] : [])],
    resolve: cdn ? { alias: { opensheetmusicdisplay: shim('osmd-global.ts'), jszip: shim('jszip-global.ts') } } : {},
    worker: { format: 'es' as const, plugins: () => [fingeringCore()] },
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: 2500,
      outDir: cdn ? 'dist-cdn' : 'dist',
      rollupOptions: cdn ? { external: ['three', /^three\/addons\//] } : {},
    },
    test: { include: ['test/**/*.test.ts'], environment: 'node' as const },
  };
});
