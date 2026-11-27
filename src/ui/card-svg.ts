import { Card, CardId, Rank, Suit } from '../engine/index.js';

const SUIT_LABELS: Record<Suit, string> = {
  espada: 'Espada',
  basto: 'Basto',
  oro: 'Oro',
  copa: 'Copa',
};

const SUIT_COLORS: Record<Suit, string> = {
  espada: 'var(--suit-espada)',
  basto: 'var(--suit-basto)',
  oro: 'var(--suit-oro)',
  copa: 'var(--suit-copa)',
};

const BRAVO_CARDS = new Set<CardId>(['1_espada', '1_basto', '7_espada', '7_oro']);

const cardSvgCache = new Map<CardId, string>();
const suitIconCache = new Map<string, string>();
let cardBackCache: string | null = null;

/**
 * Returns the Spanish display name for a suit.
 */
export function getSuitDisplayName(suit: Suit): string {
  return SUIT_LABELS[suit];
}

/**
 * Returns descriptive accessible label for a Spanish card.
 */
export function getCardAriaLabel(card: Card): string {
  return `${card.rank} de ${SUIT_LABELS[card.suit]}`;
}

function getSuitGlyphInner(suit: Suit): string {
  switch (suit) {
    case 'espada':
      return [
        '<polygon points="16,2 20,8 19,21 13,21 12,8" fill="currentColor" />',
        '<line x1="16" y1="4" x2="16" y2="20" stroke="#ffffff" stroke-opacity="0.48" stroke-width="1.4" stroke-linecap="round" />',
        '<rect x="9" y="21" width="14" height="3" rx="1.5" fill="currentColor" />',
        '<rect x="14.3" y="24" width="3.4" height="4.5" rx="1" fill="currentColor" />',
        '<circle cx="16" cy="29.5" r="2.2" fill="currentColor" />',
      ].join('');
    case 'basto':
      return [
        '<path d="M13 4 C13 2.3 19 2.3 19 4 L21 20 C21.2 25 19.5 29.5 16 29.5 C12.5 29.5 10.8 25 11 20 Z" fill="currentColor" />',
        '<ellipse cx="16" cy="8.5" rx="4.2" ry="1.4" fill="var(--suit-basto-accent, #8B5E34)" />',
        '<ellipse cx="16" cy="17.5" rx="5.1" ry="1.6" fill="var(--suit-basto-accent, #8B5E34)" />',
        '<circle cx="13.5" cy="13" r="1.3" fill="#ffffff" fill-opacity="0.35" />',
        '<circle cx="18.3" cy="23" r="1.4" fill="#ffffff" fill-opacity="0.28" />',
      ].join('');
    case 'oro':
      return [
        '<circle cx="16" cy="16" r="12.5" fill="currentColor" />',
        '<circle cx="16" cy="16" r="9.4" fill="none" stroke="#ffffff" stroke-opacity="0.55" stroke-width="1.5" />',
        '<polygon points="16,7.5 18.2,13.3 24.5,13.5 19.5,17.3 21.3,23.5 16,19.9 10.7,23.5 12.5,17.3 7.5,13.5 13.8,13.3" fill="#ffffff" fill-opacity="0.72" />',
        '<circle cx="16" cy="16" r="2.6" fill="currentColor" />',
      ].join('');
    case 'copa':
      return [
        '<path d="M8 5 H24 L22.5 13.5 C21.8 17.5 19 19.5 16 19.5 C13 19.5 10.2 17.5 9.5 13.5 Z" fill="currentColor" />',
        '<path d="M10.5 7.5 H21.5" stroke="#ffffff" stroke-opacity="0.5" stroke-width="1.6" stroke-linecap="round" />',
        '<rect x="14.2" y="19" width="3.6" height="6.5" fill="currentColor" />',
        '<path d="M9.5 27.5 C11.5 25 20.5 25 22.5 27.5 L23 29.5 H9 Z" fill="currentColor" />',
      ].join('');
  }
}

/**
 * Renders a crisp inline SVG suit icon (0..32 viewBox).
 */
