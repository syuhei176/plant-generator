import * as THREE from 'three';
import { Rng } from './rng';
import { type Layer, type Species, speciesOfLayer } from './species';

/**
 * Lays out a rainforest: a deterministic scatter of plant instances across a
 * square clearing, stratum by stratum. The forest is fully described by
 * (seed, density) — same inputs, same forest, bit for bit — and is just a list
 * of lightweight placements; turning them into meshes is `forestMesh`'s job.
 */

/** One placed plant: a species template re-seeded and posed on the ground. */
export interface PlantInstance {
  species: Species;
  /** Per-plant seed so every individual of a species differs. */
  seed: number;
  /** Foot of the plant on the ground plane (y = 0). */
  position: THREE.Vector3;
  rotationY: number;
  scale: number;
  /**
   * Growth-front delay in world arc-length units. The single growth wavefront
   * sweeps outward from the centre; a plant only begins unfurling once the front
   * has travelled `delay`, so life visibly spreads across the clearing.
   */
  delay: number;
}

export interface Forest {
  instances: PlantInstance[];
  /** Half-extent of the scattered area (world units). */
  radius: number;
}

interface LayerPlan {
  layer: Layer;
  /** Grid cell size — smaller packs plants tighter. */
  cell: number;
  /** Base chance a cell is occupied (scaled by the density control). */
  fill: number;
  scale: [number, number];
  /** Extra delay so lower strata sprout before the giants rise over them. */
  bias: number;
}

const RADIUS = 13;
/** Delay accrued per world unit of distance from the centre. */
const SPREAD = 0.32;

const PLANS: LayerPlan[] = [
  { layer: 'floor', cell: 1.7, fill: 0.34, scale: [0.4, 0.8], bias: 0 },
  { layer: 'understory', cell: 3.0, fill: 0.42, scale: [0.55, 0.95], bias: 0.4 },
  { layer: 'canopy', cell: 5.5, fill: 0.62, scale: [0.9, 1.4], bias: 0.9 },
];

/** Build a rainforest. `density` (≈0.5–5) scales how packed each stratum is. */
export function buildForest(seed: number, density: number): Forest {
  const r = new Rng(seed ^ 0x9e3779b9);
  const instances: PlantInstance[] = [];

  for (const plan of PLANS) {
    const pool = speciesOfLayer(plan.layer);
    if (pool.length === 0) continue;
    const jitter = plan.cell * 0.42;

    for (let gx = -RADIUS; gx <= RADIUS; gx += plan.cell) {
      for (let gz = -RADIUS; gz <= RADIUS; gz += plan.cell) {
        // Expected plants for this cell. Unlike a single occupancy chance this
        // has no one-per-cell ceiling, so density scales linearly past the old
        // saturation point: the whole fractional part is a probability and any
        // integer part stacks extra plants into the cell.
        const lambda = plan.fill * density;
        let n = Math.floor(lambda);
        if (r.chance(lambda - n)) n++;

        for (let p = 0; p < n; p++) {
          const x = gx + r.jitter(jitter);
          const z = gz + r.jitter(jitter);
          if (Math.hypot(x, z) > RADIUS) continue;

          const sp = pickSpecies(r, pool);
          const dist = Math.hypot(x, z);
          instances.push({
            species: sp,
            seed: (r.int(1, 0x7fffffff) ^ Math.imul(sp.genome.seed, 0x85ebca6b)) >>> 0,
            position: new THREE.Vector3(x, 0, z),
            rotationY: r.range(0, Math.PI * 2),
            scale: r.range(plan.scale[0], plan.scale[1]),
            delay: dist * SPREAD + plan.bias,
          });
        }
      }
    }
  }

  return { instances, radius: RADIUS };
}

/** Uniform pick, but the first species of a layer is the most common one. */
function pickSpecies(r: Rng, pool: Species[]): Species {
  // Bias slightly toward the front of the pool so each layer has a dominant
  // species with rarer companions — more like a real forest community.
  const t = r.next() * r.next();
  return pool[Math.floor(t * pool.length)];
}
