import { describe, expect, it } from 'vitest';
import {
  patchScorerMatchsticksSvg,
  renderMatchsticksColumnSvg,
} from '../../src/ui/matchsticks-svg.js';
import {
  DEFAULT_SCORER_STATE,
  ScorerCallbacks,
  isBuenasZone,
  renderScorerView,
} from '../../src/ui/scorer-view.js';

interface MockClassList {
  add: (...tokens: string[]) => void;
  remove: (...tokens: string[]) => void;
  contains: (token: string) => boolean;
}

interface MockElement {
  readonly classSet: Set<string>;
  readonly classList: MockClassList;
  readonly attributes: Map<string, string>;
  readonly children: MockElement[];
  reflows: number;
  getAttribute: (name: string) => string | null;
  setAttribute: (name: string, value: string) => void;
  getBoundingClientRect: () => { width: number; height: number };
  querySelector: (selector: string) => MockElement | null;
  querySelectorAll: (selector: string) => MockElement[];
}

function createMockEl(initialClasses: string[] = [], attrs: Record<string, string> = {}): MockElement {
  const classSet = new Set(initialClasses.filter(Boolean));
  const attributes = new Map<string, string>(Object.entries(attrs));
  const children: MockElement[] = [];

  const el: MockElement = {
    classSet,
    classList: {
      add: (...tokens: string[]) => {
        for (const t of tokens) classSet.add(t);
      },
      remove: (...tokens: string[]) => {
        for (const t of tokens) classSet.delete(t);
      },
      contains: (token: string) => classSet.has(token),
    },
    attributes,
    children,
    reflows: 0,
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      attributes.set(name, value);
    },
    getBoundingClientRect: () => {
      el.reflows += 1;
      return { width: 76, height: 76 };
    },
    querySelector: (selector: string) => el.querySelectorAll(selector)[0] ?? null,
    querySelectorAll: (selector: string) => {
      const results: MockElement[] = [];
      const matches = (node: MockElement): boolean => {
        if (selector === '[data-stick-index]') return node.attributes.has('data-stick-index');
        if (selector === '[data-box-index]') return node.attributes.has('data-box-index');
        if (selector === '.matchstick') return node.classSet.has('matchstick');
        if (selector === '.matchsticks-divider') return node.classSet.has('matchsticks-divider');
        return false;
      };
      const walk = (node: MockElement): void => {
        for (const child of node.children) {
          if (matches(child)) results.push(child);
          walk(child);
        }
      };
      walk(el);
      return results;
    },
  };

  return el;
}

function buildMockSvgFromHtml(svgHtml: string): MockElement {
  const root = createMockEl(['matchsticks-svg', 'is-scorer-svg']);

  const boxRegex = /<rect class="([^"]*)" data-box-index="(\d+)"/g;
  for (const match of svgHtml.matchAll(boxRegex)) {
    root.children.push(
      createMockEl(match[1]!.split(/\s+/), { 'data-box-index': match[2]! }),
    );
  }

  const dividerMatch = svgHtml.match(/<g class="(matchsticks-divider[^"]*)"/);
  if (dividerMatch) {
    root.children.push(createMockEl(dividerMatch[1]!.split(/\s+/)));
  }

  const slotRegex =
    /<g class="matchstick-slot" data-stick-index="(\d+)" transform="[^"]*"><g class="([^"]*)" data-stick-side="(\d+)" style="([^"]*)">/g;
  for (const match of svgHtml.matchAll(slotRegex)) {
    const slot = createMockEl(['matchstick-slot'], { 'data-stick-index': match[1]! });
    const stick = createMockEl(match[2]!.split(/\s+/), {
      'data-stick-side': match[3]!,
      style: match[4]!,
    });
    slot.children.push(stick);
    root.children.push(slot);
  }

  return root;
}

const NOOP_CALLBACKS: ScorerCallbacks = {
  onBack: () => {},
  onChangeTarget: () => {},
  onRequestReset: () => {},
  onConfirmReset: () => {},
  onCancelReset: () => {},
  onDeltaScore: () => {},
  onRenameTeam: () => {},
};

