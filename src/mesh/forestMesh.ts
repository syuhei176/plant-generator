import * as THREE from 'three';
import type { Forest, PlantInstance } from '../forest';
import { buildSkeleton, type Skeleton } from '../skeleton';
import { buildLeafCard, makeLeafTexture } from '../geometry/leaf';
import { buildFlowerGeometry } from '../geometry/flower';

/**
 * Bakes a whole rainforest into a handful of GPU meshes and animates its growth
 * with one global wavefront.
 *
 * The trick that makes a dense jungle cheap: instead of one mesh per plant, every
 * trunk/branch in the forest is transformed into world space and merged into a
 * SINGLE geometry (bark colour rides along as a vertex attribute). Leaves and
 * flowers are pooled per species into instanced meshes. So the draw-call count is
 * ~ (1 branch mesh + one instanced mesh per species) regardless of plant count.
 *
 * Growth still rides a single `uGrowth` uniform. Each plant's per-plant `delay`
 * is folded directly into the arc-length attributes (`aParentDist`, `aNodeDist`,
 * `aBirth`), so as `uGrowth` advances 0 → maxFront a wave of sprouting sweeps
 * outward across the clearing — no per-plant uniforms, no per-frame CPU work.
 */

const RADIAL_SEGMENTS = 8;
const LEAF_BLOOM = 0.3; // arc-length over which a leaf/flower unfurls

export interface ForestMesh {
  group: THREE.Group;
  /** The growth front sweeps 0 → maxFront to fill the whole forest. */
  maxFront: number;
  counts: { plants: number; leaves: number; flowers: number; branchVerts: number };
  update(front: number, time: number): void;
  dispose(): void;
}

interface Built {
  inst: PlantInstance;
  skel: Skeleton;
  matrix: THREE.Matrix4;
}

/** Per-species pool of instanced organs being filled in across all its plants. */
interface OrganBatch {
  leafMesh: THREE.InstancedMesh;
  leafBirth: Float32Array;
  leafPtr: number;
  flowerMesh: THREE.InstancedMesh | null;
  flowerBirth: Float32Array;
  flowerPtr: number;
}

const _q = new THREE.Quaternion();
const _basis = new THREE.Matrix4();
const _mLocal = new THREE.Matrix4();
const _mWorld = new THREE.Matrix4();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const _yUp = new THREE.Vector3(0, 1, 0);

