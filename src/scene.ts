import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/**
 * The rainforest stage: renderer, humid green atmosphere, dappled sun, and a
 * mossy floor. Knows nothing about how the forest is built — `setForest` just
 * drops a group onto the ground and frames the camera over the clearing.
 */
export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  private readonly sun: THREE.DirectionalLight;
  private current: THREE.Object3D | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene.background = makeSkyTexture();
    // Dense, humid haze swallows the far trees so the finite clearing reads as
    // an endless jungle.
    this.scene.fog = new THREE.FogExp2(0x35583f, 0.032);

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 300);
    this.camera.position.set(14, 6, 16);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 2;
    this.controls.maxDistance = 60;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.target.set(0, 2.5, 0);
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.35;

    this.addLights();
    this.sun = this.scene.getObjectByName('sun') as THREE.DirectionalLight;
    this.addGround();

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  private addLights(): void {
    // Green canopy-light from above, dark leaf-litter bounce from below.
    const hemi = new THREE.HemisphereLight(0x9ec79a, 0x231a10, 0.7);
    hemi.position.set(0, 20, 0);
    this.scene.add(hemi);

    // A steep, warm sun for shafts of light breaking through the roof.
    const sun = new THREE.DirectionalLight(0xfff1d2, 2.4);
    sun.name = 'sun';
    sun.position.set(8, 22, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 0.5;
    sun.shadow.camera.far = 70;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.03;
    this.scene.add(sun);
    this.scene.add(sun.target);

    // Cool fill so shadowed undergrowth doesn't crush to black.
    const fill = new THREE.DirectionalLight(0x7fa6c4, 0.45);
    fill.position.set(-10, 6, -8);
    this.scene.add(fill);
  }

  private addGround(): void {
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(60, 72),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 1,
        metalness: 0,
        map: makeFloorTexture(),
      })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
  }

  /** Place the forest, dispose of the old, and frame the camera over the clearing. */
  setForest(object: THREE.Object3D, radius: number): void {
    if (this.current) this.scene.remove(this.current);
    this.current = object;
    this.scene.add(object);

    this.controls.target.set(0, 2.4, 0);
    this.controls.minDistance = 2;
    this.controls.maxDistance = radius * 3;
    this.camera.position.set(radius * 0.9, 5.5, radius * 1.1);

    // Snug the sun's shadow frustum around the whole clearing.
    const r = radius * 1.05;
    this.sun.shadow.camera.left = -r;
    this.sun.shadow.camera.right = r;
    this.sun.shadow.camera.top = r;
    this.sun.shadow.camera.bottom = -r;
    this.sun.shadow.camera.updateProjectionMatrix();
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  render(): void {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}

/** Misty vertical gradient: pale light above, deep green haze at the horizon. */
function makeSkyTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#acc6a6');
  grad.addColorStop(0.5, '#6f9472');
  grad.addColorStop(1, '#35583f');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 8, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Mottled mossy leaf-litter so the forest floor isn't a flat colour. */
function makeFloorTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#2c3d27';
  ctx.fillRect(0, 0, 256, 256);
  // Deterministic blotches of moss and damp earth.
  let s = 0x1234abcd;
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const tints = ['#34491f', '#243a23', '#3d4a2a', '#1f2d1a', '#43492c'];
  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = tints[Math.floor(rnd() * tints.length)];
    ctx.globalAlpha = 0.25 + rnd() * 0.4;
    const r = 3 + rnd() * 16;
    ctx.beginPath();
    ctx.arc(rnd() * 256, rnd() * 256, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 10);
  return tex;
}
