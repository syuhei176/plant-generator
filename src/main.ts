import * as THREE from 'three';
import { Stage } from './scene';
import { buildForest } from './forest';
import { buildForestMesh, type ForestMesh } from './mesh/forestMesh';
import { randomSeed } from './rng';
import { UI } from './ui';

const canvas = document.getElementById('scene') as HTMLCanvasElement;
const stage = new Stage(canvas);

/** Seconds for the growth wavefront to sweep across the whole clearing (at 1×). */
const GROW_SECONDS = 11;

let seed = randomSeed();
let density = 1;
let forest: ForestMesh | null = null;
let front = 0;
let growPerSec = 1;
let speedMult = 1;
let time = 0;

/** Deferred rebuild so rapid density-slider drags coalesce to one rebuild. */
let pending: { seed: number; density: number } | null = null;

const ui = new UI({
  onNewForest: () => queue(randomSeed(), density),
  onReplay: () => {
    front = 0;
  },
  onDensity: (d) => {
    density = d;
    queue(seed, d);
  },
  onSeed: (s) => queue(s, density),
  onSpeed: (v) => {
    speedMult = v;
  },
});

function queue(s: number, d: number): void {
  pending = { seed: s, density: d };
}

function rebuild({ seed: s, density: d }: { seed: number; density: number }): void {
  seed = s;
  density = d;
  if (forest) forest.dispose();

  const plan = buildForest(s, d);
  forest = buildForestMesh(plan);
  stage.setForest(forest.group, plan.radius);

  front = 0;
  growPerSec = forest.maxFront / GROW_SECONDS;

  ui.setSeed(s);
  const { plants, leaves, flowers, branchVerts } = forest.counts;
  ui.setStats(
    `植物 ${plants} ・ 葉 ${leaves.toLocaleString()} ・ 花 ${flowers.toLocaleString()}<br>` +
      `幹 ${(branchVerts / 1000).toFixed(0)}k頂点 ・ seed ${s}`
  );
}

const clock = new THREE.Clock();
let fpsAccum = 0;
let fpsFrames = 0;
function tick(): void {
  requestAnimationFrame(tick);
  const dt = Math.min(clock.getDelta(), 0.05);
  time += dt;

  if (pending) {
    rebuild(pending);
    pending = null;
  }

  if (forest) {
    front = Math.min(forest.maxFront, front + growPerSec * speedMult * dt);
    forest.update(front, time);
  }
  stage.render();

  // Smoothed FPS readout, refreshed a few times a second.
  fpsAccum += dt;
  fpsFrames++;
  if (fpsAccum >= 0.4) {
    ui.setFps(fpsFrames / fpsAccum);
    fpsAccum = 0;
    fpsFrames = 0;
  }
}

// First forest.
queue(seed, density);
tick();
