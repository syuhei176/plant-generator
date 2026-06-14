import * as THREE from 'three';
import type { Genome } from '../genome';
import type { Skeleton } from '../skeleton';
import { buildLeafGeometry } from '../geometry/leaf';
import { buildFlowerGeometry } from '../geometry/flower';

/**
 * Turns a Skeleton + Genome into renderable Three.js objects and animates
 * growth on the GPU.
 *
 * Growth model: every branch vertex carries the arc-length where its segment
 * starts (`aParentDist`) and ends (`aNodeDist`) plus the segment's base point
 * (`aBase`). A single uniform `uGrowth` sweeps from 0 → maxDist; in the vertex
 * shader each segment interpolates from its base (collapsed, zero-radius) out to
 * its mature position, so a wavefront of elongation-and-thickening travels root
 * → tip. Leaves and flowers unfurl (scale 0 → 1) just after the wavefront passes
 * their birth arc-length. One uniform drives the whole plant — no per-frame CPU.
 */

const RADIAL_SEGMENTS = 10;
const LEAF_BLOOM = 0.3; // arc-length over which a leaf/flower unfurls
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _scale = new THREE.Vector3();

export interface Plant {
  group: THREE.Group;
  maxDist: number;
  height: number;
  /** Advance the growth wavefront and wind animation. */
  update(growth: number, time: number): void;
  dispose(): void;
}

export function buildPlant(skeleton: Skeleton, genome: Genome): Plant {
  const group = new THREE.Group();
  const growthU = { value: 0 };
  const timeU = { value: 0 };
  const disposables: { dispose(): void }[] = [];

  const branches = buildBranches(skeleton, genome, growthU, timeU);
  group.add(branches.mesh);
  disposables.push(branches.geometry, branches.material);

  if (skeleton.leaves.length > 0) {
    const leaves = buildLeaves(skeleton, genome, growthU, timeU);
    group.add(leaves.mesh);
    disposables.push(leaves.geometry, leaves.material);
  }

  if (skeleton.flowers.length > 0) {
    const flowers = buildFlowers(skeleton, genome, growthU, timeU);
    group.add(flowers.mesh);
    disposables.push(flowers.geometry, flowers.material);
  }

  return {
    group,
    maxDist: skeleton.maxDist,
    height: skeleton.height,
    update(growth, time) {
      growthU.value = growth;
      timeU.value = time;
    },
    dispose() {
      for (const d of disposables) d.dispose();
      group.clear();
    },
  };
}

// ── Branches ──────────────────────────────────────────────────────────────────

