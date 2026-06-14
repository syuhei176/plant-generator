import * as THREE from 'three';

/**
 * A single leaf as a unit-length mesh growing along +Y, lying roughly in the XY
 * plane with its face toward +Z. The blade sits on a short petiole so it starts
 * away from the stem node (which keeps clustered leaves from all piling onto the
 * same point). Three columns (left edge / midrib / right edge) give a central
 * vein crease and gently down-curled edges, and the whole blade arches so the
 * tip lifts — enough relief to read as a real leaf and to keep neighbouring
 * blades from lying flat against each other. Width and outline come from the
 * genome, so one geometry is shared (instanced) across every leaf of a plant.
 *
 * @param shapeP    0 = lanceolate (widest past the middle) … 1 = ovate/heart
 *                  (widest near the base).
 * @param widthFrac blade width as a fraction of its length.
 */
export function buildLeafGeometry(
  shapeP: number,
  widthFrac: number
): THREE.BufferGeometry {
  const rows = 12;
  const pet = 0.16; // petiole length as a fraction of the whole
  const skew = THREE.MathUtils.lerp(1.5, 0.65, shapeP); // moves the widest point
  const positions: number[] = [];
  const indices: number[] = [];

  // Petiole: a thin stalk from the node (y=0) up to the blade base (y=pet).
  const sw = 0.012;
  positions.push(-sw, 0, 0, sw, 0, 0, -sw, pet, 0, sw, pet, 0);
  indices.push(0, 1, 3, 0, 3, 2);
  const bladeStart = positions.length / 3;

  // Blade: rows of (left edge, midrib, right edge) over y ∈ [pet, 1].
  for (let j = 0; j <= rows; j++) {
    const s = j / rows;
    const y = pet + s * (1 - pet);
    const profile = Math.sin(Math.PI * Math.pow(s, skew)); // 0 at base & tip
    const half = 0.5 * widthFrac * profile;
    const arch = 0.12 * s * s; // whole blade lifts toward the tip
    const crease = arch + 0.06 * profile; // midrib raised
    const edge = arch - 0.05 * profile; // edges curl back down

    positions.push(-half, y, edge);
    positions.push(0, y, crease);
    positions.push(half, y, edge);
  }

  for (let j = 0; j < rows; j++) {
    const a = bladeStart + j * 3;
    const b = bladeStart + (j + 1) * 3;
    indices.push(a, a + 1, b + 1, a, b + 1, b); // left quad
    indices.push(a + 1, a + 2, b + 2, a + 1, b + 2, b + 1); // right quad
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}
