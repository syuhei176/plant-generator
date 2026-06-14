import * as THREE from 'three';
import type { Genome } from './genome';
import { Rng } from './rng';

/**
 * The growth skeleton: a tree of nodes plus the leaves and flowers hung on it.
 *
 * This module is the "L-system": a parametric, stochastic, bracketed rewriting
 * grammar expressed directly as a recursive turtle walk. Each call to `growAxis`
 * is one axis (a run of internodes); brackets ("[ … ]") become recursion.
 * The turtle carries an orthonormal frame {H,L,U} (heading / left / up) that is
 * rotated by phyllotaxis rolls and bent by tropisms as it advances.
 */

export interface PlantNode {
  pos: THREE.Vector3;
  /** Index of the parent node, or -1 for the root. */
  parent: number;
  order: number;
  /** Arc length from the root along the branch — drives the growth wavefront. */
  dist: number;
  /** Growth heading at this node (for orienting leaves & flowers). */
  dir: THREE.Vector3;
  /** Number of leaves in this node's subtree — sets branch girth (da Vinci). */
  weight: number;
  radius: number;
}

export interface LeafInstance {
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  normal: THREE.Vector3;
  birthDist: number;
  size: number;
  color: THREE.Color;
  /** Host node index (used to credit branch girth). */
  node: number;
}

export interface FlowerInstance {
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  birthDist: number;
  node: number;
}

export interface Skeleton {
  nodes: PlantNode[];
  leaves: LeafInstance[];
  flowers: FlowerInstance[];
  /** Total arc length: the growth front sweeps 0 → maxDist. */
  maxDist: number;
  /** Tallest point, for framing the camera. */
  height: number;
}

/** Sun / light direction that phototropism bends toward. */
const LIGHT_DIR = new THREE.Vector3(0.35, 1, 0.25).normalize();
const GRAVITY_DIR = new THREE.Vector3(0, -1, 0);
const MAX_NODES = 8000;
/**
 * Each leaf instance now paints a multi-blade cluster (see geometry/leaf.ts), so
 * far fewer cards cover the same canopy. Thinning the emitted leaf count is the
 * point — it slashes overdraw in the dense jungle, where fill rate (not polygon
 * count) caps the framerate.
 */
const LEAF_THIN = 0.55;

interface Frame {
  H: THREE.Vector3;
  L: THREE.Vector3;
  U: THREE.Vector3;
}

function cloneFrame(f: Frame): Frame {
  return { H: f.H.clone(), L: f.L.clone(), U: f.U.clone() };
}

/** Rotate the whole frame so the heading bends `angle` toward `target`. */
const _axis = new THREE.Vector3();
function bend(f: Frame, target: THREE.Vector3, angle: number): void {
  if (Math.abs(angle) < 1e-5) return;
  _axis.crossVectors(f.H, target);
  if (_axis.lengthSq() < 1e-8) return;
  _axis.normalize();
  f.H.applyAxisAngle(_axis, angle).normalize();
  f.L.applyAxisAngle(_axis, angle).normalize();
  f.U.applyAxisAngle(_axis, angle).normalize();
}

function roll(f: Frame, angle: number): void {
  f.L.applyAxisAngle(f.H, angle).normalize();
  f.U.applyAxisAngle(f.H, angle).normalize();
}

function pitch(f: Frame, angle: number): void {
  f.H.applyAxisAngle(f.L, angle).normalize();
  f.U.applyAxisAngle(f.L, angle).normalize();
}

export function buildSkeleton(g: Genome): Skeleton {
  // Structure and leaf detail draw from independent RNGs, so tuning leaf
  // appearance never perturbs the branch topology (and vice versa).
  const r = new Rng(g.seed ^ 0x5bd1e995);
  const rLeaf = new Rng(g.seed ^ 0x9e3779b1);
  const nodes: PlantNode[] = [];
  let leaves: LeafInstance[] = [];
  const flowers: FlowerInstance[] = [];

  const root: PlantNode = {
    pos: new THREE.Vector3(0, 0, 0),
    parent: -1,
    order: 0,
    dist: 0,
    dir: new THREE.Vector3(0, 1, 0),
    weight: 0,
    radius: g.baseRadius,
  };
  nodes.push(root);

  const startFrame: Frame = {
    H: new THREE.Vector3(0, 1, 0),
    L: new THREE.Vector3(1, 0, 0),
    U: new THREE.Vector3(0, 0, 1),
  };

  growAxis(g, r, rLeaf, nodes, leaves, flowers, startFrame, 0, 0, 1);
  leaves = thinLeaves(leaves);

  computeWeightsAndRadii(g, nodes, leaves, flowers);

  let maxDist = 0;
  let height = 0;
  for (const n of nodes) {
    if (n.dist > maxDist) maxDist = n.dist;
    if (n.pos.y > height) height = n.pos.y;
  }

  return { nodes, leaves, flowers, maxDist: maxDist || 1, height: height || 1 };
}