export function buildForestMesh(forest: Forest): ForestMesh {
  const growthU = { value: 0 };
  const timeU = { value: 0 };
  const disposables: { dispose(): void }[] = [];
  const group = new THREE.Group();

  // ── Pass A: grow every skeleton, pose it, and tally organ counts ───────────
  const built: Built[] = [];
  const leafCount = new Map<string, number>();
  const flowerCount = new Map<string, number>();
  let upperBoundSegs = 0;

  for (const inst of forest.instances) {
    const skel = buildSkeleton({ ...inst.species.genome, seed: inst.seed });
    _euler.set(0, inst.rotationY, 0);
    const matrix = new THREE.Matrix4().compose(
      inst.position,
      _q.setFromEuler(_euler),
      _scale.setScalar(inst.scale)
    );
    built.push({ inst, skel, matrix });
    upperBoundSegs += skel.nodes.length - 1;

    const id = inst.species.id;
    leafCount.set(id, (leafCount.get(id) ?? 0) + skel.leaves.length);
    if (skel.flowers.length > 0) {
      flowerCount.set(id, (flowerCount.get(id) ?? 0) + skel.flowers.length);
    }
  }

  // ── Per-species instanced organ meshes (one leaf geometry per species) ─────
  const batches = new Map<string, OrganBatch>();
  let totalLeaves = 0;
  let totalFlowers = 0;
  for (const inst of forest.instances) {
    const id = inst.species.id;
    if (batches.has(id)) continue;
    const g = inst.species.genome;

    const nLeaf = leafCount.get(id) ?? 0;
    const leafGeom = buildLeafCard(g.leafWidth);
    const leafTex = makeLeafTexture(g.leafShape);
    const leafMat = makeLeafMaterial(growthU, timeU, leafTex);
    const leafMesh = new THREE.InstancedMesh(leafGeom, leafMat, Math.max(1, nLeaf));
    leafMesh.count = nLeaf;
    leafMesh.frustumCulled = false;
    leafMesh.receiveShadow = true;
    const leafBirth = new Float32Array(Math.max(1, nLeaf));
    leafGeom.setAttribute('aBirth', new THREE.InstancedBufferAttribute(leafBirth, 1));
    disposables.push(leafGeom, leafMat, leafTex);
    if (nLeaf > 0) group.add(leafMesh);
    totalLeaves += nLeaf;

    let flowerMesh: THREE.InstancedMesh | null = null;
    let flowerBirth = new Float32Array(1);
    const nFlower = flowerCount.get(id) ?? 0;
    if (nFlower > 0) {
      const flowerGeom = buildFlowerGeometry(g);
      const flowerMat = makeFlowerMaterial(growthU, timeU);
      flowerMesh = new THREE.InstancedMesh(flowerGeom, flowerMat, nFlower);
      flowerMesh.frustumCulled = false;
      flowerBirth = new Float32Array(nFlower);
      flowerGeom.setAttribute(
        'aBirth',
        new THREE.InstancedBufferAttribute(flowerBirth, 1)
      );
      disposables.push(flowerGeom, flowerMat);
      group.add(flowerMesh);
      totalFlowers += nFlower;
    }

    batches.set(id, {
      leafMesh,
      leafBirth,
      leafPtr: 0,
      flowerMesh,
      flowerBirth,
      flowerPtr: 0,
    });
  }

  // ── Pass B: emit merged branch geometry + fill the organ instances ─────────
  const vertsPerSeg = RADIAL_SEGMENTS * 2;
  const maxVerts = upperBoundSegs * vertsPerSeg;
  const position = new Float32Array(maxVerts * 3);
  const normal = new Float32Array(maxVerts * 3);
  const aBase = new Float32Array(maxVerts * 3);
  const aBark = new Float32Array(maxVerts * 3);
  const aParentDist = new Float32Array(maxVerts);
  const aNodeDist = new Float32Array(maxVerts);
  const aShade = new Float32Array(maxVerts);
  const aYouth = new Float32Array(maxVerts);
  const indices: number[] = [];

  let seg = 0;
  let maxFront = 1;
  for (let bi = 0; bi < built.length; bi++) {
    seg = emitBranches(built[bi], bi, seg, vertsPerSeg, {
      position,
      normal,
      aBase,
      aBark,
      aParentDist,
      aNodeDist,
      aShade,
      aYouth,
      indices,
    });
    maxFront = Math.max(
      maxFront,
      emitOrgans(built[bi], batches.get(built[bi].inst.species.id)!)
    );
  }
  // Branch tips reach as far as the largest baked node distance.
  for (let i = 0; i < seg * vertsPerSeg; i++) {
    if (aNodeDist[i] > maxFront) maxFront = aNodeDist[i];
  }

  const branch = buildBranchMesh(
    { position, normal, aBase, aBark, aParentDist, aNodeDist, aShade, aYouth, indices },
    seg * vertsPerSeg,
    growthU,
    timeU
  );
  group.add(branch.mesh);
  disposables.push(branch.geometry, branch.material);

  for (const b of batches.values()) {
    b.leafMesh.instanceMatrix.needsUpdate = true;
    if (b.leafMesh.instanceColor) b.leafMesh.instanceColor.needsUpdate = true;
    if (b.flowerMesh) b.flowerMesh.instanceMatrix.needsUpdate = true;
  }

  return {
    group,
    maxFront,
    counts: {
      plants: built.length,
      leaves: totalLeaves,
      flowers: totalFlowers,
      branchVerts: seg * vertsPerSeg,
    },
    update(front, time) {
      growthU.value = front;
      timeU.value = time;
    },
    dispose() {
      for (const d of disposables) d.dispose();
      group.clear();
    },
  };
}

