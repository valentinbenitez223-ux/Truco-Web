import { TeamState } from '../engine/index.js';
import { escapeHtml } from './html-escape.js';

interface StickSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly hx: number;
  readonly hy: number;
}

export interface MatchsticksSvgOptions {
  readonly variant?: 'compact' | 'scorer';
  readonly renderAllSlots?: boolean;
}

const ORGANIC_ANGLES_DEG = [-1.8, 1.4, -1.2, 1.9, -1.5] as const;

const DIRECTIONAL_FROM_VARS: readonly string[] = [
  '--stick-from-x:-12px;--stick-from-y:-16px;--stick-from-rot:-13deg',
  '--stick-from-x:10px;--stick-from-y:-18px;--stick-from-rot:10deg',
  '--stick-from-x:14px;--stick-from-y:-14px;--stick-from-rot:13deg',
  '--stick-from-x:10px;--stick-from-y:15px;--stick-from-rot:-10deg',
  '--stick-from-x:-16px;--stick-from-y:-20px;--stick-from-rot:-16deg',
];

function buildStickStyleVars(sideIndex: number, delayMs?: number): string {
  const base = DIRECTIONAL_FROM_VARS[sideIndex % 5]!;
  return delayMs !== undefined ? `${base};--stick-delay:${delayMs}ms` : base;
}

function getBoxSegments(
  boxX: number,
  boxY: number,
  variant: 'compact' | 'scorer',
): { readonly size: number; readonly segments: readonly StickSegment[] } {
  if (variant === 'scorer') {
    const s = 76;
    return {
      size: s,
      segments: [
        // Pinwheel perimeter: adjacent heads never collide inside 76x76
        { x1: boxX + 5, y1: boxY + s - 9, x2: boxX + 5, y2: boxY + 9, hx: boxX + 5, hy: boxY + 9 },
        { x1: boxX + 15, y1: boxY + 5, x2: boxX + s - 9, y2: boxY + 5, hx: boxX + s - 9, hy: boxY + 5 },
        { x1: boxX + s - 5, y1: boxY + 15, x2: boxX + s - 5, y2: boxY + s - 9, hx: boxX + s - 5, hy: boxY + s - 9 },
        { x1: boxX + s - 15, y1: boxY + s - 5, x2: boxX + 9, y2: boxY + s - 5, hx: boxX + 9, hy: boxY + s - 5 },
        { x1: boxX + 13, y1: boxY + s - 13, x2: boxX + s - 13, y2: boxY + 13, hx: boxX + s - 13, hy: boxY + 13 },
      ],
    };
  }

  const s = 30;
  return {
    size: s,
    segments: [
      { x1: boxX, y1: boxY + s, x2: boxX, y2: boxY + 2, hx: boxX, hy: boxY + 2 },
      { x1: boxX + 2, y1: boxY, x2: boxX + s - 2, y2: boxY, hx: boxX + s - 2, hy: boxY },
      { x1: boxX + s, y1: boxY + 2, x2: boxX + s, y2: boxY + s - 2, hx: boxX + s, hy: boxY + s - 2 },
      { x1: boxX + s - 2, y1: boxY + s, x2: boxX + 2, y2: boxY + s, hx: boxX + 2, hy: boxY + s },
      { x1: boxX + 3, y1: boxY + s - 3, x2: boxX + s - 3, y2: boxY + 3, hx: boxX + s - 3, hy: boxY + 3 },
    ],
  };
}

