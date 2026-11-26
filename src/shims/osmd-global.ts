// CDN build only: OpenSheetMusicDisplay's browser build, loaded by a <script> tag, sets this global.
type OSMDModule = typeof import('opensheetmusicdisplay');
const g = (globalThis as unknown as { opensheetmusicdisplay: OSMDModule }).opensheetmusicdisplay;
export const OpenSheetMusicDisplay = g.OpenSheetMusicDisplay;