// ── Branch emission ─────────────────────────────────────────────────────────

interface BranchArrays {
  position: Float32Array;
  normal: Float32Array;
  aBase: Float32Array;
  aBark: Float32Array;
  aParentDist: Float32Array;
  aNodeDist: Float32Array;
  aShade: Float32Array;
  aYouth: Float32Array;
  indices: number[];
}

const _up = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _u = new THREE.Vector3();
const _v = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _pt = new THREE.Vector3();
const _nrm = new THREE.Vector3();
const _parentWorld = new THREE.Vector3();
const _bark = new THREE.Color();

function emitBranches(
  b: Built,
  instIndex: number,
  segStart: number,
  vertsPerSeg: number,
  arr: BranchArrays
): number {
  const g = b.inst.species.genome;
  const { matrix } = b;
  const nodes = b.skel.nodes;
  const sc = b.inst.scale;
  const delay = b.inst.delay;
  _bark.setHSL(g.barkHue, g.barkSaturation, g.barkLightness);

  let seg = segStart;
  for (let i = 1; i < nodes.length; i++) {
    const node = nodes[i];
    const parent = nodes[node.parent];

    _dir.subVectors(node.pos, parent.pos);
    const segLen = _dir.length();
    if (segLen < 1e-6) continue;
    _dir.divideScalar(segLen);

    // Stable cross-section basis perpendicular to the (local) segment.
    _up.set(0, 1, 0);
    if (Math.abs(_dir.dot(_up)) > 0.95) _up.set(1, 0, 0);
    _u.crossVectors(_up, _dir).normalize();
    _v.crossVectors(_dir, _u).normalize();

    // Deterministic per-segment mottle (varied per plant so bark isn't uniform).
    const hash = (((i + instIndex * 9973) * 2654435761) >>> 0) / 0xffffffff;
    const mottle = 1 + (hash - 0.5) * 0.16;

    _parentWorld.copy(parent.pos).applyMatrix4(matrix);
    const base = seg * vertsPerSeg;

    for (let ring = 0; ring < 2; ring++) {
      const center = ring === 0 ? parent.pos : node.pos;
      const radius = ring === 0 ? parent.radius : node.radius;
      const worldY = _pt.copy(center).applyMatrix4(matrix).y;
      const sh = THREE.MathUtils.clamp(0.72 + worldY * 0.07, 0.72, 1) * mottle;
      const yth = THREE.MathUtils.clamp(1 - radius / g.baseRadius, 0, 1);

      for (let k = 0; k < RADIAL_SEGMENTS; k++) {
        const a = (k / RADIAL_SEGMENTS) * Math.PI * 2;
        _tmp.copy(_u).multiplyScalar(Math.cos(a) * radius);
        _tmp.addScaledVector(_v, Math.sin(a) * radius);

        _pt.copy(center).add(_tmp).applyMatrix4(matrix);
        _nrm.copy(_tmp).normalize().transformDirection(matrix);

        const idx = base + ring * RADIAL_SEGMENTS + k;
        arr.position[idx * 3] = _pt.x;
        arr.position[idx * 3 + 1] = _pt.y;
        arr.position[idx * 3 + 2] = _pt.z;
        arr.normal[idx * 3] = _nrm.x;
        arr.normal[idx * 3 + 1] = _nrm.y;
        arr.normal[idx * 3 + 2] = _nrm.z;
        arr.aBase[idx * 3] = _parentWorld.x;
        arr.aBase[idx * 3 + 1] = _parentWorld.y;
        arr.aBase[idx * 3 + 2] = _parentWorld.z;
        arr.aBark[idx * 3] = _bark.r;
        arr.aBark[idx * 3 + 1] = _bark.g;
        arr.aBark[idx * 3 + 2] = _bark.b;
        arr.aParentDist[idx] = parent.dist * sc + delay;
        arr.aNodeDist[idx] = node.dist * sc + delay;
        arr.aShade[idx] = sh;
        arr.aYouth[idx] = yth;
      }
    }

    for (let k = 0; k < RADIAL_SEGMENTS; k++) {
      const k2 = (k + 1) % RADIAL_SEGMENTS;
      const b0 = base + k;
      const b1 = base + k2;
      const t0 = base + RADIAL_SEGMENTS + k;
      const t1 = base + RADIAL_SEGMENTS + k2;
      arr.indices.push(b0, t0, t1, b0, t1, b1);
    }
    seg++;
  }
  return seg;
}

