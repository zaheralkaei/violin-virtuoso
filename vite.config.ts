import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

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

export default defineConfig({
  base: './',
  plugins: [fingeringCore()],
  worker: { format: 'es', plugins: () => [fingeringCore()] },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
