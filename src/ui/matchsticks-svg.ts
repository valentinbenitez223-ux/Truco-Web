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

const ORGANIC_ANGLES_DEG = [-1.8, 1.4, -1.2, 1.9, -1.5] as const;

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

  const guideRect = `<rect x="${boxX}" y="${boxY}" width="${s}" height="${s}" rx="2.5" fill="rgba(0,0,0,0.18)" stroke="var(--matchstick-guide, rgba(242,201,92,0.22))" stroke-width="1.1" stroke-dasharray="3 3" />`;

  const sticks: string[] = [];
  const limit = Math.max(0, Math.min(5, count));
  for (let i = 0; i < limit; i += 1) {
    const seg = segments[i]!;
    const globalIndex = boxOffset + i;
    const isNew = prevClamped !== undefined && globalIndex >= prevClamped;
    const cx = (seg.x1 + seg.x2) / 2;
    const cy = (seg.y1 + seg.y2) / 2;
    const angle = ORGANIC_ANGLES_DEG[(globalIndex + i) % ORGANIC_ANGLES_DEG.length]!;
    sticks.push(
      `<g class="matchstick ${isNew ? 'matchstick-new' : ''}" transform="rotate(${angle} ${cx} ${cy})">` +
        `<line x1="${seg.x1 + 0.8}" y1="${seg.y1 + 1.1}" x2="${seg.x2 + 0.8}" y2="${seg.y2 + 1.1}" stroke="rgba(0,0,0,0.55)" stroke-width="3.4" stroke-linecap="round" />` +
        `<line x1="${seg.x1}" y1="${seg.y1}" x2="${seg.x2}" y2="${seg.y2}" stroke="url(#truco-match-wood)" stroke-width="3.2" stroke-linecap="round" />` +
        `<circle cx="${seg.hx}" cy="${seg.hy}" r="2.9" fill="var(--matchstick-tip, #d63038)" stroke="#7d1218" stroke-width="0.6" />` +
        `<circle cx="${seg.hx - 0.8}" cy="${seg.hy - 0.8}" r="0.9" fill="#ffffff" fill-opacity="0.72" />` +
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
    `<line x1="4" y1="${dividerY}" x2="58" y2="${dividerY}" stroke="var(--accent-gold, #f0c351)" stroke-width="1.8" />`,
    `<text x="31" y="${dividerY - 4}" text-anchor="middle" font-size="6.8" font-weight="800" letter-spacing="0.8" fill="var(--text-muted, #d0c7b4)">MALAS</text>`,
    `<text x="31" y="${dividerY + 9}" text-anchor="middle" font-size="6.8" font-weight="800" letter-spacing="0.8" fill="var(--accent-gold, #f0c351)">BUENAS</text>`,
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