function growAxis(
  g: Genome,
  r: Rng,
  rLeaf: Rng,
  nodes: PlantNode[],
  leaves: LeafInstance[],
  flowers: FlowerInstance[],
  frame: Frame,
  order: number,
  parentIndex: number,
  vigor: number
): void {
  if (vigor < 0.14 || order > g.maxOrder || nodes.length >= MAX_NODES) return;

  const count = Math.max(2, g.internodes - order);
  const lengthScale = g.baseLength * Math.pow(g.lengthDecay, order) * vigor;
  let prevIndex = parentIndex;

  for (let i = 0; i < count; i++) {
    if (nodes.length >= MAX_NODES) return;

    // Internodes shorten toward the tip of the axis.
    const len = lengthScale * (1 - 0.25 * (i / count));

    // Bend the heading: gravity, light, and a little organic wandering.
    bend(frame, GRAVITY_DIR, g.gravitropism * len);
    bend(frame, LIGHT_DIR, g.phototropism * len);
    pitch(frame, r.jitter(g.wiggle));
    roll(frame, r.jitter(g.wiggle));

    const parent = nodes[prevIndex];
    const pos = parent.pos.clone().addScaledVector(frame.H, len);
    const node: PlantNode = {
      pos,
      parent: prevIndex,
      order,
      dist: parent.dist + len,
      dir: frame.H.clone(),
      weight: 0,
      radius: g.tipRadius,
    };
    const nodeIndex = nodes.length;
    nodes.push(node);
    prevIndex = nodeIndex;

    // Phyllotaxis: spiral the frame around the stem before placing organs.
    roll(frame, g.phyllotaxis + r.jitter(g.rollJitter));

    // Keep the lower trunk bare, but let the upper trunk and all side branches
    // carry leaves so the canopy closes over the leader instead of leaving a
    // bare pole sticking out the top.
    const trunkBare = order === 0 && i < count * 0.6;
    if (g.hasLeaves && !trunkBare && rLeaf.chance(g.leafDensity * LEAF_THIN)) {
      leaves.push(makeLeaf(g, rLeaf, frame, node, nodeIndex));
    }

    // Lateral branches ("[ … ]"): probability falls off with order to bound size.
    const branchChance = g.branchChance * Math.pow(0.82, order);
    const canBranch = order < g.maxOrder && i > 0 && i < count - 1;
    if (canBranch && r.chance(branchChance)) {
      const n = g.branchesPerNode;
      for (let b = 0; b < n; b++) {
        const child = cloneFrame(frame);
        roll(child, (b / n) * Math.PI * 2 + r.jitter(g.rollJitter));
        pitch(child, g.branchPitch + r.jitter(g.pitchJitter));
        growAxis(
          g,
          r,
          rLeaf,
          nodes,
          leaves,
          flowers,
          child,
          order + 1,
          nodeIndex,
          vigor * 0.62
        );
      }
    }
  }

  // Terminal organ: a bloom at the branch tip, or a leafy rosette that fills out
  // the canopy at the growing tips.
  const tip = nodes[prevIndex];
  if (g.hasFlowers && order >= Math.max(1, g.maxOrder - 1)) {
    flowers.push({
      pos: tip.pos.clone(),
      dir: frame.H.clone(),
      birthDist: tip.dist,
      node: prevIndex,
    });
  } else if (g.hasLeaves && prevIndex !== parentIndex) {
    // Terminal rosette: fan the leaves out in 3D — each at a fresh golden-angle
    // azimuth AND a distinct elevation — so they radiate like a real whorl
    // instead of stacking into one flat, self-intersecting disk.
    const cluster = 1 + Math.round(g.leafDensity * 3 * LEAF_THIN);
    for (let c = 0; c < cluster; c++) {
      roll(frame, g.phyllotaxis + rLeaf.jitter(g.rollJitter));
      const spread = cluster > 1 ? (c / (cluster - 1) - 0.5) * 0.9 : 0;
      leaves.push(makeLeaf(g, rLeaf, frame, tip, prevIndex, spread));
    }
  }
}

