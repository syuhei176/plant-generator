import * as THREE from 'three';

/**
 * Leaves as alpha-textured cards.
 *
 * A real-mesh leaf (central vein, fold, curl) costs ~24 triangles. For a dense
 * jungle that's the dominant polygon cost, so each leaf is instead a flat quad
 * (2 triangles) whose silhouette, veins and shading live in an alpha-cutout
 * texture — a ~12× polygon cut that lets the forest carry far more foliage. The
 * blade detail moves from geometry into the texture; per-instance tint (the leaf
 * colour) still rides on instanceColor and multiplies the card.
 */

/** A unit leaf quad along +Y, facing +Z, `widthFrac` wide. UVs map 0→1. */
export function buildLeafCard(widthFrac: number): THREE.BufferGeometry {
  const w = widthFrac / 2;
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
 * Paint a leaf silhouette into a texture: blade outline (shape `shapeP`), a
 * midrib, a few lateral veins and a base→tip gradient. RGB stays light so the
 * per-leaf instance colour drives the hue; the alpha channel is the cutout.
 *
 * @param shapeP 0 = lanceolate (widest past the middle) … 1 = ovate (widest low).
 */
export function makeLeafTexture(shapeP: number): THREE.Texture {
  const W = 96;
  const H = 128;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  const cx = W / 2;
  const bladeBottom = H * 0.9; // reserve the bottom strip for a short stalk
  const skew = THREE.MathUtils.lerp(1.5, 0.65, shapeP);
  const maxHalf = W * 0.46;
  const yOf = (s: number) => bladeBottom * (1 - s);
  const halfOf = (s: number) => Math.sin(Math.PI * Math.pow(s, skew)) * maxHalf;

  // Blade silhouette: up the left edge, back down the right.
  const N = 28;
  ctx.beginPath();
  ctx.moveTo(cx - halfOf(0), yOf(0));
  for (let i = 1; i <= N; i++) ctx.lineTo(cx - halfOf(i / N), yOf(i / N));
  for (let i = N; i >= 0; i--) ctx.lineTo(cx + halfOf(i / N), yOf(i / N));
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, bladeBottom, 0, 0);
  grad.addColorStop(0, '#cdd9b8'); // base, slightly darker
  grad.addColorStop(1, '#eef3e2'); // tip, lighter
  ctx.fillStyle = grad;
  ctx.fill();

  // Midrib + lateral veins, a touch darker so the tint reads as a vein network.
  ctx.strokeStyle = 'rgba(120, 140, 90, 0.55)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(cx, bladeBottom);
  ctx.lineTo(cx, yOf(1));
  ctx.stroke();
  ctx.lineWidth = 0.9;
  for (let i = 1; i <= 5; i++) {
    const s = i / 6;
    const y = yOf(s);
    const h = halfOf(s) * 0.82;
    ctx.beginPath();
    ctx.moveTo(cx, y + 4);
    ctx.lineTo(cx - h, y - h * 0.25);
    ctx.moveTo(cx, y + 4);
    ctx.lineTo(cx + h, y - h * 0.25);
    ctx.stroke();
  }

  // Short stalk.
  ctx.strokeStyle = '#b9c79a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, bladeBottom);
  ctx.lineTo(cx, H);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