describe('U-32: Visibilidad y animaciones fluidas de fósforos en Anotador', () => {
  it('renderMatchsticksColumnSvg variante scorer separa rotación del slot, agranda viewBox e incluye vars direccionales', () => {
    const svg15 = renderMatchsticksColumnSvg(5, 15, 3, {
      variant: 'scorer',
      renderAllSlots: true,
    });
    expect(svg15).toContain('viewBox="0 0 108 260"');
    expect(svg15).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(svg15).toContain('is-scorer-svg');
    // 3 cajas * 5 slots = 15 slots pre-montados
    expect(svg15.match(/data-stick-index="/g)).toHaveLength(15);
    // La rotación orgánica vive en .matchstick-slot y NO en .matchstick
    expect(svg15).toMatch(
      /<g class="matchstick-slot" data-stick-index="0" transform="rotate\([^"]+\)"><g class="matchstick is-placed"/,
    );
    expect(svg15).toContain('is-just-completed');
    expect(svg15).toContain('--stick-from-rot:-10deg;--stick-delay:0ms');
    expect(svg15).toContain('matchstick-diagonal is-placed matchstick-new');
    expect(svg15).toContain('--stick-delay:70ms');

    const svg30Buenas = renderMatchsticksColumnSvg(16, 30, 14, {
      variant: 'scorer',
      renderAllSlots: true,
    });
    expect(svg30Buenas).toContain('viewBox="0 0 108 544"');
    expect(svg30Buenas.match(/data-stick-index="/g)).toHaveLength(30);
    expect(svg30Buenas).toContain('matchsticks-divider is-in-buenas');
    expect(svg30Buenas).toContain('font-size="11.5"');
  });

  it('patchScorerMatchsticksSvg parchea en sitio +1 rápido, 5to fósforo, -1 y reinicio sin pisar animaciones previas', () => {
    const initialHtml = renderMatchsticksColumnSvg(0, 30, 0, {
      variant: 'scorer',
      renderAllSlots: true,
    });
    const svgEl = buildMockSvgFromHtml(initialHtml);
    const getStick = (idx: number): MockElement =>
      svgEl.querySelectorAll('[data-stick-index]')[idx]!.querySelector('.matchstick')!;
    const getBox = (idx: number): MockElement => svgEl.querySelectorAll('[data-box-index]')[idx]!;

    // Primer +1: sólo el fósforo #0 pasa a is-placed + matchstick-new
    patchScorerMatchsticksSvg(svgEl as unknown as Element, 1, 0, 30);
    expect(getStick(0).classList.contains('is-placed')).toBe(true);
    expect(getStick(0).classList.contains('matchstick-new')).toBe(true);
    expect(getStick(0).classList.contains('is-unplaced')).toBe(false);
    expect(getStick(1).classList.contains('is-unplaced')).toBe(true);
    expect(getBox(0).classList.contains('is-active')).toBe(true);
    expect(getBox(0).classList.contains('is-complete')).toBe(false);

    // Segundo +1 rápido: preserva matchstick-new en #0 mientras anima #1
    patchScorerMatchsticksSvg(svgEl as unknown as Element, 2, 1, 30);
    expect(getStick(0).classList.contains('matchstick-new')).toBe(true);
    expect(getStick(1).classList.contains('matchstick-new')).toBe(true);
    expect(getStick(1).getAttribute('style')).toContain('--stick-delay:0ms');

    // Llegar a 5: marca el cierre de la primera caja con is-complete + is-just-completed
    patchScorerMatchsticksSvg(svgEl as unknown as Element, 5, 4, 30);
    expect(getStick(4).classList.contains('matchstick-diagonal')).toBe(true);
    expect(getStick(4).classList.contains('matchstick-new')).toBe(true);
    expect(getBox(0).classList.contains('is-complete')).toBe(true);
    expect(getBox(0).classList.contains('is-just-completed')).toBe(true);

    // Cruzar a Buenas (16) activa la clase is-in-buenas en el divisor
    patchScorerMatchsticksSvg(svgEl as unknown as Element, 16, 15, 30);
    expect(svgEl.querySelector('.matchsticks-divider')!.classList.contains('is-in-buenas')).toBe(true);

    // Resta -1 (16 -> 15): saca el fósforo #15 con is-removing y apaga is-in-buenas
    patchScorerMatchsticksSvg(svgEl as unknown as Element, 15, 16, 30);
    expect(getStick(15).classList.contains('is-removing')).toBe(true);
    expect(getStick(15).classList.contains('is-placed')).toBe(false);
    expect(svgEl.querySelector('.matchsticks-divider')!.classList.contains('is-in-buenas')).toBe(false);

    // Reinicio (15 -> 0): cascada reversa con is-removing en todos los colocados
    patchScorerMatchsticksSvg(svgEl as unknown as Element, 0, 15, 30);
    expect(getStick(0).classList.contains('is-removing')).toBe(true);
    expect(getStick(14).classList.contains('is-removing')).toBe(true);
    expect(getStick(14).getAttribute('style')).toContain('--stick-delay:0ms');
    expect(getStick(0).getAttribute('style')).toContain('--stick-delay:180ms');
    expect(getBox(0).classList.contains('is-active')).toBe(false);
    expect(getBox(0).classList.contains('is-complete')).toBe(false);
  });

  it('renderScorerView renderiza tanteador ampliado, badge de buenas y cartel de victoria', () => {
    const fakeContainer = {
      innerHTML: '',
      querySelector: () => null,
    } as unknown as HTMLElement;

    expect(isBuenasZone(14, 30)).toBe(false);
    expect(isBuenasZone(15, 30)).toBe(true);
    expect(isBuenasZone(15, 15)).toBe(false);

    renderScorerView(
      fakeContainer,
      {
        ...DEFAULT_SCORER_STATE,
        scoreA: 30,
        scoreB: 14,
        targetScore: 30,
      },
      [29, 14],
      false,
      true,
      NOOP_CALLBACKS,
    );

    expect(fakeContainer.innerHTML).toContain('is-scorer-svg');
    expect(fakeContainer.innerHTML).toContain('scorer-zone-label is-buenas" data-scorer-zone="A">15 buenas');
    expect(fakeContainer.innerHTML).toContain('scorer-zone-label " data-scorer-zone="B">14 malas');
    expect(fakeContainer.innerHTML).toContain('data-testid="scorer-victory-banner"');
    expect(fakeContainer.innerHTML).toContain('¡Ganó Nosotros!');
    expect(fakeContainer.innerHTML).toContain('Pantalla activa');
  });
});
