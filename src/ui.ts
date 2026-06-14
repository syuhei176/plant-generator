import type { Genome } from './genome';
import { PRESETS } from './presets';

export interface UIHandlers {
  onRandom(): void;
  onReplay(): void;
  onPreset(id: string): void;
  onSeed(seed: number): void;
  onSpeed(mult: number): void;
  onGenomeChange(patch: Partial<Genome>): void;
}

const D = Math.PI / 180;

interface SliderSpec {
  key: keyof Genome;
  label: string;
  min: number;
  max: number;
  step: number;
  /** genome value → slider value */
  toUI: (v: number) => number;
  /** slider value → genome value */
  fromUI: (v: number) => number;
  /** display formatting of the slider value */
  fmt: (v: number) => string;
}

const SLIDERS: SliderSpec[] = [
  {
    key: 'branchPitch',
    label: '分岐角',
    min: 10,
    max: 90,
    step: 1,
    toUI: (v) => v / D,
    fromUI: (v) => v * D,
    fmt: (v) => `${v.toFixed(0)}°`,
  },
  {
    key: 'leafSize',
    label: '葉の大きさ',
    min: 0.05,
    max: 0.9,
    step: 0.01,
    toUI: (v) => v,
    fromUI: (v) => v,
    fmt: (v) => v.toFixed(2),
  },
  {
    key: 'gravitropism',
    label: 'しだれ ↑↓',
    min: -0.4,
    max: 0.6,
    step: 0.01,
    toUI: (v) => v,
    fromUI: (v) => v,
    fmt: (v) => v.toFixed(2),
  },
  {
    key: 'leafHue',
    label: '葉の色相',
    min: 0,
    max: 1,
    step: 0.01,
    toUI: (v) => v,
    fromUI: (v) => v,
    fmt: (v) => v.toFixed(2),
  },
];

export class UI {
  private suppress = false;
  private sliderInputs = new Map<keyof Genome, HTMLInputElement>();
  private sliderValues = new Map<keyof Genome, HTMLElement>();
  private seedInput!: HTMLInputElement;
  private flowerToggle!: HTMLInputElement;
  private statEl!: HTMLElement;
  private chipEls = new Map<string, HTMLElement>();

  constructor(private handlers: UIHandlers) {
    this.build();
  }

  private build(): void {
    const panel = document.createElement('div');
    panel.className = 'panel';

    panel.appendChild(h('h1', {}, '🌱 Procedural Plant'));
    panel.appendChild(
      h('p', { class: 'sub' }, 'アルゴリズムで植物を育てる — 既知も、未知も。')
    );

    // Primary actions
    const actions = h('div', { class: 'row' });
    actions.appendChild(button('🌱 新しい種', 'primary', () => this.handlers.onRandom()));
    actions.appendChild(button('↺ 育て直す', '', () => this.handlers.onReplay()));
    panel.appendChild(actions);

    // Presets
    panel.appendChild(h('div', { class: 'section-label' }, '既知の植物'));
    const chips = h('div', { class: 'chips' });
    for (const p of PRESETS) {
      const chip = h('div', { class: 'chip' }, p.label);
      chip.addEventListener('click', () => this.handlers.onPreset(p.id));
      this.chipEls.set(p.id, chip);
      chips.appendChild(chip);
    }
    panel.appendChild(chips);

    // Live genome tweaks
    panel.appendChild(h('div', { class: 'section-label' }, '形を変える'));
    for (const spec of SLIDERS) {
      panel.appendChild(this.buildSlider(spec));
    }

    // Flower toggle
    const toggleWrap = h('label', { class: 'toggle' });
    this.flowerToggle = document.createElement('input');
    this.flowerToggle.type = 'checkbox';
    this.flowerToggle.addEventListener('change', () => {
      if (this.suppress) return;
      this.handlers.onGenomeChange({ hasFlowers: this.flowerToggle.checked });
    });
    toggleWrap.appendChild(this.flowerToggle);
    toggleWrap.appendChild(document.createTextNode('🌸 花を咲かせる'));
    panel.appendChild(toggleWrap);

    // Growth speed
    panel.appendChild(h('div', { class: 'section-label' }, '成長'));
    const speed = this.buildRawSlider('成長速度', 0.25, 3, 0.05, 1, (v) =>
      this.handlers.onSpeed(v)
    );
    panel.appendChild(speed);

    // Seed
    const seedWrap = h('div', { class: 'seed' });
    seedWrap.appendChild(document.createTextNode('seed'));
    this.seedInput = document.createElement('input');
    this.seedInput.type = 'text';
    this.seedInput.spellcheck = false;
    this.seedInput.addEventListener('change', () => {
      const n = parseInt(this.seedInput.value, 10);
      if (Number.isFinite(n)) this.handlers.onSeed(n >>> 0);
    });
    seedWrap.appendChild(this.seedInput);
    panel.appendChild(seedWrap);

    // Stats
    this.statEl = h('div', { class: 'stat' }, '');
    panel.appendChild(this.statEl);

    document.body.appendChild(panel);

    const hint = h('div', { class: 'hint' }, 'ドラッグで回転・ホイールでズーム');
    document.body.appendChild(hint);
  }

  private buildSlider(spec: SliderSpec): HTMLElement {
    const wrap = h('div', { class: 'control' });
    const label = h('label');
    const name = document.createElement('span');
    name.textContent = spec.label;
    name.style.color = 'var(--text-dim)';
    const value = document.createElement('span');
    label.appendChild(name);
    label.appendChild(value);

    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(spec.min);
    input.max = String(spec.max);
    input.step = String(spec.step);
    input.addEventListener('input', () => {
      const ui = parseFloat(input.value);
      value.textContent = spec.fmt(ui);
      if (this.suppress) return;
      this.handlers.onGenomeChange({ [spec.key]: spec.fromUI(ui) } as Partial<Genome>);
    });

    wrap.appendChild(label);
    wrap.appendChild(input);
    this.sliderInputs.set(spec.key, input);
    this.sliderValues.set(spec.key, value);
    return wrap;
  }

  private buildRawSlider(
    label: string,
    min: number,
    max: number,
    step: number,
    initial: number,
    onInput: (v: number) => void
  ): HTMLElement {
    const wrap = h('div', { class: 'control' });
    const lab = h('label');
    const name = document.createElement('span');
    name.textContent = label;
    name.style.color = 'var(--text-dim)';
    const value = document.createElement('span');
    value.textContent = `${initial.toFixed(2)}×`;
    lab.appendChild(name);
    lab.appendChild(value);

    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(initial);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      value.textContent = `${v.toFixed(2)}×`;
      onInput(v);
    });

    wrap.appendChild(lab);
    wrap.appendChild(input);
    return wrap;
  }

  /** Push genome values into the controls without firing change handlers. */
  setGenome(g: Genome): void {
    this.suppress = true;
    for (const spec of SLIDERS) {
      const input = this.sliderInputs.get(spec.key)!;
      const ui = spec.toUI(g[spec.key] as number);
      input.value = String(ui);
      this.sliderValues.get(spec.key)!.textContent = spec.fmt(ui);
    }
    this.flowerToggle.checked = g.hasFlowers;
    this.seedInput.value = String(g.seed);
    this.suppress = false;
  }

  setActivePreset(id: string | null): void {
    for (const [pid, el] of this.chipEls) {
      el.classList.toggle('active', pid === id);
    }
  }

  setStats(text: string): void {
    this.statEl.innerHTML = text;
  }
}

// ── tiny DOM helpers ──────────────────────────────────────────────────────────

function h(tag: string, attrs: Record<string, string> = {}, text?: string): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
}

function button(label: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = cls;
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}