// ── Organ (leaf & flower) emission ────────────────────────────────────────────

const _yAxis = new THREE.Vector3();
const _zAxis = new THREE.Vector3();
const _xAxis = new THREE.Vector3();

/** Fill a plant's leaves & flowers into its species batch; returns its maxFront. */
function emitOrgans(b: Built, batch: OrganBatch): number {
  const { matrix } = b;
  const sc = b.inst.scale;
  const delay = b.inst.delay;
  let front = 1;

  for (const leaf of b.skel.leaves) {
    _yAxis.copy(leaf.dir).normalize();
    _zAxis.copy(leaf.normal);
    _zAxis.addScaledVector(_yAxis, -_zAxis.dot(_yAxis)).normalize();
    _xAxis.crossVectors(_yAxis, _zAxis).normalize();
    _basis.makeBasis(_xAxis, _yAxis, _zAxis);
    _q.setFromRotationMatrix(_basis);
    _mLocal.compose(leaf.pos, _q, _scale.setScalar(leaf.size));
    _mWorld.multiplyMatrices(matrix, _mLocal);

    const p = batch.leafPtr++;
    batch.leafMesh.setMatrixAt(p, _mWorld);
    batch.leafMesh.setColorAt(p, leaf.color);
    const birth = leaf.birthDist * sc + delay;
    batch.leafBirth[p] = birth;
    if (birth > front) front = birth;
  }

  if (batch.flowerMesh) {
    for (const flower of b.skel.flowers) {
      _q.setFromUnitVectors(_yUp, _zAxis.copy(flower.dir).normalize());
      _mLocal.compose(flower.pos, _q, _scale.setScalar(b.inst.species.genome.flowerSize));
      _mWorld.multiplyMatrices(matrix, _mLocal);

      const p = batch.flowerPtr++;
      batch.flowerMesh.setMatrixAt(p, _mWorld);
      const birth = flower.birthDist * sc + delay;
      batch.flowerBirth[p] = birth;
      if (birth > front) front = birth;
    }
  }

  return front;
}

// ── Merged branch mesh + shaders ──────────────────────────────────────────────

function buildBranchMesh(
  arr: BranchArrays,
  used: number,
  growthU: { value: number },
  timeU: { value: number }
) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(arr.position.subarray(0, used * 3), 3)
  );
  geometry.setAttribute(
    'normal',
    new THREE.BufferAttribute(arr.normal.subarray(0, used * 3), 3)
  );
  geometry.setAttribute(
    'aBase',
    new THREE.BufferAttribute(arr.aBase.subarray(0, used * 3), 3)
  );
  geometry.setAttribute(
    'aBark',
    new THREE.BufferAttribute(arr.aBark.subarray(0, used * 3), 3)
  );
  geometry.setAttribute(
    'aParentDist',
    new THREE.BufferAttribute(arr.aParentDist.subarray(0, used), 1)
  );
  geometry.setAttribute(
    'aNodeDist',
    new THREE.BufferAttribute(arr.aNodeDist.subarray(0, used), 1)
  );
  geometry.setAttribute(
    'aShade',
    new THREE.BufferAttribute(arr.aShade.subarray(0, used), 1)
  );
  geometry.setAttribute(
    'aYouth',
    new THREE.BufferAttribute(arr.aYouth.subarray(0, used), 1)
  );
  geometry.setIndex(arr.indices);

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.85,
    metalness: 0,
  });
  injectBranchGrowth(material, growthU, timeU);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.customDepthMaterial = makeBranchDepthMaterial(growthU, timeU);

  return { mesh, geometry, material };
}

