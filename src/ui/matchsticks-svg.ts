import { TeamState } from '../engine/index.js';

interface StickSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly hx: number;
  readonly hy: number;
}

function renderMatchBox(
  boxX: number,
  boxY: number,
  count: number,
  boxOffset: number,
  prevClamped: number | undefined,
): string {
  const s = 30;
  const segments: readonly StickSegment[] = [
    { x1: boxX, y1: boxY + s, x2: boxX, y2: boxY + 2, hx: boxX, hy: boxY + 2 },
    { x1: boxX + 2, y1: boxY, x2: boxX + s - 2, y2: boxY, hx: boxX + s - 2, hy: boxY },
    { x1: boxX + s, y1: boxY + 2, x2: boxX + s, y2: boxY + s - 2, hx: boxX + s, hy: boxY + s - 2 },
    { x1: boxX + s - 2, y1: boxY + s, x2: boxX + 2, y2: boxY + s, hx: boxX + 2, hy: boxY + s },
    { x1: boxX + 3, y1: boxY + s - 3, x2: boxX + s - 3, y2: boxY + 3, hx: boxX + s - 3, hy: boxY + 3 },
  ];

  const guideRect = `<rect x="${boxX}" y="${boxY}" width="${s}" height="${s}" rx="2" fill="none" stroke="var(--matchstick-guide, rgba(255,255,255,0.12))" stroke-width="1.2" stroke-dasharray="3 3" />`;

  const sticks: string[] = [];
  const limit = Math.max(0, Math.min(5, count));
  for (let i = 0; i < limit; i += 1) {
    const seg = segments[i]!;
    const globalIndex = boxOffset + i;
    const isNew = prevClamped !== undefined && globalIndex >= prevClamped;
    sticks.push(
      `<g class="matchstick ${isNew ? 'matchstick-new' : ''}">` +
        `<line x1="${seg.x1}" y1="${seg.y1}" x2="${seg.x2}" y2="${seg.y2}" stroke="var(--matchstick-wood, #E8CA8C)" stroke-width="3.2" stroke-linecap="round" />` +
        `<circle cx="${seg.hx}" cy="${seg.hy}" r="2.6" fill="var(--matchstick-tip, #D9383A)" />` +
        `</g>`,
    );
  }

  return `${guideRect}${sticks.join('')}`;
}

/**
 * Renders traditional matchsticks (boxes of 5) for a single team column.
 */
export function renderMatchsticksColumnSvg(
  score: number,
  targetScore: 15 | 30,
  prevScore?: number,
): string {
  const clamped = Math.max(0, Math.min(targetScore, score));
  const prevClamped =
    prevScore !== undefined ? Math.max(0, Math.min(targetScore, prevScore)) : undefined;
  const boxX = 16;

  if (targetScore === 15) {
    const boxes: string[] = [];
    for (let b = 0; b < 3; b += 1) {
      const boxOffset = b * 5;
      const boxScore = Math.max(0, Math.min(5, clamped - boxOffset));
      boxes.push(renderMatchBox(boxX, 8 + b * 40, boxScore, boxOffset, prevClamped));
    }
    return `<svg viewBox="0 0 62 132" class="matchsticks-svg" aria-hidden="true">${boxes.join('')}</svg>`;
  }

  const malasBoxes: string[] = [];
  for (let b = 0; b < 3; b += 1) {
    const boxOffset = b * 5;
    const boxScore = Math.max(0, Math.min(5, clamped - boxOffset));
    malasBoxes.push(renderMatchBox(boxX, 8 + b * 38, boxScore, boxOffset, prevClamped));
  }

  const dividerY = 128;
  const divider = [
    `<line x1="4" y1="${dividerY}" x2="58" y2="${dividerY}" stroke="var(--accent-gold, #F0C04E)" stroke-width="1.8" />`,
    `<text x="31" y="${dividerY - 4}" text-anchor="middle" font-size="7" font-weight="700" fill="var(--text-muted, #BDD0C9)">MALAS</text>`,
    `<text x="31" y="${dividerY + 9}" text-anchor="middle" font-size="7" font-weight="700" fill="var(--accent-gold, #F0C04E)">BUENAS</text>`,
  ].join('');

  const buenasBoxes: string[] = [];
  for (let b = 0; b < 3; b += 1) {
    const boxOffset = 15 + b * 5;
    const boxScore = Math.max(0, Math.min(5, clamped - boxOffset));
    buenasBoxes.push(renderMatchBox(boxX, 144 + b * 38, boxScore, boxOffset, prevClamped));
  }

  return `<svg viewBox="0 0 62 264" class="matchsticks-svg" aria-hidden="true">${malasBoxes.join('')}${divider}${buenasBoxes.join('')}</svg>`;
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
): string {
  const you = teams[0].score;
  const bot = teams[1].score;

  return `
    <div class="scoreboard-panel" data-testid="scoreboard-panel">
      <div class="scoreboard-col">
        <div class="scoreboard-team-name">Vos</div>
        <div class="scoreboard-numeric" data-testid="score-team-0">${you}</div>
        <div class="scoreboard-sub">${getZoneCaption(you, targetScore)}</div>
        ${renderMatchsticksColumnSvg(you, targetScore, prevScores?.[0])}
      </div>
      <div class="scoreboard-divider" aria-hidden="true"></div>
      <div class="scoreboard-col">
        <div class="scoreboard-team-name">IA</div>
        <div class="scoreboard-numeric" data-testid="score-team-1">${bot}</div>
        <div class="scoreboard-sub">${getZoneCaption(bot, targetScore)}</div>
        ${renderMatchsticksColumnSvg(bot, targetScore, prevScores?.[1])}
      </div>
    </div>
  `;
}

/**
 * Formats the compact top-bar score label (e.g. "Vos 18 · IA 14 — 3 buenas").
 */
export function formatCompactScoreText(
  teams: readonly [TeamState, TeamState],
  targetScore: 15 | 30,
): string {
  const you = teams[0].score;
  const bot = teams[1].score;
  if (targetScore === 15) {
    return `Vos ${you} · IA ${bot} / 15`;
  }
  const maxScore = Math.max(you, bot);
  if (maxScore >= 15) {
    return `Vos ${you} · IA ${bot} — ${maxScore - 15} buenas`;
  }
  return `Vos ${you} · IA ${bot} — malas`;
}

/**
 * Formats ultra-compact score label for narrow viewports (< 400px).
 */
export function formatUltraCompactScoreText(teams: readonly [TeamState, TeamState]): string {
  return `Vos ${teams[0].score} · IA ${teams[1].score}`;
}