function renderMatchBox(
  boxX: number,
  boxY: number,
  count: number,
  boxOffset: number,
  prevClamped: number | undefined,
  variant: 'compact' | 'scorer',
  renderAllSlots: boolean,
): string {
  const { size: s, segments } = getBoxSegments(boxX, boxY, variant);
  const boxIndex = Math.floor(boxOffset / 5);
  const clampedCount = Math.max(0, Math.min(5, count));
  const prevBoxCount =
    prevClamped !== undefined ? Math.max(0, Math.min(5, prevClamped - boxOffset)) : clampedCount;
  const justCompleted = prevClamped !== undefined && clampedCount === 5 && prevBoxCount < 5;

  const boxClasses = [
    'matchbox-well',
    clampedCount > 0 ? 'is-active' : '',
    clampedCount === 5 ? 'is-complete' : '',
    justCompleted ? 'is-just-completed' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const guideRect =
    variant === 'scorer'
      ? `<rect class="${boxClasses}" data-box-index="${boxIndex}" x="${boxX}" y="${boxY}" width="${s}" height="${s}" rx="6" fill="rgba(0,0,0,0.22)" stroke="var(--matchstick-guide, rgba(220,182,104,0.42))" stroke-width="1.6" stroke-dasharray="5 4" />`
      : `<rect class="${boxClasses}" data-box-index="${boxIndex}" x="${boxX}" y="${boxY}" width="${s}" height="${s}" rx="2.5" fill="rgba(0,0,0,0.18)" stroke="var(--matchstick-guide, rgba(220,182,104,0.42))" stroke-width="1.1" stroke-dasharray="3 3" />`;

  const innerGuides =
    variant === 'scorer'
      ? `<g class="matchbox-slot-guides" aria-hidden="true">${segments
          .slice(0, 4)
          .map(
            (seg) =>
              `<line x1="${seg.x1}" y1="${seg.y1}" x2="${seg.x2}" y2="${seg.y2}" stroke="var(--matchstick-guide, rgba(220,182,104,0.42))" stroke-opacity="0.28" stroke-width="1.3" stroke-linecap="round" />`,
          )
          .join('')}</g>`
      : '';

  const sticks: string[] = [];
  const loopLimit = renderAllSlots ? 5 : clampedCount;

  for (let i = 0; i < loopLimit; i += 1) {
    const seg = segments[i]!;
    const globalIndex = boxOffset + i;
    const isPlaced = i < clampedCount;
    const isNew = isPlaced && prevClamped !== undefined && globalIndex >= prevClamped;
    const addedOrder = isNew && prevClamped !== undefined ? globalIndex - prevClamped : 0;
    const delayMs = isNew ? Math.min(addedOrder * 70, 420) : undefined;
    const cx = (seg.x1 + seg.x2) / 2;
    const cy = (seg.y1 + seg.y2) / 2;
    const angle = ORGANIC_ANGLES_DEG[(globalIndex + i) % ORGANIC_ANGLES_DEG.length]!;
    const stickClasses = [
      'matchstick',
      i === 4 ? 'matchstick-diagonal' : '',
      isPlaced ? 'is-placed' : 'is-unplaced',
      isNew ? 'matchstick-new' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const styleVars = buildStickStyleVars(i, delayMs);

    const innerStick =
      variant === 'scorer'
        ? `<g class="matchstick-shadow">` +
          `<line x1="${seg.x1 + 1.8}" y1="${seg.y1 + 2.4}" x2="${seg.x2 + 1.8}" y2="${seg.y2 + 2.4}" stroke="rgba(0,0,0,0.52)" stroke-width="7.8" stroke-linecap="round" />` +
          `<circle cx="${seg.hx + 1.8}" cy="${seg.hy + 2.4}" r="6.6" fill="rgba(0,0,0,0.52)" />` +
          `</g>` +
          `<line x1="${seg.x1}" y1="${seg.y1}" x2="${seg.x2}" y2="${seg.y2}" stroke="var(--matchstick-wood-dark, #bd9550)" stroke-width="7.4" stroke-linecap="round" />` +
          `<line x1="${seg.x1}" y1="${seg.y1}" x2="${seg.x2}" y2="${seg.y2}" stroke="var(--matchstick-wood, #ebd094)" stroke-width="5.2" stroke-linecap="round" />` +
          `<line x1="${seg.x1}" y1="${seg.y1}" x2="${seg.x2}" y2="${seg.y2}" stroke="rgba(255,250,235,0.48)" stroke-width="1.6" stroke-linecap="round" />` +
          `<circle cx="${seg.hx}" cy="${seg.hy}" r="6.6" fill="var(--matchstick-tip, #d63038)" stroke="#6e0e14" stroke-width="1.2" />` +
          `<circle cx="${seg.hx - 1.8}" cy="${seg.hy - 1.8}" r="2.1" fill="#fff6f2" fill-opacity="0.82" />` +
          `<circle class="matchstick-glint" cx="${seg.hx}" cy="${seg.hy}" r="9.4" fill="none" stroke="rgba(255,222,122,0.88)" stroke-width="1.8" opacity="0" />`
        : `<line x1="${seg.x1 + 0.8}" y1="${seg.y1 + 1.1}" x2="${seg.x2 + 0.8}" y2="${seg.y2 + 1.1}" stroke="rgba(0,0,0,0.55)" stroke-width="3.4" stroke-linecap="round" />` +
          `<line x1="${seg.x1}" y1="${seg.y1}" x2="${seg.x2}" y2="${seg.y2}" stroke="var(--matchstick-wood, #ebd094)" stroke-width="3.2" stroke-linecap="round" />` +
          `<circle cx="${seg.hx}" cy="${seg.hy}" r="2.9" fill="var(--matchstick-tip, #d63038)" stroke="#7d1218" stroke-width="0.6" />` +
          `<circle cx="${seg.hx - 0.8}" cy="${seg.hy - 0.8}" r="0.9" fill="#ffffff" fill-opacity="0.72" />`;

    sticks.push(
      `<g class="matchstick-slot" data-stick-index="${globalIndex}" transform="rotate(${angle} ${cx} ${cy})">` +
        `<g class="${stickClasses}" data-stick-side="${i}" style="${styleVars}">` +
        innerStick +
        `</g>` +
        `</g>`,
    );
  }

  return `${guideRect}${innerGuides}${sticks.join('')}`;
}

/**
 * Renders traditional matchsticks (boxes of 5) for a single team column.
 */
export function renderMatchsticksColumnSvg(
  score: number,
  targetScore: 15 | 30,
  prevScore?: number,
  options?: MatchsticksSvgOptions,
): string {
  const variant = options?.variant ?? 'compact';
  const renderAllSlots = options?.renderAllSlots ?? false;
  const clamped = Math.max(0, Math.min(targetScore, score));
  const prevClamped =
    prevScore !== undefined ? Math.max(0, Math.min(targetScore, prevScore)) : undefined;
  const boxX = 16;

  if (variant === 'scorer') {
    if (targetScore === 15) {
      const boxes: string[] = [];
      for (let b = 0; b < 3; b += 1) {
        const boxOffset = b * 5;
        const boxScore = Math.max(0, Math.min(5, clamped - boxOffset));
        boxes.push(
          renderMatchBox(boxX, 6 + b * 86, boxScore, boxOffset, prevClamped, 'scorer', renderAllSlots),
        );
      }
      return `<svg viewBox="0 0 108 260" preserveAspectRatio="xMidYMid meet" class="matchsticks-svg is-scorer-svg" aria-hidden="true">${boxes.join('')}</svg>`;
    }

    const malasBoxes: string[] = [];
    for (let b = 0; b < 3; b += 1) {
      const boxOffset = b * 5;
      const boxScore = Math.max(0, Math.min(5, clamped - boxOffset));
      malasBoxes.push(
        renderMatchBox(boxX, 6 + b * 84, boxScore, boxOffset, prevClamped, 'scorer', renderAllSlots),
      );
    }

    const dividerY = 271;
    const divider = [
      `<g class="matchsticks-divider ${clamped > 15 ? 'is-in-buenas' : ''}">`,
      `<line x1="4" y1="${dividerY}" x2="44" y2="${dividerY}" stroke="var(--accent-gold, #f0c351)" stroke-width="2.6" stroke-linecap="round" />`,
      `<line x1="64" y1="${dividerY}" x2="104" y2="${dividerY}" stroke="var(--accent-gold, #f0c351)" stroke-width="2.6" stroke-linecap="round" />`,
      `<polygon points="54,266 59,271 54,276 49,271" fill="var(--accent-gold, #f0c351)" />`,
      `<text x="54" y="262" text-anchor="middle" font-size="11.5" font-weight="800" letter-spacing="1.6" fill="var(--text-muted, #d0c7b4)">MALAS</text>`,
      `<text x="54" y="286" text-anchor="middle" font-size="11.5" font-weight="900" letter-spacing="1.6" fill="var(--accent-gold, #f0c351)">BUENAS</text>`,
      `</g>`,
    ].join('');

    const buenasBoxes: string[] = [];
    for (let b = 0; b < 3; b += 1) {
      const boxOffset = 15 + b * 5;
      const boxScore = Math.max(0, Math.min(5, clamped - boxOffset));
      buenasBoxes.push(
        renderMatchBox(boxX, 294 + b * 84, boxScore, boxOffset, prevClamped, 'scorer', renderAllSlots),
      );
    }

    return `<svg viewBox="0 0 108 544" preserveAspectRatio="xMidYMid meet" class="matchsticks-svg is-scorer-svg" aria-hidden="true">${malasBoxes.join('')}${divider}${buenasBoxes.join('')}</svg>`;
  }

  if (targetScore === 15) {
    const boxes: string[] = [];
    for (let b = 0; b < 3; b += 1) {
      const boxOffset = b * 5;
      const boxScore = Math.max(0, Math.min(5, clamped - boxOffset));
      boxes.push(
        renderMatchBox(boxX, 8 + b * 40, boxScore, boxOffset, prevClamped, 'compact', renderAllSlots),
      );
    }
    return `<svg viewBox="0 0 62 132" class="matchsticks-svg" aria-hidden="true">${boxes.join('')}</svg>`;
  }

  const malasBoxes: string[] = [];
  for (let b = 0; b < 3; b += 1) {
    const boxOffset = b * 5;
    const boxScore = Math.max(0, Math.min(5, clamped - boxOffset));
    malasBoxes.push(
      renderMatchBox(boxX, 8 + b * 38, boxScore, boxOffset, prevClamped, 'compact', renderAllSlots),
    );
  }

  const dividerY = 128;
  const divider = [
    `<line x1="4" y1="${dividerY}" x2="58" y2="${dividerY}" stroke="var(--accent-gold, #f0c351)" stroke-width="1.8" />`,
    `<text x="31" y="${dividerY - 4}" text-anchor="middle" font-size="6.8" font-weight="800" letter-spacing="0.8" fill="var(--text-muted, #d0c7b4)">MALAS</text>`,
    `<text x="31" y="${dividerY + 9}" text-anchor="middle" font-size="6.8" font-weight="800" letter-spacing="0.8" fill="var(--accent-gold, #f0c351)">BUENAS</text>`,
  ].join('');

  const buenasBoxes: string[] = [];
  for (let b = 0; b < 3; b += 1) {
    const boxOffset = 15 + b * 5;
    const boxScore = Math.max(0, Math.min(5, clamped - boxOffset));
    buenasBoxes.push(
      renderMatchBox(boxX, 144 + b * 38, boxScore, boxOffset, prevClamped, 'compact', renderAllSlots),
    );
  }

  return `<svg viewBox="0 0 62 264" class="matchsticks-svg" aria-hidden="true">${malasBoxes.join('')}${divider}${buenasBoxes.join('')}</svg>`;
}

/**
 * Surgically updates an existing scorer SVG element in place so CSS animations on
 * newly added/removed matchsticks play smoothly without rebuilding unaffected DOM nodes.
 */
export function patchScorerMatchsticksSvg(
  svgEl: Element,
  nextScore: number,
  prevScore: number,
  targetScore: 15 | 30,
): void {
  const nextClamped = Math.max(0, Math.min(targetScore, nextScore));
  const prevClamped = Math.max(0, Math.min(targetScore, prevScore));

  const slots = svgEl.querySelectorAll('[data-stick-index]');
  slots.forEach((slot) => {
    const rawIdx = slot.getAttribute('data-stick-index');
    const k = rawIdx !== null ? Number(rawIdx) : NaN;
    if (!Number.isFinite(k)) return;
    const stick = slot.querySelector('.matchstick');
    if (!stick) return;
    const rawSide = stick.getAttribute('data-stick-side');
    const side = rawSide !== null && Number.isFinite(Number(rawSide)) ? Number(rawSide) : k % 5;

    if (k < nextClamped && k >= prevClamped) {
      stick.classList.remove('is-unplaced', 'is-removing');
      if (stick.classList.contains('matchstick-new')) {
        stick.classList.remove('matchstick-new');
        void stick.getBoundingClientRect?.();
      }
      const addedOrder = k - prevClamped;
      const delayMs = Math.min(addedOrder * 70, 420);
      stick.setAttribute('style', buildStickStyleVars(side, delayMs));
      stick.classList.add('is-placed', 'matchstick-new');
    } else if (k < nextClamped && k < prevClamped) {
      // Preserve any active matchstick-new animation on rapid consecutive taps
      stick.classList.remove('is-unplaced', 'is-removing');
      stick.classList.add('is-placed');
    } else if (k >= nextClamped && k < prevClamped) {
      stick.classList.remove('is-placed', 'is-unplaced', 'matchstick-new');
      if (stick.classList.contains('is-removing')) {
        stick.classList.remove('is-removing');
        void stick.getBoundingClientRect?.();
      }
      const removedOrder = Math.max(0, prevClamped - 1 - k);
      const delayMs = Math.min(removedOrder * 20, 180);
      stick.setAttribute('style', buildStickStyleVars(side, delayMs));
      stick.classList.add('is-removing');
    } else if (!stick.classList.contains('is-removing')) {
      stick.classList.remove('is-placed', 'matchstick-new');
      stick.classList.add('is-unplaced');
    }
  });

  const boxes = svgEl.querySelectorAll('[data-box-index]');
  boxes.forEach((boxEl) => {
    const rawBoxIdx = boxEl.getAttribute('data-box-index');
    const b = rawBoxIdx !== null ? Number(rawBoxIdx) : NaN;
    if (!Number.isFinite(b)) return;
    const boxOffset = b * 5;
    const boxCount = Math.max(0, Math.min(5, nextClamped - boxOffset));
    const prevBoxCount = Math.max(0, Math.min(5, prevClamped - boxOffset));

    if (boxCount > 0) {
      boxEl.classList.add('is-active');
    } else {
      boxEl.classList.remove('is-active');
    }

    if (boxCount === 5) {
      boxEl.classList.add('is-complete');
      if (prevBoxCount < 5) {
        boxEl.classList.remove('is-just-completed');
        void boxEl.getBoundingClientRect?.();
        boxEl.classList.add('is-just-completed');
      }
    } else {
      boxEl.classList.remove('is-complete', 'is-just-completed');
    }
  });

  const divider = svgEl.querySelector('.matchsticks-divider');
  if (divider) {
    if (nextClamped > 15) {
      divider.classList.add('is-in-buenas');
    } else {
      divider.classList.remove('is-in-buenas');
    }
  }
}

function getZoneCaption(score: number, targetScore: 15 | 30): string {
  if (targetScore === 15) {
    return `${score} / 15`;
  }
  if (score >= 15) {
    return `${score - 15} buenas`;
  }
  return `${score} malas`;
}

/**
 * Renders the full two-team matchstick scoreboard with explicit numeric totals.
 */
export function renderScoreboardPanel(
  teams: readonly [TeamState, TeamState],
  targetScore: 15 | 30,
  prevScores?: readonly [number, number],
  teamNames: readonly [string, string] = ['Vos', 'IA'],
): string {
  const you = teams[0].score;
  const bot = teams[1].score;

  return `
    <div class="scoreboard-panel" data-testid="scoreboard-panel">
      <div class="scoreboard-col">
        <div class="scoreboard-team-name">${escapeHtml(teamNames[0])}</div>
        <div class="scoreboard-numeric" data-testid="score-team-0">${you}</div>
        <div class="scoreboard-sub">${getZoneCaption(you, targetScore)}</div>
        ${renderMatchsticksColumnSvg(you, targetScore, prevScores?.[0])}
      </div>
      <div class="scoreboard-divider" aria-hidden="true"></div>
      <div class="scoreboard-col">
        <div class="scoreboard-team-name">${escapeHtml(teamNames[1])}</div>
        <div class="scoreboard-numeric" data-testid="score-team-1">${bot}</div>
        <div class="scoreboard-sub">${getZoneCaption(bot, targetScore)}</div>
        ${renderMatchsticksColumnSvg(bot, targetScore, prevScores?.[1])}
      </div>
    </div>
  `;
}

/**
 * Formats an individual team score in compact Criollo notation (`14M` for malas, `3B` for buenas).
 */
export function formatCriolloTeamScore(score: number, targetScore: 15 | 30): string {
  if (targetScore === 15) {
    return `${score}`;
  }
  return score < 15 ? `${score}M` : `${score - 15}B`;
}

/**
 * Renders a compact inline phosphor-matchstick icon for the top-bar score pill button.
 */
export function renderMiniMatchstickIconSvg(): string {
  return `<svg class="score-pill-match-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><line x1="3.2" y1="13.2" x2="10.2" y2="4.2" stroke="var(--matchstick-wood)" stroke-width="2" stroke-linecap="round"/><circle cx="10.9" cy="3.3" r="1.8" fill="var(--matchstick-tip)"/><line x1="6.6" y1="13.6" x2="12.8" y2="5.6" stroke="var(--matchstick-wood-dark)" stroke-width="1.8" stroke-linecap="round"/><circle cx="13.4" cy="4.8" r="1.6" fill="var(--matchstick-tip)"/></svg>`;
}

/**
 * Formats the compact top-bar score label (e.g. "Vos 14M · IA 3B").
 */
export function formatCompactScoreText(
  teams: readonly [TeamState, TeamState],
  targetScore: 15 | 30,
  teamNames: readonly [string, string] = ['Vos', 'IA'],
): string {
  const you = teams[0].score;
  const bot = teams[1].score;
  if (targetScore === 15) {
    return `${teamNames[0]} ${you} · ${teamNames[1]} ${bot} / 15`;
  }
  return `${teamNames[0]} ${formatCriolloTeamScore(you, 30)} · ${teamNames[1]} ${formatCriolloTeamScore(bot, 30)}`;
}

/**
 * Formats ultra-compact score label for narrow viewports (< 420px) without truncation at 360px.
 */
export function formatUltraCompactScoreText(
  teams: readonly [TeamState, TeamState],
  teamNames: readonly [string, string] = ['Vos', 'IA'],
  targetScore: 15 | 30 = 30,
): string {
  const shortA = teamNames[0] === 'Nosotros' ? 'Nos' : teamNames[0];
  const shortB = teamNames[1] === 'Ellos' ? 'Ell' : teamNames[1];
  const you = formatCriolloTeamScore(teams[0].score, targetScore);
  const bot = formatCriolloTeamScore(teams[1].score, targetScore);
  return targetScore === 15 ? `${shortA} ${you} · ${shortB} ${bot} /15` : `${shortA} ${you} · ${shortB} ${bot}`;
}