const BRANCH_VERTEX_HEAD = /* glsl */ `
  uniform float uGrowth;
  uniform float uTime;
  attribute vec3 aBase;
  attribute float aParentDist;
  attribute float aNodeDist;
`;

const BRANCH_VERTEX_BODY = /* glsl */ `
  float gT = clamp((uGrowth - aParentDist) / max(aNodeDist - aParentDist, 1e-4), 0.0, 1.0);
  vec3 transformed = mix(aBase, position, gT);
  float lift = max(transformed.y - 0.3, 0.0);
  transformed.x += sin(uTime * 1.3 + transformed.y * 1.4 + transformed.z) * 0.012 * lift;
  transformed.z += cos(uTime * 1.1 + transformed.y * 1.2) * 0.010 * lift;
`;

function injectBranchGrowth(
  material: THREE.MeshStandardMaterial,
  growthU: { value: number },
  timeU: { value: number }
): void {
  material.customProgramCacheKey = () => 'forest-branch-growth';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGrowth = growthU;
    shader.uniforms.uTime = timeU;
    shader.vertexShader =
      BRANCH_VERTEX_HEAD +
      'attribute float aShade;\nattribute float aYouth;\nattribute vec3 aBark;\n' +
      'varying float vShade;\nvarying float vYouth;\nvarying vec3 vBark;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        BRANCH_VERTEX_BODY + '\n  vShade = aShade;\n  vYouth = aYouth;\n  vBark = aBark;'
      );
    shader.fragmentShader =
      'varying float vShade;\nvarying float vYouth;\nvarying vec3 vBark;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         // Young twigs are greener and lighter than mature bark.
         vec3 youngBark = vBark * vec3(1.05, 1.32, 0.82) + 0.015;
         vec3 bark = mix(vBark, youngBark, vYouth * 0.7);
         diffuseColor.rgb = bark * vShade;`
      );
  };
}

function makeBranchDepthMaterial(
  growthU: { value: number },
  timeU: { value: number }
): THREE.MeshDepthMaterial {
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.customProgramCacheKey = () => 'forest-branch-growth-depth';
  depth.onBeforeCompile = (shader) => {
    shader.uniforms.uGrowth = growthU;
    shader.uniforms.uTime = timeU;
    shader.vertexShader =
      BRANCH_VERTEX_HEAD +
      shader.vertexShader.replace('#include <begin_vertex>', BRANCH_VERTEX_BODY);
  };
  return depth;
}

// ── Organ materials (instanced leaves & flowers) ──────────────────────────────

function makeLeafMaterial(
  growthU: { value: number },
  timeU: { value: number },
  map: THREE.Texture
) {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    // Cutout (not blending) keeps leaves order-independent and avoids the
    // overdraw cost of transparency across a dense canopy.
    alphaTest: 0.42,
    roughness: 0.6,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  injectOrganGrowth(material, growthU, timeU, true);
  return material;
}

function makeFlowerMaterial(growthU: { value: number }, timeU: { value: number }) {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.5,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  injectOrganGrowth(material, growthU, timeU, false);
  return material;
}

/** Shared growth/wind injection for instanced organs (leaves & flowers). */
function injectOrganGrowth(
  material: THREE.MeshStandardMaterial,
  growthU: { value: number },
  timeU: { value: number },
  flutter: boolean
): void {
  material.customProgramCacheKey = () => 'forest-organ-' + (flutter ? 'leaf' : 'flower');
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGrowth = growthU;
    shader.uniforms.uTime = timeU;
    const flutterBody = flutter
      ? `transformed.x += sin(uTime * 2.0 + aBirth * 12.0 + position.y * 4.0) * 0.03 * position.y;`
      : '';
    shader.vertexShader =
      'uniform float uGrowth;\nuniform float uTime;\nattribute float aBirth;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `vec3 transformed = vec3( position );
         float bloom = smoothstep(aBirth, aBirth + ${LEAF_BLOOM.toFixed(2)}, uGrowth);
         transformed *= bloom;
         ${flutterBody}`
      );
    if (flutter) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         if (!gl_FrontFacing) {
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.86, 0.62), 0.2);
         }`
      );
    }
  };
}