export function renderSuitIconSvg(suit: Suit, size = 20): string {
  const key = `${suit}:${size}`;
  const cached = suitIconCache.get(key);
  if (cached) {
    return cached;
  }
  const svg = `<svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true" style="color:${SUIT_COLORS[suit]}">${getSuitGlyphInner(suit)}</svg>`;
  suitIconCache.set(key, svg);
  return svg;
}

type PipCoord = readonly [number, number, boolean?];

const PIP_LAYOUTS: Readonly<Record<1 | 2 | 3 | 4 | 5 | 6 | 7, readonly PipCoord[]>> = {
  1: [[50, 75]],
  2: [
    [50, 48],
    [50, 102, true],
  ],
  3: [
    [50, 42],
    [50, 75],
    [50, 108, true],
  ],
  4: [
    [36, 48],
    [64, 48],
    [36, 102, true],
    [64, 102, true],
  ],
  5: [
    [36, 46],
    [64, 46],
    [50, 75],
    [36, 104, true],
    [64, 104, true],
  ],
  6: [
    [36, 44],
    [64, 44],
    [36, 75],
    [64, 75],
    [36, 106, true],
    [64, 106, true],
  ],
  7: [
    [36, 43],
    [64, 43],
    [50, 59],
    [36, 77],
    [64, 77],
    [36, 107, true],
    [64, 107, true],
  ],
};

function renderPip(suit: Suit, x: number, y: number, scale: number, flipped = false): string {
  const half = 16;
  return `<g transform="translate(${x} ${y})${flipped ? ' rotate(180)' : ''} scale(${scale}) translate(${-half} ${-half})">${getSuitGlyphInner(suit)}</g>`;
}

function renderCourtEmblem(rank: 10 | 11 | 12, suit: Suit): string {
  let emblem = '';
  if (rank === 10) {
    // Sota: clean heraldic shield
    emblem = [
      '<path d="M36 46 H64 V65 C64 79 50 87 50 87 C50 87 36 79 36 65 Z" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="2.4" />',
      '<path d="M50 48 V84 M38 62 H62" stroke="currentColor" stroke-width="1.5" stroke-opacity="0.45" />',
    ].join('');
  } else if (rank === 11) {
    // Caballo: clean geometric chevron crest
    emblem = [
      '<polygon points="50,44 67,62 61,85 39,85 33,62" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" />',
      '<polyline points="40,67 50,55 60,67" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />',
      '<polyline points="42,76 50,66 58,76" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />',
    ].join('');
  } else {
    // Rey: clean 3-point royal crown
    emblem = [
      '<polygon points="33,77 35,53 43,63 50,45 57,63 65,53 67,77" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" />',
      '<rect x="33" y="79" width="34" height="5" rx="2" fill="currentColor" />',
      '<circle cx="35" cy="51" r="2.2" fill="currentColor" />',
      '<circle cx="50" cy="43" r="2.5" fill="currentColor" />',
      '<circle cx="65" cy="51" r="2.2" fill="currentColor" />',
    ].join('');
  }

  return [
    '<rect x="24" y="34" width="52" height="82" rx="8" fill="currentColor" fill-opacity="0.06" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.5" />',
    emblem,
    renderPip(suit, 50, 101, 0.72, false),
  ].join('');
}

function renderCornerIndex(rank: Rank, suit: Suit, bottomRight: boolean): string {
  const rankFontSize = rank >= 10 ? 15 : 17;
  const rankX = rank >= 10 ? 13.5 : 14;
  const content = [
    `<text x="${rankX}" y="21" text-anchor="middle" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" font-weight="800" font-size="${rankFontSize}" letter-spacing="-0.5" fill="currentColor">${rank}</text>`,
    `<g transform="translate(14 31) scale(0.46) translate(-16 -16)">${getSuitGlyphInner(suit)}</g>`,
  ].join('');

  if (!bottomRight) {
    return content;
  }
  return `<g transform="rotate(180 50 75)">${content}</g>`;
}

