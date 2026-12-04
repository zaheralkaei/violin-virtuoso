// three.js stage: scene, lights, models, five camera rigs, split view and teaching overlays.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { PerformanceTimeline } from '../engines/types';
import { FINGERBOARD_END, HAIR_LENGTH, L, TIP_RADIUS, stringAngle, stringPoint } from '../pose/geometry';
import { RIG, type Pose } from '../pose/solve';
import { buildBow, buildBowHand, buildPlayer, buildViolin, FINGER_COLORS, MATS } from './models';
import { backdrop, floorTexture } from './textures';

export type ViewName = 'fingerboard' | 'bow' | 'full' | 'eye' | 'free';
export const VIEWS: { name: ViewName; label: string; key: string }[] = [
  { name: 'fingerboard', label: 'Fingerboard', key: '1' },
  { name: 'bow', label: 'Bow', key: '2' },
  { name: 'full', label: 'Full', key: '3' },
  { name: 'eye', label: "Player's eye", key: '4' },
  { name: 'free', label: 'Free orbit', key: '5' },
];

export interface Overlays { fingers: boolean; colours: boolean; strings: boolean; names: boolean; ghost: boolean; bowArrow: boolean; bowMarker: boolean }

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

interface Pane { view: ViewName; cam: THREE.PerspectiveCamera; pos: THREE.Vector3; target: THREE.Vector3; switchUntil: number; rect: { x: number; y: number; w: number; h: number } }

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  private violin = buildViolin();
  private bow = buildBow();
  private bowHand = buildBowHand();
  private player = buildPlayer();
  private nameSprites: THREE.Sprite[] = [];
  private panes: Pane[] = [];
  private freeCam = new THREE.PerspectiveCamera(40, 1, 0.01, 50);
  private orbit: OrbitControls;
  private zoom: Record<ViewName, number> = { fingerboard: 1, bow: 1, full: 1, eye: 1, free: 1 };
  private labels: THREE.Sprite[] = [];
  private textures = new Map<string, THREE.Texture>();
  private ghost: THREE.Mesh;
  private arrow: THREE.Sprite;
  private handX = 0.05;
  private clock = 0;
  overlays: Overlays = { fingers: true, colours: true, strings: true, names: true, ghost: true, bowArrow: true, bowMarker: true };
  private tl: PerformanceTimeline | null = null;

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setScissorTest(true);
    container.appendChild(this.renderer.domElement);

    const s = this.scene;
    s.background = backdrop();
    s.fog = new THREE.Fog(0x161a21, 5, 11);
    // Soft studio reflections on the varnish, metal and strings.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    s.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    s.environmentIntensity = 0.42;
    s.add(new THREE.HemisphereLight(0xdfe8ff, 0x3b3128, 0.55));
    const key = new THREE.DirectionalLight(0xfff1e0, 2.6);
    key.position.set(-1.2, 3.0, 2.2);
    key.target.position.set(0.05, 1.2, 0.2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -1, right: 1, top: 1, bottom: -1, near: 0.5, far: 6 });
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.025;
    s.add(key, key.target);
    const rim = new THREE.DirectionalLight(0xa9ccff, 1.4);
    rim.position.set(1.5, 2.4, -1.8);
    s.add(rim);
    const fill = new THREE.DirectionalLight(0xffe2c4, 0.6);
    fill.position.set(1.8, 1.4, 1.6);
    s.add(fill);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(3.4, 72), new THREE.MeshStandardMaterial({ map: floorTexture(), roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    s.add(floor);

    this.violin.group.matrixAutoUpdate = false;
    this.violin.group.matrix.copy(RIG.violin);
    this.bow.group.matrixAutoUpdate = false;
    this.bow.group.add(this.bowHand);
    s.add(this.violin.group, this.bow.group, this.player.group);

    this.ghost = new THREE.Mesh(new THREE.SphereGeometry(TIP_RADIUS * 1.05, 16, 12), MATS.ghost);
    this.ghost.renderOrder = 5;
    s.add(this.ghost);
    for (let i = 0; i < 6; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, transparent: true }));
      sp.renderOrder = 10;
      sp.scale.setScalar(0.0155);
      this.labels.push(sp);
      s.add(sp);
    }
    // String names, just before the end of the fingerboard.
    for (let i = 0; i < 4; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.texture('GDAE'[i], 'name'), depthTest: false, transparent: true }));
      sp.renderOrder = 9;
      sp.scale.setScalar(0.0085);
      const p = stringPoint(stringAngle(i), FINGERBOARD_END - 0.008);
      p.z += 0.0075;
      sp.position.copy(p.applyMatrix4(RIG.violin));
      this.nameSprites.push(sp);
      s.add(sp);
    }
    this.arrow = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, transparent: true }));
    this.arrow.renderOrder = 10;
    this.arrow.scale.set(0.034, 0.017, 1);
    s.add(this.arrow);

    this.orbit = new OrbitControls(this.freeCam, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.target.set(0.1, 1.4, 0.25);
    this.freeCam.position.set(-0.6, 1.7, 1.3);
    this.orbit.enabled = false;

    this.setViews(['fingerboard', 'bow']);
    this.renderer.domElement.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  setTimeline(tl: PerformanceTimeline) { this.tl = tl; }

  get views(): ViewName[] { return this.panes.map((p) => p.view); }

  setViews(views: ViewName[]) {
    const old = this.panes;
    this.panes = views.map((view, i) => {
      const prev = old[i];
      const cam = prev?.cam ?? new THREE.PerspectiveCamera(40, 1, 0.005, 50);
      const pane: Pane = { view, cam, pos: prev?.pos.clone() ?? V3(-0.6, 1.6, 1.4), target: prev?.target.clone() ?? V3(0.05, 1.35, 0.2),
        switchUntil: prev && prev.view !== view ? this.clock + 0.7 : prev ? prev.switchUntil : 0, rect: { x: 0, y: 0, w: 1, h: 1 } };
      if (view === 'free' && prev?.view !== 'free') {
        this.freeCam.position.copy(pane.pos);
        this.orbit.target.copy(pane.target);
      }
      return pane;
    });
    this.orbit.enabled = this.panes.some((p) => p.view === 'free');
    this.layout();
  }

  setView(index: number, view: ViewName) {
    const v = this.views;
    v[index] = view;
    this.setViews(v);
  }

  private onWheel(e: WheelEvent) {
    const pane = this.paneAt(e.offsetX, e.offsetY);
    if (!pane || pane.view === 'free') return;
    e.preventDefault();
    const z = this.zoom[pane.view] * Math.exp(e.deltaY * 0.0012);
    this.zoom[pane.view] = Math.min(2.6, Math.max(0.35, z));
  }

  zoomBy(view: ViewName, factor: number) {
    this.zoom[view] = Math.min(2.6, Math.max(0.35, this.zoom[view] * factor));
  }

  paneAt(x: number, y: number): Pane | undefined {
    return this.panes.find((p) => x >= p.rect.x && x <= p.rect.x + p.rect.w && y >= p.rect.y && y <= p.rect.y + p.rect.h);
  }

  get paneRects() { return this.panes.map((p) => ({ view: p.view, ...p.rect })); }

  private layout() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (this.panes.length === 1) this.panes[0].rect = { x: 0, y: 0, w, h };
    else if (w / h > 1.25) {
      this.panes[0].rect = { x: 0, y: 0, w: Math.floor(w / 2) - 1, h };
      this.panes[1].rect = { x: Math.floor(w / 2) + 1, y: 0, w: w - Math.floor(w / 2) - 1, h };
    } else {
      this.panes[0].rect = { x: 0, y: 0, w, h: Math.floor(h / 2) - 1 };
      this.panes[1].rect = { x: 0, y: Math.floor(h / 2) + 1, w, h: h - Math.floor(h / 2) - 1 };
    }
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth), h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.layout();
  }

  private texture(text: string, kind: 'finger' | 'open' | 'down' | 'up' | 'name'): THREE.Texture {
    const key = kind + text;
    let t = this.textures.get(key);
    if (t) return t;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d')!;
    if (kind === 'down' || kind === 'up') {
      c.width = 256; c.height = 128;
      ctx.fillStyle = 'rgba(10,14,22,0.78)';
      ctx.beginPath(); ctx.roundRect(4, 4, 248, 120, 26); ctx.fill();
      ctx.strokeStyle = kind === 'down' ? '#ffb020' : '#39b8ff';
      ctx.lineWidth = 11; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      if (kind === 'down') { ctx.moveTo(30, 100); ctx.lineTo(30, 32); ctx.lineTo(96, 32); ctx.lineTo(96, 100); }
      else { ctx.moveTo(28, 30); ctx.lineTo(62, 100); ctx.lineTo(96, 30); }
      ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = '600 50px system-ui, sans-serif'; ctx.textBaseline = 'middle';
      ctx.fillText(kind === 'down' ? 'down' : 'up', 118, 68);
    } else if (kind === 'name') {
      c.width = c.height = 128;
      ctx.fillStyle = 'rgba(10,14,22,0.72)';
      ctx.beginPath(); ctx.arc(64, 64, 52, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 72px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, 64, 68);
    } else {
      c.width = c.height = 128;
      ctx.fillStyle = kind === 'open' ? FINGER_COLORS[0] : FINGER_COLORS[Number(text)] ?? '#39b8ff';
      ctx.beginPath(); ctx.arc(64, 64, 58, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.stroke();
      ctx.fillStyle = kind === 'open' || text === '3' ? '#0b0f16' : '#ffffff';
      ctx.font = '800 84px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, 64, 70);
    }
    t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    this.textures.set(key, t);
    return t;
  }

  update(pose: Pose, dt: number) {
    this.clock += dt;
    this.player.poseArms(pose.leftArm, pose.rightArm, pose.rightArm.wrist);
    const playing = pose.current && !pose.current.unsolved ? pose.current.fingers : [];
    this.player.poseLeftHand(pose.left, pose.left.pressed.map((p, i) => this.overlays.colours && p && playing.includes(i + 1)));

    this.bow.group.matrix.copy(pose.bowMatrix);
    this.bow.group.matrixWorldNeedsUpdate = true;
    this.bow.marker.position.set(pose.bowPoint * HAIR_LENGTH, 0.0012, 0);
    this.bow.marker.visible = this.overlays.bowMarker && !pose.bowLifted;

    this.violin.strings.forEach((m, i) => m.setMaterial(this.overlays.strings && pose.activeStrings.includes(i) ? MATS.stringActive : MATS.strings[i]));
    this.labels.forEach((sp, i) => {
      const lab = pose.labels[i];
      sp.visible = this.overlays.fingers && !!lab;
      if (lab) { sp.position.copy(lab.at); sp.material.map = this.texture(lab.text, lab.text === '0' ? 'open' : 'finger'); sp.material.needsUpdate = true; }
    });
    this.ghost.visible = this.overlays.ghost && !!pose.ghost;
    if (pose.ghost) this.ghost.position.copy(pose.ghost);
    this.arrow.visible = this.overlays.bowArrow && !!pose.bowDir && !pose.bowLifted;
    if (pose.bowDir) {
      this.arrow.material.map = this.texture('', pose.bowDir);
      this.arrow.material.needsUpdate = true;
      // Above the strings a little towards the fingerboard: clear of the bow, which lies
      // across the strings at the contact point, and of the bow hand at the frog.
      const up = V3(0, 0, 1).applyQuaternion(RIG.violinRot);
      const towardsNut = V3(-1, 0, 0).applyQuaternion(RIG.violinRot);
      this.arrow.position.copy(pose.contactWorld).addScaledVector(up, 0.03).addScaledVector(towardsNut, 0.06);
    }

    // Cameras follow smoothly.
    this.handX += (pose.handX - this.handX) * (1 - Math.exp(-dt * 6));
    for (const pane of this.panes) {
      if (pane.view === 'free') continue;
      const want = this.rig(pane.view, pose, pane.rect.w / Math.max(1, pane.rect.h));
      const k = this.clock < pane.switchUntil ? 5 : 14;
      const a = 1 - Math.exp(-dt * k);
      pane.pos.lerp(want.pos, a);
      pane.target.lerp(want.target, a);
      pane.cam.up.copy(want.up);
      pane.cam.fov = want.fov;
      pane.cam.position.copy(pane.pos);
      pane.cam.lookAt(pane.target);
    }
    if (this.orbit.enabled) this.orbit.update();
  }

  /** Where each rig wants its camera. */
  private rig(view: ViewName, pose: Pose, aspect: number) {
    const V = RIG.violin;
    const vw = (x: number, y: number, z: number) => V3(x, y, z).applyMatrix4(V);
    const vdir = (x: number, y: number, z: number) => V3(x, y, z).applyQuaternion(RIG.violinRot);
    // Tall, narrow panes (phones, stacked split view) step back so the subject still fits across.
    const fit = Math.pow(Math.max(1, 1.45 / Math.max(0.2, aspect)), 0.75);
    const z = this.zoom[view] * (view === 'eye' ? 1 : fit);
    switch (view) {
      case 'fingerboard': {
        const x = Math.min(0.2, this.handX + 0.04);
        const target = vw(x, 0.006, 0.004);
        const pos = target.clone().add(vdir(-0.005, -0.1, 0.25).multiplyScalar(z));
        return { pos, target, up: vdir(0, 1, 0), fov: 38 };
      }
      case 'bow': {
        const target = vw(L - 0.055, 0.0, 0.004);
        const pos = target.clone().add(vdir(-0.13, 0.27, 0.045).multiplyScalar(z));
        return { pos, target, up: vdir(0, 0, 1), fov: 34 };
      }
      case 'eye': {
        const pos = RIG.eye.clone();
        const target = vw(0.17, 0.02, 0);
        pos.lerp(target, 1 - z);
        return { pos, target, up: V3(0, 1, 0), fov: 58 };
      }
      case 'full':
      default: {
        // The whole player, head to knees, with room above for the bow.
        const target = V3(0.06, 1.3, 0.16);
        const pos = target.clone().add(V3(-0.74, 0.22, 1.42).multiplyScalar(z));
        return { pos, target, up: V3(0, 1, 0), fov: 38 };
      }
    }
  }

  render() {
    const h = this.container.clientHeight;
    for (const pane of this.panes) {
      const r = pane.rect;
      const cam = pane.view === 'free' ? this.freeCam : pane.cam;
      // Cut-away: the head would block the bow close-up and sits on the eye camera.
      this.player.head.visible = pane.view !== 'bow' && pane.view !== 'eye';
      this.player.neck.visible = this.player.head.visible;
      // String names help on the fingerboard; elsewhere they only clutter the bow.
      const names = this.overlays.names && (pane.view === 'fingerboard' || pane.view === 'free');
      for (const sp of this.nameSprites) sp.visible = names;
      cam.aspect = r.w / Math.max(1, r.h);
      cam.updateProjectionMatrix();
      this.renderer.setViewport(r.x, h - r.y - r.h, r.w, r.h);
      this.renderer.setScissor(r.x, h - r.y - r.h, r.w, r.h);
      this.renderer.render(this.scene, cam);
    }
  }

  /** Auto-director: picks a view from what is about to happen, holding each for at least 3 s. */
  private lastAuto = { view: 'full' as ViewName, at: -10 };
  autoView(t: number): ViewName {
    const tl = this.tl;
    if (!tl) return 'full';
    if (t - this.lastAuto.at < 3 && Math.abs(t - this.lastAuto.at) < 30) return this.lastAuto.view;
    let view: ViewName = 'full';
    if (tl.shifts.some((s) => s.tStart > t && s.tStart < t + 1.2)) view = 'fingerboard';
    else if (tl.strokes.some((s) => s.t0 > t && s.t0 < t + 1.5 && s.flags.length)) view = 'bow';
    else {
      const upcoming = tl.notes.filter((n) => n.t0 > t && n.t0 < t + 1.5);
      const crossings = upcoming.filter((n, i) => i && n.strings[0] !== upcoming[i - 1].strings[0]).length;
      if (crossings >= 2) view = 'bow';
    }
    if (view !== this.lastAuto.view) this.lastAuto = { view, at: t };
    return this.lastAuto.view;
  }
  resetAuto() { this.lastAuto = { view: 'full', at: -10 }; }
}
