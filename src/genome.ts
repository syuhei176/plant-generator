import { Rng } from './rng';

/**
 * A Genome is the complete genetic description of one plant species.
 *
 * Everything about a plant's form is encoded here as plain numbers, so a plant
 * is fully defined by (genome + seed). Two consequences:
 *   - Known plants  = hand-tuned genomes (see presets.ts).
 *   - Unknown plants = genomes sampled / mutated / crossed at random.
 *
 * All angles are in radians unless noted. Ranges below are the sampling bounds
 * used by `randomGenome`; presets may sit anywhere inside (or near) them.
 */
export interface Genome {
  /** Deterministic seed driving every stochastic choice during growth. */
  seed: number;

  // ── Topology ──────────────────────────────────────────────────────────────
  /** Recursion depth of branching (overall structural complexity). */
  maxOrder: number;
  /** Number of internodes (segments) grown along each branch axis. */
  internodes: number;
  /** Length of the very first internode at the trunk base (world units). */
  baseLength: number;
  /** Per-order multiplicative shrink of internode length (0.5–0.95). */
  lengthDecay: number;
  /** Trunk radius at the base (world units). */
  baseRadius: number;
  /** Radius at the thinnest twig tips. */
  tipRadius: number;

  // ── Branching behaviour ───────────────────────────────────────────────────
  /** Probability that a node spawns lateral branches. */
  branchChance: number;
  /** Lateral branches emitted per branching node (1–3). */
  branchesPerNode: number;
  /** Pitch of a lateral branch away from its parent axis. */
  branchPitch: number;
  /** Random jitter added to branchPitch. */
  pitchJitter: number;
  /** Roll between successive nodes — phyllotaxis (default ≈ golden angle). */
  phyllotaxis: number;
  /** Random jitter added to phyllotaxis roll. */
  rollJitter: number;

  // ── Tropism (environmental bending) ───────────────────────────────────────
  /** Downward droop. Positive sags, negative grows up against gravity. */
  gravitropism: number;
  /** Bend of growth direction toward the light. */
  phototropism: number;
  /** Per-step random wandering of the growth direction (organic wobble). */
  wiggle: number;

  // ── Leaves ────────────────────────────────────────────────────────────────
  hasLeaves: boolean;
  /** Probability a node carries a leaf. */
  leafDensity: number;
  /** Leaf blade length (world units). */
  leafSize: number;
  /** Leaf width as a fraction of its length (needle 0.1 … round 1.0). */
  leafWidth: number;
  /** Blade outline morph: 0 lance → 0.5 ovate → 1 heart. */
  leafShape: number;
  /** Pitch the leaf bends away from the stem. */
  leafAngle: number;
  /** Base leaf hue (0–1, ~0.18–0.42 is green; outside = exotic foliage). */
  leafHue: number;
  leafSaturation: number;
  leafLightness: number;
  /** Per-leaf hue spread for natural colour variation. */
  leafHueVariance: number;

  // ── Flowers ───────────────────────────────────────────────────────────────
  hasFlowers: boolean;
  /** Petals per bloom. */
  petalCount: number;
  /** Bloom radius (world units). */
  flowerSize: number;
  flowerHue: number;
  flowerSaturation: number;
  flowerLightness: number;

  // ── Bark ──────────────────────────────────────────────────────────────────
  barkHue: number;
  barkSaturation: number;
  barkLightness: number;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5)); // ≈ 137.5°

const D = Math.PI / 180;

/**
 * Sample a brand-new, never-before-seen plant species.
 *
 * Each genome is one point in a high-dimensional design space; sampling it is
 * literally "discovering" a plant that very likely has never existed.
 */
export function randomGenome(seed: number): Genome {
  const r = new Rng(seed);

  // A few coarse "body plans" bias the sampling toward coherent results
  // instead of uniform noise — much more likely to look like a real organism.
  const archetype = r.next();
  const woody = archetype > 0.55; // trees/shrubs vs. herbs/ferns
  const flowering = r.chance(woody ? 0.45 : 0.7);

  return {
    seed,

    maxOrder: woody ? r.int(3, 5) : r.int(2, 4),
    internodes: r.int(woody ? 3 : 4, woody ? 6 : 9),
    baseLength: r.range(woody ? 0.55 : 0.35, woody ? 1.0 : 0.7),
    lengthDecay: r.range(0.62, 0.86),
    baseRadius: woody ? r.range(0.07, 0.16) : r.range(0.025, 0.06),
    tipRadius: r.range(0.004, 0.012),

    branchChance: r.range(0.55, 0.95),
    branchesPerNode: r.int(1, woody ? 3 : 2),
    branchPitch: r.range(woody ? 28 * D : 38 * D, woody ? 55 * D : 78 * D),
    pitchJitter: r.range(4 * D, 16 * D),
    phyllotaxis: r.chance(0.7) ? GOLDEN_ANGLE : r.range(70 * D, 175 * D),
    rollJitter: r.range(2 * D, 14 * D),

    gravitropism: r.range(-0.18, 0.42),
    phototropism: r.range(0.0, 0.22),
    wiggle: r.range(0.02, 0.16),

    hasLeaves: true,
    leafDensity: r.range(0.45, 1.0),
    leafSize: r.range(woody ? 0.12 : 0.18, woody ? 0.4 : 0.7),
    leafWidth: r.range(0.18, 0.95),
    leafShape: r.next(),
    leafAngle: r.range(35 * D, 80 * D),
    leafHue: r.chance(0.82) ? r.range(0.2, 0.4) : r.range(0.0, 1.0),
    leafSaturation: r.range(0.4, 0.85),
    leafLightness: r.range(0.28, 0.5),
    leafHueVariance: r.range(0.01, 0.05),

    hasFlowers: flowering,
    petalCount: r.int(3, 12),
    flowerSize: r.range(0.06, 0.2),
    flowerHue: r.next(),
    flowerSaturation: r.range(0.55, 0.95),
    flowerLightness: r.range(0.55, 0.75),

    barkHue: r.range(0.05, 0.11),
    barkSaturation: r.range(0.2, 0.5),
    barkLightness: r.range(0.22, 0.42),
  };
}

