import * as THREE from 'three';

/**
 * Leaves as alpha-textured cluster cards.
 *
 * A real-mesh leaf (central vein, fold, curl) costs ~24 triangles. For a dense
 * jungle that's the dominant polygon cost, so each leaf is instead a flat quad
 * (2 triangles) whose silhouette, veins and shading live in an alpha-cutout
 * texture — a ~12× polygon cut that lets the forest carry far more foliage.
 *
 * The card paints not one blade but a small CLUSTER (a central blade flanked by
 * two smaller leaflets). One instanced quad therefore reads as a leafy sprig, so
 * the skeleton can emit far fewer leaf instances for the same canopy coverage —
 * the real win in a fill-rate-bound scene, where overdraw from layered cards
 * (not polygon count) sets the framerate. Per-instance tint still rides on
 * instanceColor and multiplies the whole sprig.
 */

/** How much wider the cluster card is than a single blade, to hold the leaflets. */
const CLUSTER_SPREAD = 1.5;

/** A unit leaf-cluster quad along +Y, facing +Z, `widthFrac` wide. UVs map 0→1. */
export function buildLeafCard(widthFrac: number): THREE.BufferGeometry {
  const w = (widthFrac * CLUSTER_SPREAD) / 2;
  const geom = new THREE.BufferGeometry();
  // (x, y): base at y=0 (attaches to the node), tip at y=1.
  geom.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-w, 0, 0, w, 0, 0, -w, 1, 0, w, 1, 0], 3)
  );
  geom.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
  geom.setIndex([0, 1, 3, 0, 3, 2]);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Paint a leaf-cluster silhouette into a texture: a central blade (shape
 * `shapeP`) flanked by two smaller leaflets, each with a midrib, a few lateral
 * veins and a base→tip gradient. RGB stays light so the per-leaf instance colour
 * drives the hue; the alpha channel is the cutout.
 *
 * @param shapeP 0 = lanceolate (widest past the middle) … 1 = ovate (widest low).
 */
export function makeLeafTexture(shapeP: number): THREE.Texture {
  const W = 144;
  const H = 128;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  const baseX = W / 2;
  const baseY = H * 0.92; // reserve the bottom strip for a short stalk
  const skew = THREE.MathUtils.lerp(1.5, 0.65, shapeP);

  // A short shared stalk (petiole) under the whole sprig.
  ctx.strokeStyle = '#b9c79a';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(baseX, baseY);
  ctx.lineTo(baseX, H);
  ctx.stroke();

  // Two flanking leaflets first (so the central blade overlaps them), then centre.
  const fullHalf = W * 0.165;
  drawBlade(ctx, baseX, baseY, baseY * 0.78, fullHalf * 0.82, skew, -0.36);
  drawBlade(ctx, baseX, baseY, baseY * 0.78, fullHalf * 0.82, skew, 0.36);
  drawBlade(ctx, baseX, baseY, baseY * 0.99, fullHalf * 1.15, skew, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Paint one blade rooted at (baseX, baseY) in canvas space, rising upward and
 * rotated by `angle` radians (0 = straight up). `height` is the blade length and
 * `halfMax` its widest half-width; `skew` shifts where the blade is widest.
 */
function drawBlade(
  ctx: CanvasRenderingContext2D,
  baseX: number,
  baseY: number,
  height: number,
  halfMax: number,
  skew: number,
  angle: number
): void {
  ctx.save();
  ctx.translate(baseX, baseY);
  ctx.rotate(angle);

  const N = 24;
  const yOf = (s: number) => -height * s; // canvas up is -y
  const halfOf = (s: number) => Math.sin(Math.PI * Math.pow(s, skew)) * halfMax;

  // Blade silhouette: up the left edge, back down the right.
  ctx.beginPath();
  ctx.moveTo(-halfOf(0), yOf(0));
  for (let i = 1; i <= N; i++) ctx.lineTo(-halfOf(i / N), yOf(i / N));
  for (let i = N; i >= 0; i--) ctx.lineTo(halfOf(i / N), yOf(i / N));
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, 0, 0, -height);
  grad.addColorStop(0, '#cdd9b8'); // base, slightly darker
  grad.addColorStop(1, '#eef3e2'); // tip, lighter
  ctx.fillStyle = grad;
  ctx.fill();

  // Midrib + lateral veins, a touch darker so the tint reads as a vein network.
  ctx.strokeStyle = 'rgba(120, 140, 90, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, -height);
  ctx.stroke();
  ctx.lineWidth = 0.8;
  for (let i = 1; i <= 4; i++) {
    const s = i / 5;
    const y = yOf(s);
    const h = halfOf(s) * 0.82;
    ctx.beginPath();
    ctx.moveTo(0, y + 4);
    ctx.lineTo(-h, y - h * 0.25);
    ctx.moveTo(0, y + 4);
    ctx.lineTo(h, y - h * 0.25);
    ctx.stroke();
  }

  ctx.restore();
}