function buildBranches(
  skeleton: Skeleton,
  genome: Genome,
  growthU: { value: number },
  timeU: { value: number }
) {
  const { nodes } = skeleton;
  const segCount = nodes.length - 1;
  const vertsPerSeg = RADIAL_SEGMENTS * 2;

  const position = new Float32Array(segCount * vertsPerSeg * 3);
  const normal = new Float32Array(segCount * vertsPerSeg * 3);
  const aBase = new Float32Array(segCount * vertsPerSeg * 3);
  const aParentDist = new Float32Array(segCount * vertsPerSeg);
  const aNodeDist = new Float32Array(segCount * vertsPerSeg);
  const shade = new Float32Array(segCount * vertsPerSeg); // ambient occlusion-ish
  const youth = new Float32Array(segCount * vertsPerSeg); // 0 trunk → 1 twig tip
  const indices: number[] = [];

  const up = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  const tmp = new THREE.Vector3();

  let seg = 0;
  for (let i = 1; i < nodes.length; i++) {
    const node = nodes[i];
    const parent = nodes[node.parent];

    dir.subVectors(node.pos, parent.pos);
    const segLen = dir.length();
    if (segLen < 1e-6) continue;
    dir.divideScalar(segLen);

    // Stable cross-section basis perpendicular to the segment.
    up.set(0, 1, 0);
    if (Math.abs(dir.dot(up)) > 0.95) up.set(1, 0, 0);
    u.crossVectors(up, dir).normalize();
    v.crossVectors(dir, u).normalize();

    // Deterministic per-segment mottle so bark isn't a flat colour.
    const mottle = 1 + (((i * 2654435761) >>> 0) / 0xffffffff - 0.5) * 0.16;

    const base = seg * vertsPerSeg;
    for (let ring = 0; ring < 2; ring++) {
      const center = ring === 0 ? parent.pos : node.pos;
      const radius = ring === 0 ? parent.radius : node.radius;
      // Gently darken the base for grounded depth (kept subtle so bark reads).
      const sh = THREE.MathUtils.clamp(0.72 + center.y * 0.07, 0.72, 1) * mottle;
      const yth = THREE.MathUtils.clamp(1 - radius / genome.baseRadius, 0, 1);
      for (let k = 0; k < RADIAL_SEGMENTS; k++) {
        const a = (k / RADIAL_SEGMENTS) * Math.PI * 2;
        tmp.copy(u).multiplyScalar(Math.cos(a) * radius);
        tmp.addScaledVector(v, Math.sin(a) * radius);

        const idx = base + ring * RADIAL_SEGMENTS + k;
        position[idx * 3] = center.x + tmp.x;
        position[idx * 3 + 1] = center.y + tmp.y;
        position[idx * 3 + 2] = center.z + tmp.z;

        const n = tmp.clone().normalize();
        normal[idx * 3] = n.x;
        normal[idx * 3 + 1] = n.y;
        normal[idx * 3 + 2] = n.z;

        // Whole segment grows out from the parent point.
        aBase[idx * 3] = parent.pos.x;
        aBase[idx * 3 + 1] = parent.pos.y;
        aBase[idx * 3 + 2] = parent.pos.z;
        aParentDist[idx] = parent.dist;
        aNodeDist[idx] = node.dist;
        shade[idx] = sh;
        youth[idx] = yth;
      }
    }

    for (let k = 0; k < RADIAL_SEGMENTS; k++) {
      const k2 = (k + 1) % RADIAL_SEGMENTS;
      const b0 = base + k;
      const b1 = base + k2;
      const t0 = base + RADIAL_SEGMENTS + k;
      const t1 = base + RADIAL_SEGMENTS + k2;
      indices.push(b0, t0, t1, b0, t1, b1);
    }
    seg++;
  }

  const used = seg * vertsPerSeg;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(position.subarray(0, used * 3), 3)
  );
  geometry.setAttribute(
    'normal',
    new THREE.BufferAttribute(normal.subarray(0, used * 3), 3)
  );
  geometry.setAttribute(
    'aBase',
    new THREE.BufferAttribute(aBase.subarray(0, used * 3), 3)
  );
  geometry.setAttribute(
    'aParentDist',
    new THREE.BufferAttribute(aParentDist.subarray(0, used), 1)
  );
  geometry.setAttribute(
    'aNodeDist',
    new THREE.BufferAttribute(aNodeDist.subarray(0, used), 1)
  );
  geometry.setAttribute('aShade', new THREE.BufferAttribute(shade.subarray(0, used), 1));
  geometry.setAttribute('aYouth', new THREE.BufferAttribute(youth.subarray(0, used), 1));
  geometry.setIndex(indices);

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color().setHSL(
      genome.barkHue,
      genome.barkSaturation,
      genome.barkLightness
    ),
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
  // A unique cache key keeps this displaced program from colliding with other
  // plain MeshStandardMaterials (ground, etc.); without it three reuses their
  // program and our custom uniforms are never uploaded.
  material.customProgramCacheKey = () => 'plant-branch-growth';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGrowth = growthU;
    shader.uniforms.uTime = timeU;
    shader.vertexShader =
      BRANCH_VERTEX_HEAD +
      'attribute float aShade;\nattribute float aYouth;\nvarying float vShade;\nvarying float vYouth;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        BRANCH_VERTEX_BODY + '\n  vShade = aShade;\n  vYouth = aYouth;'
      );
    shader.fragmentShader =
      'varying float vShade;\nvarying float vYouth;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         // Young twigs are greener and a touch lighter than mature bark.
         vec3 youngBark = diffuseColor.rgb * vec3(1.05, 1.32, 0.82) + 0.015;
         diffuseColor.rgb = mix(diffuseColor.rgb, youngBark, vYouth * 0.7);
         diffuseColor.rgb *= vShade;`
      );
  };
}

function makeBranchDepthMaterial(
  growthU: { value: number },
  timeU: { value: number }
): THREE.MeshDepthMaterial {
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.customProgramCacheKey = () => 'plant-branch-growth-depth';
  depth.onBeforeCompile = (shader) => {
    shader.uniforms.uGrowth = growthU;
    shader.uniforms.uTime = timeU;
    shader.vertexShader =
      BRANCH_VERTEX_HEAD +
      shader.vertexShader.replace('#include <begin_vertex>', BRANCH_VERTEX_BODY);
  };
  return depth;
}

// ── Leaves ──────────────────────────────────────────────────────────────────

function buildLeaves(
  skeleton: Skeleton,
  genome: Genome,
  growthU: { value: number },
  timeU: { value: number }
) {
  const { leaves } = skeleton;
  const geometry = buildLeafGeometry(genome.leafShape, genome.leafWidth);
  const material = new THREE.MeshStandardMaterial({
    vertexColors: false,
    roughness: 0.6,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  injectOrganGrowth(material, growthU, timeU, true);

  const mesh = new THREE.InstancedMesh(geometry, material, leaves.length);
  mesh.frustumCulled = false;

  const birth = new Float32Array(leaves.length);
  const yAxis = new THREE.Vector3();
  const zAxis = new THREE.Vector3();
  const xAxis = new THREE.Vector3();

  for (let i = 0; i < leaves.length; i++) {
    const leaf = leaves[i];
    yAxis.copy(leaf.dir).normalize();
    zAxis.copy(leaf.normal);
    zAxis.addScaledVector(yAxis, -zAxis.dot(yAxis)).normalize();
    xAxis.crossVectors(yAxis, zAxis).normalize();
    _m.makeBasis(xAxis, yAxis, zAxis);
    _q.setFromRotationMatrix(_m);
    _scale.setScalar(leaf.size);
    _m.compose(leaf.pos, _q, _scale);
    mesh.setMatrixAt(i, _m);
    mesh.setColorAt(i, leaf.color);
    birth[i] = leaf.birthDist;
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  geometry.setAttribute('aBirth', new THREE.InstancedBufferAttribute(birth, 1));

  return { mesh, geometry, material };
}

// ── Flowers ─────────────────────────────────────────────────────────────────

function buildFlowers(
  skeleton: Skeleton,
  genome: Genome,
  growthU: { value: number },
  timeU: { value: number }
) {
  const { flowers } = skeleton;
  const geometry = buildFlowerGeometry(genome);
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.5,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  injectOrganGrowth(material, growthU, timeU, false);

  const mesh = new THREE.InstancedMesh(geometry, material, flowers.length);
  mesh.frustumCulled = false;

  const birth = new Float32Array(flowers.length);
  const yUp = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  for (let i = 0; i < flowers.length; i++) {
    const flower = flowers[i];
    dir.copy(flower.dir).normalize();
    _q.setFromUnitVectors(yUp, dir);
    _scale.setScalar(genome.flowerSize);
    _m.compose(flower.pos, _q, _scale);
    mesh.setMatrixAt(i, _m);
    birth[i] = flower.birthDist;
  }
  mesh.instanceMatrix.needsUpdate = true;
  geometry.setAttribute('aBirth', new THREE.InstancedBufferAttribute(birth, 1));

  return { mesh, geometry, material };
}

/** Shared growth/wind injection for instanced organs (leaves & flowers). */
function injectOrganGrowth(
  material: THREE.MeshStandardMaterial,
  growthU: { value: number },
  timeU: { value: number },
  flutter: boolean
): void {
  material.customProgramCacheKey = () =>
    'plant-organ-growth-' + (flutter ? 'leaf' : 'flower');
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
      // The underside of a leaf is paler and slightly translucent.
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