function renderCardCenter(card: Card, isBravo: boolean): string {
  if (card.rank === 10 || card.rank === 11 || card.rank === 12) {
    return renderCourtEmblem(card.rank, card.suit);
  }
  const coords = PIP_LAYOUTS[card.rank];
  if (card.rank === 1) {
    const halo = isBravo
      ? '<circle cx="50" cy="75" r="27" fill="var(--card-bravo-glow, rgba(212,163,40,0.14))" stroke="var(--card-bravo-stroke, #C9941A)" stroke-width="1.4" stroke-dasharray="3 2" />'
      : '<circle cx="50" cy="75" r="24" fill="currentColor" fill-opacity="0.06" />';
    return `${halo}${renderPip(card.suit, 50, 75, 1.48, false)}`;
  }

  const scale = card.rank <= 4 ? 0.8 : 0.68;
  return coords
    .map(([x, y, flipped]) => renderPip(card.suit, x, y, scale, Boolean(flipped)))
    .join('');
}

/**
 * Generates clean, modular geometric SVG markup for any of the 40 Spanish cards.
 */
export function renderCardSvg(card: Card): string {
  const cached = cardSvgCache.get(card.id);
  if (cached) {
    return cached;
  }

  const isBravo = BRAVO_CARDS.has(card.id);
  const color = SUIT_COLORS[card.suit];

  const bravoFrame = isBravo
    ? [
        '<rect x="6.5" y="6.5" width="87" height="137" rx="7" fill="none" stroke="var(--card-bravo-stroke, #C9941A)" stroke-width="1.6" />',
        '<polygon points="50,3.5 53,6.5 50,9.5 47,6.5" fill="var(--card-bravo-stroke, #C9941A)" />',
        '<polygon points="50,140.5 53,143.5 50,146.5 47,143.5" fill="var(--card-bravo-stroke, #C9941A)" />',
      ].join('')
    : '<rect x="6.5" y="6.5" width="87" height="137" rx="7" fill="none" stroke="var(--card-inner-frame, rgba(22,36,29,0.12))" stroke-width="1" />';

  const svg = [
    `<svg viewBox="0 0 100 150" class="card-svg${isBravo ? ' is-bravo' : ''}" aria-hidden="true" style="color:${color}">`,
    '<rect x="1.5" y="1.5" width="97" height="147" rx="10" fill="var(--card-bg, #FCFBF7)" stroke="var(--card-border, #C9C3B4)" stroke-width="2.5" />',
    bravoFrame,
    renderCornerIndex(card.rank, card.suit, false),
    renderCornerIndex(card.rank, card.suit, true),
    renderCardCenter(card, isBravo),
    '</svg>',
  ].join('');

  cardSvgCache.set(card.id, svg);
  return svg;
}

/**
 * Renders the geometric SVG card back for hidden opponent cards.
 */
export function renderCardBackSvg(): string {
  if (cardBackCache) {
    return cardBackCache;
  }

  const diamonds: string[] = [];
  for (let row = 0; row < 5; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      const cx = 24 + col * 26;
      const cy = 27 + row * 24;
      diamonds.push(
        `<polygon points="${cx},${cy - 8} ${cx + 8},${cy} ${cx},${cy + 8} ${cx - 8},${cy}" fill="none" stroke="var(--card-back-pattern, #D7B45A)" stroke-opacity="0.48" stroke-width="1.4" />`,
      );
    }
  }

  cardBackCache = [
    '<svg viewBox="0 0 100 150" class="card-back-svg" aria-hidden="true">',
    '<rect x="1.5" y="1.5" width="97" height="147" rx="10" fill="var(--card-back-rim, #EFEAD8)" stroke="var(--card-border, #C9C3B4)" stroke-width="2.2" />',
    '<rect x="7" y="7" width="86" height="136" rx="7" fill="var(--card-back-bg, #13382C)" stroke="var(--card-back-pattern, #D7B45A)" stroke-opacity="0.72" stroke-width="1.5" />',
    ...diamonds,
    '<polygon points="50,55 66,75 50,95 34,75" fill="var(--card-back-bg, #13382C)" stroke="var(--card-back-pattern, #D7B45A)" stroke-width="2" />',
    '<circle cx="50" cy="75" r="6" fill="var(--card-back-pattern, #D7B45A)" />',
    '</svg>',
  ].join('');

  return cardBackCache;
}
