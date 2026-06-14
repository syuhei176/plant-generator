import * as THREE from 'three';
import type { Genome } from '../genome';

/**
 * A radially symmetric bloom built once per plant and instanced at every branch
 * tip. The flower faces +Y in local space; `petalCount` teardrop petals splay
 * outward and tilt up into a cup, with a small contrasting center disc. Colours
 * are baked as vertex colours so a single material renders petals and center.
 */
export function buildFlowerGeometry(g: Genome): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const petal = new THREE.Color().setHSL(
    g.flowerHue,
    g.flowerSaturation,
    g.flowerLightness
  );
  const center = new THREE.Color().setHSL(
    (g.flowerHue + 0.12) % 1,
    Math.min(1, g.flowerSaturation * 0.7),
    Math.max(0.32, g.flowerLightness - 0.28)
  );

  const cup = Math.PI / 3.4; // upward tilt of each petal
  const cosC = Math.cos(cup);
  const sinC = Math.sin(cup);
  const len = 1;
  const wid = 0.42;
  const baseUp = 0.12;

  const pushVert = (x: number, y: number, z: number, c: THREE.Color) => {
    positions.push(x, y, z);
    colors.push(c.r, c.g, c.b);
    return positions.length / 3 - 1;
  };

  for (let k = 0; k < g.petalCount; k++) {
    const ang = (k / g.petalCount) * Math.PI * 2;
    const rx = Math.cos(ang);
    const rz = Math.sin(ang);
    const tx = -Math.sin(ang); // tangent (petal width direction)
    const tz = Math.cos(ang);

    const base = pushVert(rx * 0.1, baseUp, rz * 0.1, petal);
    const midR = 0.55 * len;
    const mx = rx * midR * cosC;
    const my = baseUp + midR * sinC;
    const mz = rz * midR * cosC;
    const left = pushVert(mx + tx * wid, my, mz + tz * wid, petal);
    const right = pushVert(mx - tx * wid, my, mz - tz * wid, petal);
    const tip = pushVert(rx * len * cosC, baseUp + len * sinC, rz * len * cosC, petal);

    indices.push(base, left, tip, base, tip, right);
  }

  // Center disc: a little fan slightly above the petal bases.
  const cy = baseUp + 0.06;
  const hub = pushVert(0, cy + 0.04, 0, center);
  const ringStart = positions.length / 3;
  const ringN = 8;
  const cr = 0.2;
  for (let k = 0; k < ringN; k++) {
    const a = (k / ringN) * Math.PI * 2;
    pushVert(Math.cos(a) * cr, cy, Math.sin(a) * cr, center);
  }
  for (let k = 0; k < ringN; k++) {
    indices.push(hub, ringStart + k, ringStart + ((k + 1) % ringN));
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}