/** Continuous genome fields eligible for mutation / blending. */
const NUMERIC_KEYS = [
  'maxOrder',
  'internodes',
  'baseLength',
  'lengthDecay',
  'baseRadius',
  'tipRadius',
  'branchChance',
  'branchesPerNode',
  'branchPitch',
  'pitchJitter',
  'phyllotaxis',
  'rollJitter',
  'gravitropism',
  'phototropism',
  'wiggle',
  'leafDensity',
  'leafSize',
  'leafWidth',
  'leafShape',
  'leafAngle',
  'leafHue',
  'leafSaturation',
  'leafLightness',
  'leafHueVariance',
  'petalCount',
  'flowerSize',
  'flowerHue',
  'flowerSaturation',
  'flowerLightness',
  'barkHue',
  'barkSaturation',
  'barkLightness',
] as const satisfies readonly (keyof Genome)[];

const INTEGER_KEYS = new Set<keyof Genome>([
  'maxOrder',
  'internodes',
  'branchesPerNode',
  'petalCount',
]);

/**
 * Mutate a genome: nudge each numeric gene by a small random amount.
 * `strength` 0 ≈ identical offspring, 1 ≈ wildly different.
 */
export function mutateGenome(parent: Genome, strength: number, seed: number): Genome {
  const r = new Rng(seed);
  const child: Genome = { ...parent, seed };
  for (const key of NUMERIC_KEYS) {
    const value = parent[key] as number;
    const scale = Math.max(Math.abs(value), 0.05);
    let next = value + r.jitter(strength * 0.5 * scale);
    if (INTEGER_KEYS.has(key)) next = Math.round(next);
    (child as Record<keyof Genome, number | boolean>)[key] = next;
  }
  return clampGenome(child);
}

/** Breed two genomes: each gene is inherited from one parent (uniform crossover). */
export function crossoverGenome(a: Genome, b: Genome, seed: number): Genome {
  const r = new Rng(seed);
  const child: Genome = { ...a, seed };
  for (const key of NUMERIC_KEYS) {
    (child as Record<keyof Genome, number | boolean>)[key] = r.chance(0.5)
      ? (a[key] as number)
      : (b[key] as number);
  }
  child.hasFlowers = r.chance(0.5) ? a.hasFlowers : b.hasFlowers;
  child.hasLeaves = a.hasLeaves || b.hasLeaves;
  return clampGenome(child);
}

/** Keep every gene inside a physically sensible range. */
export function clampGenome(g: Genome): Genome {
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const wrap01 = (v: number) => ((v % 1) + 1) % 1;
  return {
    ...g,
    maxOrder: clamp(Math.round(g.maxOrder), 1, 6),
    internodes: clamp(Math.round(g.internodes), 2, 12),
    baseLength: clamp(g.baseLength, 0.2, 1.4),
    lengthDecay: clamp(g.lengthDecay, 0.5, 0.95),
    baseRadius: clamp(g.baseRadius, 0.015, 0.25),
    tipRadius: clamp(g.tipRadius, 0.003, 0.04),
    branchChance: clamp(g.branchChance, 0, 1),
    branchesPerNode: clamp(Math.round(g.branchesPerNode), 1, 4),
    branchPitch: clamp(g.branchPitch, 10 * D, 90 * D),
    pitchJitter: clamp(g.pitchJitter, 0, 30 * D),
    phyllotaxis: g.phyllotaxis,
    rollJitter: clamp(g.rollJitter, 0, 30 * D),
    gravitropism: clamp(g.gravitropism, -0.4, 0.6),
    phototropism: clamp(g.phototropism, 0, 0.4),
    wiggle: clamp(g.wiggle, 0, 0.25),
    leafDensity: clamp(g.leafDensity, 0, 1),
    leafSize: clamp(g.leafSize, 0.05, 0.9),
    leafWidth: clamp(g.leafWidth, 0.1, 1),
    leafShape: clamp(g.leafShape, 0, 1),
    leafAngle: clamp(g.leafAngle, 10 * D, 100 * D),
    leafHue: wrap01(g.leafHue),
    leafSaturation: clamp(g.leafSaturation, 0, 1),
    leafLightness: clamp(g.leafLightness, 0.15, 0.7),
    leafHueVariance: clamp(g.leafHueVariance, 0, 0.1),
    petalCount: clamp(Math.round(g.petalCount), 3, 16),
    flowerSize: clamp(g.flowerSize, 0.03, 0.3),
    flowerHue: wrap01(g.flowerHue),
    flowerSaturation: clamp(g.flowerSaturation, 0, 1),
    flowerLightness: clamp(g.flowerLightness, 0.3, 0.85),
    barkHue: wrap01(g.barkHue),
    barkSaturation: clamp(g.barkSaturation, 0, 1),
    barkLightness: clamp(g.barkLightness, 0.1, 0.6),
  };
}
