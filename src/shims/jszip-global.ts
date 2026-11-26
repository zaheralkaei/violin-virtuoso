// CDN build only: JSZip's browser build, loaded by a <script> tag, sets this global.
const JSZip = (globalThis as unknown as { JSZip: typeof import('jszip') }).JSZip;
export default JSZip;