function makeLeaf(
  g: Genome,
  r: Rng,
  frame: Frame,
  node: PlantNode,
  nodeIndex: number,
  extraPitch = 0
): LeafInstance {
  // Petiole points outward from the stem, tilted by leafAngle (plus a per-leaf
  // jitter and an optional rosette spread) so no two leaves sit at exactly the
  // same attitude.
  const leafFrame = cloneFrame(frame);
  roll(leafFrame, r.jitter(0.35));
  pitch(leafFrame, g.leafAngle + extraPitch + r.jitter(0.18));
  const hueShift = r.jitter(g.leafHueVariance);
  const color = new THREE.Color().setHSL(
    (g.leafHue + hueShift + 1) % 1,
    g.leafSaturation,
    g.leafLightness * r.range(0.82, 1.05)
  );
  return {
    pos: node.pos.clone(),
    dir: leafFrame.H.clone(),
    normal: leafFrame.U.clone(),
    birthDist: node.dist,
    size: g.leafSize * r.range(0.8, 1.15),
    color,
    node: nodeIndex,
  };
}

/**
 * Thin out leaves that would visibly interpenetrate: when two blades sit close
 * together AND face nearly the same way, the second reads as clipping through
 * the first, so we drop it. A coarse spatial hash keeps this near-linear.
 */
function thinLeaves(leaves: LeafInstance[]): LeafInstance[] {
  if (leaves.length === 0) return leaves;

  let avgSize = 0;
  for (const leaf of leaves) avgSize += leaf.size;
  avgSize /= leaves.length;

  const cell = avgSize * 0.7;
  const grid = new Map<string, { c: THREE.Vector3; n: THREE.Vector3 }[]>();
  const kept: LeafInstance[] = [];
  const center = new THREE.Vector3();

  const keyOf = (x: number, y: number, z: number) =>
    `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;

  for (const leaf of leaves) {
    // Sample the blade's mid-point, where overlaps actually show.
    center.copy(leaf.pos).addScaledVector(leaf.dir, leaf.size * 0.55);
    const minDist = leaf.size * 0.33;
    const cx = Math.floor(center.x / cell);
    const cy = Math.floor(center.y / cell);
    const cz = Math.floor(center.z / cell);

    let crowded = false;
    for (let dx = -1; dx <= 1 && !crowded; dx++) {
      for (let dy = -1; dy <= 1 && !crowded; dy++) {
        for (let dz = -1; dz <= 1 && !crowded; dz++) {
          const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
          if (!bucket) continue;
          for (const o of bucket) {
            if (
              center.distanceTo(o.c) < minDist &&
              Math.abs(leaf.normal.dot(o.n)) > 0.72
            ) {
              crowded = true;
              break;
            }
          }
        }
      }
    }

    if (crowded) continue;
    kept.push(leaf);
    const key = keyOf(center.x, center.y, center.z);
    const bucket = grid.get(key);
    const entry = { c: center.clone(), n: leaf.normal.clone() };
    if (bucket) bucket.push(entry);
    else grid.set(key, [entry]);
  }

  return kept;
}

/**
 * Second pass: branch girth from leaf load (da Vinci's rule, smoothed).
 * Children are always created after their parent, so iterating nodes in reverse
 * accumulates each subtree's leaf weight into its parent.
 */
function computeWeightsAndRadii(
  g: Genome,
  nodes: PlantNode[],
  leaves: LeafInstance[],
  flowers: FlowerInstance[]
): void {
  for (const n of nodes) n.weight = 0.3; // baseline girth for bare twigs
  for (const leaf of leaves) nodes[leaf.node].weight += 1;
  for (const flower of flowers) nodes[flower.node].weight += 1.5;

  for (let i = nodes.length - 1; i > 0; i--) {
    const n = nodes[i];
    nodes[n.parent].weight += n.weight;
  }

  const rootWeight = nodes[0].weight;
  for (const n of nodes) {
    const t = Math.pow(n.weight / rootWeight, 1 / 2.5);
    n.radius = g.tipRadius + (g.baseRadius - g.tipRadius) * t;
  }
}
