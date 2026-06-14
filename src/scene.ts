import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/**
 * The viewing stage: renderer, camera, lighting and ground. Knows nothing about
 * plants — `setPlant` just swaps what sits on the ground and reframes the camera.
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
    this.renderer.toneMappingExposure = 1.15;

    this.scene.background = makeSkyTexture();
    this.scene.fog = new THREE.Fog(0xd9e6f2, 12, 36);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.05, 200);
    this.camera.position.set(3.2, 2.4, 4.6);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.6;
    this.controls.maxDistance = 30;
    this.controls.maxPolarAngle = Math.PI * 0.52;
    this.controls.target.set(0, 1.1, 0);
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.6;

    this.addLights();
    this.sun = this.scene.getObjectByName('sun') as THREE.DirectionalLight;
    this.addGround();

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  private addLights(): void {
    const hemi = new THREE.HemisphereLight(0xbcd6ff, 0x6a5638, 0.55);
    hemi.position.set(0, 10, 0);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff2dc, 2.6);
    sun.name = 'sun';
    sun.position.set(5, 9, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 0.5;
    sun.shadow.camera.far = 40;
    sun.shadow.camera.left = -6;
    sun.shadow.camera.right = 6;
    sun.shadow.camera.top = 8;
    sun.shadow.camera.bottom = -2;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);
    this.scene.add(sun.target);

    const fill = new THREE.DirectionalLight(0xaecbff, 0.5);
    fill.position.set(-6, 4, -5);
    this.scene.add(fill);
  }

  private addGround(): void {
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(16, 64),
      new THREE.MeshStandardMaterial({
        color: 0x5b6b4a,
        roughness: 1,
        metalness: 0,
        transparent: true,
        alphaMap: makeRadialFade(),
      })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
  }

  /** Place a new plant, dispose of the old, and frame the camera to its height. */
  setPlant(object: THREE.Object3D, height: number): void {
    if (this.current) this.scene.remove(this.current);
    this.current = object;
    this.scene.add(object);

    const target = Math.max(0.4, height * 0.5);
    this.controls.target.set(0, target, 0);
    this.controls.minDistance = Math.max(0.6, height * 0.3);
    const dist = Math.max(2.5, height * 1.7);
    this.camera.position.set(dist * 0.6, target + height * 0.35, dist * 0.85);

    // Keep the sun shadow frustum snug around the plant.
    const r = Math.max(3, height * 0.9);
    this.sun.shadow.camera.left = -r;
    this.sun.shadow.camera.right = r;
    this.sun.shadow.camera.top = height * 1.3 + 1;
    this.sun.shadow.camera.bottom = -1;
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

/** Vertical gradient sky used as the scene background. */
function makeSkyTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#aeccf0');
  grad.addColorStop(0.55, '#d6e6f3');
  grad.addColorStop(1, '#eef3ea');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 8, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Radial alpha so the ground disc fades softly into the sky at its rim. */
function makeRadialFade(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 10, 128, 128, 128);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}
