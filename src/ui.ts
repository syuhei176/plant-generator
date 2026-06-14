export interface UIHandlers {
  onNewForest(): void;
  onReplay(): void;
  onSpeed(mult: number): void;
  onDensity(density: number): void;
  onSeed(seed: number): void;
}

export class UI {
  private seedInput!: HTMLInputElement;
  private statEl!: HTMLElement;
  private perfEl!: HTMLElement;

  constructor(private handlers: UIHandlers) {
    this.build();
  }

  private build(): void {
    const panel = document.createElement('div');
    panel.className = 'panel';

    panel.appendChild(h('h1', {}, '🌴 密林ジェネレーター'));
    panel.appendChild(
      h('p', { class: 'sub' }, 'アルゴリズムで熱帯雨林を育てる — 一本ずつ、未知の種で。')
    );

    const actions = h('div', { class: 'row' });
    actions.appendChild(
      button('🌳 新しい密林', 'primary', () => this.handlers.onNewForest())
    );
    actions.appendChild(button('↺ 育て直す', '', () => this.handlers.onReplay()));
    panel.appendChild(actions);

    panel.appendChild(h('div', { class: 'section-label' }, '成長'));
    panel.appendChild(
      slider(
        '成長速度',
        0.25,
        3,
        0.05,
        1,
        (v) => `${v.toFixed(2)}×`,
        (v) => this.handlers.onSpeed(v)
      )
    );

    panel.appendChild(h('div', { class: 'section-label' }, '密度'));
    panel.appendChild(
      slider(
        '植生の濃さ',
        0.5,
        3,
        0.05,
        1,
        (v) => `${v.toFixed(2)}×`,
        (v) => this.handlers.onDensity(v)
      )
    );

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

    this.statEl = h('div', { class: 'stat' }, '');
    panel.appendChild(this.statEl);

    document.body.appendChild(panel);

    this.perfEl = h('div', { class: 'perf' }, '— fps');
    document.body.appendChild(this.perfEl);

    const hint = h('div', { class: 'hint' }, 'ドラッグで回転・ホイールでズーム');
    document.body.appendChild(hint);
  }

  setSeed(seed: number): void {
    this.seedInput.value = String(seed);
  }

  setStats(text: string): void {
    this.statEl.innerHTML = text;
  }

  setFps(fps: number): void {
    this.perfEl.textContent = `${Math.round(fps)} fps`;
    // Tint green ≥50, amber ≥30, red below — a quick "are we at the limit?" read.
    this.perfEl.style.color = fps >= 50 ? '#8fd694' : fps >= 30 ? '#e8c66a' : '#e88a7a';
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

function slider(
  label: string,
  min: number,
  max: number,
  step: number,
  initial: number,
  fmt: (v: number) => string,
  onInput: (v: number) => void
): HTMLElement {
  const wrap = h('div', { class: 'control' });
  const lab = h('label');
  const name = document.createElement('span');
  name.textContent = label;
  name.style.color = 'var(--text-dim)';
  const value = document.createElement('span');
  value.textContent = fmt(initial);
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
    value.textContent = fmt(v);
    onInput(v);
  });

  wrap.appendChild(lab);
  wrap.appendChild(input);
  return wrap;
}
