import * as THREE from 'three';
import { Stage } from './scene';
import { buildSkeleton } from './skeleton';
import { buildPlant, type Plant } from './mesh/plantMesh';
import { type Genome, randomGenome, clampGenome } from './genome';
import { randomSeed } from './rng';
import { PRESETS } from './presets';
import { UI } from './ui';

const canvas = document.getElementById('scene') as HTMLCanvasElement;
const stage = new Stage(canvas);

/** Seconds for the growth wavefront to sweep from seed to full size (at 1×). */
const GROW_SECONDS = 7;

let genome: Genome = PRESETS[0].genome;
let plant: Plant | null = null;
let growth = 0;
let growPerSec = 1;
let speedMult = 1;
let time = 0;

interface PendingBuild {
  genome: Genome;
  presetId: string | null;
  syncUI: boolean;
}
let pending: PendingBuild | null = null;

const ui = new UI({
  onRandom: () => queue(randomGenome(randomSeed()), null, true),
  onReplay: () => {
    growth = 0;
  },
  onPreset: (id) => {
    const p = PRESETS.find((x) => x.id === id);
    if (p) queue({ ...p.genome }, id, true);
  },
  onSeed: (seed) => queue(clampGenome({ ...genome, seed }), null, true),
  onSpeed: (v) => {
    speedMult = v;
  },
  onGenomeChange: (patch) => queue(clampGenome({ ...genome, ...patch }), null, false),
});

/** Defer a rebuild to the next frame so rapid slider drags coalesce. */
function queue(g: Genome, presetId: string | null, syncUI: boolean): void {
  pending = { genome: g, presetId, syncUI };
}

function rebuild({ genome: g, presetId, syncUI }: PendingBuild): void {
  genome = g;
  if (plant) plant.dispose();

  const skeleton = buildSkeleton(g);
  plant = buildPlant(skeleton, g);
  stage.setPlant(plant.group, plant.height);

  growth = 0;
  growPerSec = plant.maxDist / GROW_SECONDS;

  if (syncUI) ui.setGenome(g);
  ui.setActivePreset(presetId);
  ui.setStats(
    `枝 ${skeleton.nodes.length} ・ 葉 ${skeleton.leaves.length} ・ 花 ${skeleton.flowers.length}<br>` +
      `高さ ${plant.height.toFixed(2)} ・ seed ${g.seed}`
  );
}

const clock = new THREE.Clock();
function tick(): void {
  requestAnimationFrame(tick);
  const dt = Math.min(clock.getDelta(), 0.05);
  time += dt;

  if (pending) {
    rebuild(pending);
    pending = null;
  }

  if (plant) {
    growth = Math.min(plant.maxDist, growth + growPerSec * speedMult * dt);
    plant.update(growth, time);
  }
  stage.render();
}

// First plant.
queue({ ...PRESETS[0].genome }, PRESETS[0].id, true);
tick();
