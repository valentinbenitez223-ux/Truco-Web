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
 * Returns whether a card is one of the 4 Truco Bravas.
 */
export function isBravoCard(cardId: CardId): boolean {
  return BRAVO_CARDS.has(cardId);
}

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

/**
 * Renders shared SVG <defs> once at .app-shell root (never display:none)
 * so all cards, backs, and matchsticks reuse gradients reliably across mobile/desktop.
 */
export function renderSharedSvgDefs(): string {
  return `
    <svg
      id="truco-svg-defs"
      width="0"
      height="0"
      aria-hidden="true"
      style="position:absolute;width:0;height:0;overflow:hidden;pointer-events:none"
    >
      <defs>
        <linearGradient id="truco-card-paper" x1="0" y1="0" x2="0.15" y2="1">
          <stop offset="0%" stop-color="var(--card-paper-top, #fdf8ec)" />
          <stop offset="100%" stop-color="var(--card-paper-bottom, #efe2c6)" />
        </linearGradient>
        <linearGradient id="truco-gold-foil" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="var(--suit-oro-bright, #f6ce52)" />
          <stop offset="52%" stop-color="#d89a16" />
          <stop offset="100%" stop-color="#9e6705" />
        </linearGradient>
        <linearGradient id="truco-steel-left" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="var(--suit-espada-light, #5a9ee0)" />
          <stop offset="100%" stop-color="var(--suit-espada, #1a548f)" />
        </linearGradient>
        <linearGradient id="truco-steel-right" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="var(--suit-espada, #1a548f)" />
          <stop offset="100%" stop-color="#0f3459" />
        </linearGradient>
        <linearGradient id="truco-basto-wood" x1="0" y1="0" x2="1" y2="0.2">
          <stop offset="0%" stop-color="#9b6535" />
          <stop offset="55%" stop-color="var(--suit-basto-accent, #7a4c23)" />
          <stop offset="100%" stop-color="#523012" />
        </linearGradient>
        <linearGradient id="truco-copa-crimson" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="var(--suit-copa-bright, #df4d60)" />
          <stop offset="60%" stop-color="var(--suit-copa, #b01e31)" />
          <stop offset="100%" stop-color="#76101e" />
        </linearGradient>
        <linearGradient id="truco-back-felt" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#17523e" />
          <stop offset="100%" stop-color="var(--card-back-bg, #0d3024)" />
        </linearGradient>
        <linearGradient id="truco-match-wood" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="var(--matchstick-wood, #ebd094)" />
          <stop offset="100%" stop-color="var(--matchstick-wood-dark, #bd9550)" />
        </linearGradient>
      </defs>
    </svg>
  `;
}

function getSuitGlyphInner(suit: Suit): string {
  switch (suit) {
    case 'espada':
      return [
        // Two-facet beveled steel blade
        '<polygon points="16,1.5 19.8,7.5 19,20.5 16,20.5" fill="url(#truco-steel-right)" />',
        '<polygon points="16,1.5 12.2,7.5 13,20.5 16,20.5" fill="url(#truco-steel-left)" />',
        '<line x1="16" y1="3" x2="16" y2="20" stroke="#ffffff" stroke-opacity="0.58" stroke-width="1" stroke-linecap="round" />',
        // Gold ornate crossguard, grip & pommel
        '<path d="M8.5 21 C11.5 19.6 20.5 19.6 23.5 21 L22.2 23.4 C19.5 22.4 12.5 22.4 9.8 23.4 Z" fill="url(#truco-gold-foil)" stroke="#7a4c06" stroke-width="0.6" />',
        '<rect x="14.2" y="23" width="3.6" height="4.4" rx="0.8" fill="#6b3e19" />',
        '<circle cx="16" cy="29.2" r="2.2" fill="url(#truco-gold-foil)" stroke="#7a4c06" stroke-width="0.6" />',
      ].join('');
    case 'basto':
      return [
        // Sculpted organic wooden club with bark shading, knots & green sprouting leaves
        '<path d="M13.5 3.6 C13.5 2 18.5 2 18.5 3.6 L21.4 21.5 C21.8 26.2 19.4 29.8 16 29.8 C12.6 29.8 10.2 26.2 10.6 21.5 Z" fill="url(#truco-basto-wood)" stroke="#47280d" stroke-width="0.7" />',
        '<path d="M14 5.5 C13.4 12 13.2 18.5 13.8 26.5" fill="none" stroke="#d9aa73" stroke-opacity="0.45" stroke-width="1.1" stroke-linecap="round" />',
        '<ellipse cx="16" cy="9" rx="3.4" ry="1.2" fill="#47280d" fill-opacity="0.65" />',
        '<ellipse cx="16.2" cy="18.2" rx="4.5" ry="1.4" fill="#47280d" fill-opacity="0.58" />',
        '<path d="M11.8 13.5 C8.5 12 7.2 9.4 9 7.8 C10.8 8.4 12 10.8 12.2 13 Z" fill="var(--suit-basto-leaf, #4d8c37)" stroke="#294f1c" stroke-width="0.5" />',
        '<path d="M20.2 15.5 C23.5 14 24.8 11.4 23 9.8 C21.2 10.4 20 12.8 19.8 15 Z" fill="var(--suit-basto-leaf, #4d8c37)" stroke="#294f1c" stroke-width="0.5" />',
        '<circle cx="14.5" cy="23.5" r="1.4" fill="#d9aa73" fill-opacity="0.55" />',
      ].join('');
    case 'oro':
      return [
        // Embossed solar gold coin
        '<circle cx="16" cy="16" r="12.6" fill="url(#truco-gold-foil)" stroke="#8c5904" stroke-width="0.9" />',
        '<circle cx="16" cy="16" r="10" fill="none" stroke="#fff4c4" stroke-opacity="0.65" stroke-width="1" />',
        '<circle cx="16" cy="16" r="7.2" fill="#f7d35e" fill-opacity="0.35" stroke="#8c5904" stroke-opacity="0.45" stroke-width="0.7" />',
        '<polygon points="16,6.8 18,12.6 24.2,12.6 19.2,16.4 21,22.5 16,18.9 11,22.5 12.8,16.4 7.8,12.6 14,12.6" fill="#fff7d6" fill-opacity="0.82" stroke="#9e6705" stroke-width="0.5" />',
        '<circle cx="16" cy="16" r="2.7" fill="url(#truco-gold-foil)" />',
      ].join('');
    case 'copa':
      return [
        // Sculpted crimson & gold chalice
        '<path d="M7.8 4.8 H24.2 L22.6 13.8 C21.8 17.8 19.2 19.8 16 19.8 C12.8 19.8 10.2 17.8 9.4 13.8 Z" fill="url(#truco-copa-crimson)" stroke="#6d0e1a" stroke-width="0.8" />',
        '<ellipse cx="16" cy="5.2" rx="8.2" ry="1.7" fill="url(#truco-gold-foil)" stroke="#7a4c06" stroke-width="0.6" />',
        '<path d="M10.8 9.2 C11 13.2 12.2 15.8 13.8 17.2" fill="none" stroke="#ffffff" stroke-opacity="0.46" stroke-width="1.3" stroke-linecap="round" />',
        '<ellipse cx="16" cy="21" rx="2.6" ry="1.4" fill="url(#truco-gold-foil)" />',
        '<rect x="14.3" y="21.5" width="3.4" height="4.8" fill="url(#truco-gold-foil)" />',
        '<path d="M9.5 28 C11.4 25.4 20.6 25.4 22.5 28 L23 29.8 H9 Z" fill="url(#truco-gold-foil)" stroke="#7a4c06" stroke-width="0.6" />',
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

const PIP_LAYOUTS: Readonly<Record<2 | 3 | 4 | 5 | 6 | 7, readonly PipCoord[]>> = {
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
    [50, 60],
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

/**
 * Renders the authentic Spanish "La Pinta" frame with traditional suit-specific rail breaks:
 * Oro = 0 breaks, Copa = 1 break, Espada = 2 breaks, Basto = 3 breaks.
 */
function renderPintaFrame(suit: Suit, isBravo: boolean): string {
  const stroke = isBravo
    ? 'var(--card-bravo-stroke, #c79018)'
    : 'var(--card-inner-frame, rgba(58, 42, 20, 0.28))';
  const strokeWidth = isBravo ? '1.55' : '1.15';

  // Side rails & rounded corners kept cleanly outside corner index glyphs
  const rails: string[] = [
    '<path d="M7 13 Q7 7 13 7" fill="none" />',
    '<path d="M87 7 Q93 7 93 13" fill="none" />',
    '<path d="M93 137 Q93 143 87 143" fill="none" />',
    '<path d="M13 143 Q7 143 7 137" fill="none" />',
    '<line x1="7" y1="13" x2="7" y2="137" />',
    '<line x1="93" y1="13" x2="93" y2="137" />',
  ];

  let segments: readonly [number, number][];
  switch (suit) {
    case 'oro':
      // 0 breaks
      segments = [[13, 87]];
      break;
    case 'copa':
      // 1 centered break
      segments = [
        [13, 44],
        [56, 87],
      ];
      break;
    case 'espada':
      // 2 symmetric breaks
      segments = [
        [13, 33],
        [41, 59],
        [67, 87],
      ];
      break;
    case 'basto':
      // 3 rhythmic breaks
      segments = [
        [13, 27],
        [34, 46],
        [54, 66],
        [73, 87],
      ];
      break;
  }

  for (const [x1, x2] of segments) {
    rails.push(`<line x1="${x1}" y1="7" x2="${x2}" y2="7" />`);
    rails.push(`<line x1="${x1}" y1="143" x2="${x2}" y2="143" />`);
  }

  const cornerDiamonds = isBravo
    ? '<polygon points="50,3.8 52.8,7 50,10.2 47.2,7" fill="var(--card-bravo-stroke, #c79018)" />' +
      '<polygon points="50,139.8 52.8,143 50,146.2 47.2,143" fill="var(--card-bravo-stroke, #c79018)" />'
    : '';

  return `<g stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round">${rails.join('')}</g>${cornerDiamonds}`;
}

function renderCourtEmblem(rank: 10 | 11 | 12, suit: Suit): string {
  let figure = '';
  if (rank === 10) {
    // 10 (Sota): Renaissance page bust with feathered beret, tunic & crisp facial details
    figure = [
      '<path d="M34 84 C35 71 42 66 50 66 C58 66 65 71 66 84 Z" fill="currentColor" fill-opacity="0.9" />',
      '<path d="M43 67 L50 76 L57 67" fill="none" stroke="url(#truco-gold-foil)" stroke-width="1.9" stroke-linejoin="round" />',
      '<circle cx="50" cy="57.8" r="6.8" fill="#efd2b5" stroke="#5a3b22" stroke-width="0.9" />',
      '<circle cx="47.8" cy="57.2" r="0.8" fill="#3a2414" />',
      '<circle cx="52.2" cy="57.2" r="0.8" fill="#3a2414" />',
      '<path d="M48.5 60.5 Q50 61.5 51.5 60.5" fill="none" stroke="#8a5638" stroke-width="0.8" stroke-linecap="round" />',
      '<path d="M41.2 53.8 C41.5 47 58.5 46 59 53.2 C53 51.5 46 51.5 41.2 53.8 Z" fill="currentColor" />',
      '<path d="M56.5 49.5 C61.2 43.8 65.5 44.5 66.5 47.6 C62.5 48.6 59 50 56.5 51 Z" fill="url(#truco-gold-foil)" />',
    ].join('');
  } else if (rank === 11) {
    // 11 (Caballo): Noble heraldic horse head/neck profile with mane & bridle
    figure = [
      '<path d="M36 84 C36 73 41 64 46 57 L43 49 L49 52 L53 45 L56 52 C62 55 66 60 65 65 C64 68 59 68 56 66 L54 70 C57 74 59 79 59 84 Z" fill="currentColor" fill-opacity="0.9" stroke="#2c1e12" stroke-width="0.9" stroke-linejoin="round" />',
      '<path d="M40 77 C41 69 44 62 47 57" fill="none" stroke="url(#truco-gold-foil)" stroke-width="2" stroke-linecap="round" />',
      '<path d="M54 57 L62 63" fill="none" stroke="url(#truco-gold-foil)" stroke-width="1.6" stroke-linecap="round" />',
      '<circle cx="55.5" cy="56" r="1.3" fill="#fff7d6" />',
    ].join('');
  } else {
    // 12 (Rey): Imperial sovereign bust with 5-point jeweled crown, royal beard & mantle
    figure = [
      '<path d="M33 84 C34 71 41 66 50 66 C59 66 66 71 67 84 Z" fill="currentColor" fill-opacity="0.92" />',
      '<path d="M38 84 L41 69 L50 76 L59 69 L62 84" fill="none" stroke="url(#truco-gold-foil)" stroke-width="1.7" stroke-linejoin="round" />',
      '<circle cx="50" cy="57.8" r="6.6" fill="#efd2b5" stroke="#5a3b22" stroke-width="0.9" />',
      '<circle cx="47.8" cy="56.8" r="0.8" fill="#3a2414" />',
      '<circle cx="52.2" cy="56.8" r="0.8" fill="#3a2414" />',
      '<path d="M44 59.8 C45 65 55 65 56 59.8 C53.5 62 46.5 62 44 59.8 Z" fill="#523722" />',
      '<polygon points="39.5,52.2 38,42.5 44,47.5 50,39.5 56,47.5 62,42.5 60.5,52.2" fill="url(#truco-gold-foil)" stroke="#7a4c06" stroke-width="0.8" stroke-linejoin="round" />',
      '<circle cx="50" cy="48.5" r="1.5" fill="#b01e31" />',
    ].join('');
  }

  return [
    '<rect x="25" y="31" width="50" height="88" rx="7" fill="currentColor" fill-opacity="0.06" stroke="currentColor" stroke-opacity="0.38" stroke-width="1.2" />',
    '<rect x="27.5" y="33.5" width="45" height="83" rx="5.5" fill="none" stroke="url(#truco-gold-foil)" stroke-opacity="0.45" stroke-width="0.8" />',
    figure,
    renderPip(suit, 50, 102, 0.78, false),
  ].join('');
}

function renderCornerIndex(rank: Rank, suit: Suit, bottomRight: boolean): string {
  const isTwoDigit = rank >= 10;
  const rankFontSize = isTwoDigit ? 13.5 : 16;
  const rankX = isTwoDigit ? 15.5 : 15;
  const content = [
    `<text x="${rankX}" y="22" text-anchor="middle" font-family="var(--font-ui)" font-weight="900" font-size="${rankFontSize}" letter-spacing="-0.6" fill="currentColor">${rank}</text>`,
    `<g transform="translate(15 32.5) scale(0.41) translate(-16 -16)">${getSuitGlyphInner(suit)}</g>`,
  ].join('');

  if (!bottomRight) {
    return content;
  }
  return `<g transform="rotate(180 50 75)">${content}</g>`;
}

function renderHeroAce(suit: Suit, isBravo: boolean): string {
  if (suit === 'espada') {
    return [
      '<circle cx="50" cy="75" r="30" fill="var(--card-bravo-glow, rgba(240,195,81,0.16))" stroke="var(--card-bravo-stroke, #c79018)" stroke-width="1.2" stroke-dasharray="3 2" />',
      '<path d="M36 96 C30 86 30 66 38 54 M64 96 C70 86 70 66 62 54" fill="none" stroke="url(#truco-gold-foil)" stroke-width="1.6" stroke-linecap="round" />',
      '<g transform="translate(50 75) scale(2.15) translate(-16 -16)">',
      getSuitGlyphInner('espada'),
      '</g>',
    ].join('');
  }
  if (suit === 'basto') {
    return [
      '<circle cx="50" cy="75" r="29" fill="var(--card-bravo-glow, rgba(240,195,81,0.16))" stroke="var(--card-bravo-stroke, #c79018)" stroke-width="1.2" stroke-dasharray="3 2" />',
      '<g transform="translate(50 75) scale(2.05) translate(-16 -16)">',
      getSuitGlyphInner('basto'),
      '</g>',
    ].join('');
  }
  const halo = isBravo
    ? '<circle cx="50" cy="75" r="27" fill="var(--card-bravo-glow, rgba(240,195,81,0.16))" stroke="var(--card-bravo-stroke, #c79018)" stroke-width="1.3" />'
    : '<circle cx="50" cy="75" r="25" fill="currentColor" fill-opacity="0.06" />';
  return `${halo}${renderPip(suit, 50, 75, 1.7, false)}`;
}

function renderCardCenter(card: Card, isBravo: boolean): string {
  if (card.rank === 10 || card.rank === 11 || card.rank === 12) {
    return renderCourtEmblem(card.rank, card.suit);
  }
  if (card.rank === 1) {
    return renderHeroAce(card.suit, isBravo);
  }

  const coords = PIP_LAYOUTS[card.rank];
  const scale = card.rank <= 4 ? 0.78 : 0.65;
  const bravoBackdrop = isBravo
    ? '<circle cx="50" cy="75" r="32" fill="var(--card-bravo-glow, rgba(240,195,81,0.14))" />'
    : '';
  return (
    bravoBackdrop +
    coords.map(([x, y, flipped]) => renderPip(card.suit, x, y, scale, Boolean(flipped))).join('')
  );
}

/**
 * Generates luxury Spanish deck SVG markup for any of the 40 cards,
 * including authentic suit-specific La Pinta breaks and rich court/suit art.
 */
export function renderCardSvg(card: Card): string {
  const cached = cardSvgCache.get(card.id);
  if (cached) {
    return cached;
  }

  const isBravo = BRAVO_CARDS.has(card.id);
  const color = SUIT_COLORS[card.suit];

  const svg = [
    `<svg viewBox="0 0 100 150" class="card-svg${isBravo ? ' is-bravo' : ''}" aria-hidden="true" style="color:${color}">`,
    '<rect x="1.5" y="1.5" width="97" height="147" rx="9.5" fill="url(#truco-card-paper)" stroke="var(--card-border, #bfa982)" stroke-width="2.2" />',
    renderPintaFrame(card.suit, isBravo),
    renderCornerIndex(card.rank, card.suit, false),
    renderCornerIndex(card.rank, card.suit, true),
    renderCardCenter(card, isBravo),
    '</svg>',
  ].join('');

  cardSvgCache.set(card.id, svg);
  return svg;
}

/**
 * Renders the crafted geometric Criollo tapestry SVG card back.
 */
export function renderCardBackSvg(): string {
  if (cardBackCache) {
    return cardBackCache;
  }

  const lattice: string[] = [];
  for (let row = 0; row < 5; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      const cx = 24 + col * 26;
      const cy = 27 + row * 24;
      lattice.push(
        `<polygon points="${cx},${cy - 8.5} ${cx + 8.5},${cy} ${cx},${cy + 8.5} ${cx - 8.5},${cy}" fill="none" stroke="var(--card-back-pattern, #d9b55c)" stroke-opacity="0.48" stroke-width="1.2" />`,
      );
      lattice.push(
        `<circle cx="${cx}" cy="${cy}" r="1.4" fill="var(--card-back-pattern, #d9b55c)" fill-opacity="0.55" />`,
      );
    }
  }

  cardBackCache = [
    '<svg viewBox="0 0 100 150" class="card-back-svg" aria-hidden="true">',
    '<rect x="1.5" y="1.5" width="97" height="147" rx="9.5" fill="var(--card-back-rim, #efe6d0)" stroke="var(--card-border, #bfa982)" stroke-width="2.2" />',
    '<rect x="6.5" y="6.5" width="87" height="137" rx="6.5" fill="url(#truco-back-felt)" stroke="var(--card-back-pattern, #d9b55c)" stroke-opacity="0.82" stroke-width="1.5" />',
    '<rect x="10.5" y="10.5" width="79" height="129" rx="4.5" fill="none" stroke="var(--card-back-pattern, #d9b55c)" stroke-opacity="0.45" stroke-width="0.9" stroke-dasharray="4 2" />',
    ...lattice,
    // Central Criollo rosette medallion
    '<polygon points="50,53 67,75 50,97 33,75" fill="var(--card-back-bg, #103a2c)" stroke="var(--card-back-pattern, #d9b55c)" stroke-width="2" />',
    '<polygon points="50,60 61,75 50,90 39,75" fill="none" stroke="var(--card-back-pattern, #d9b55c)" stroke-opacity="0.7" stroke-width="1" />',
    '<circle cx="50" cy="75" r="5.5" fill="url(#truco-gold-foil)" />',
    '</svg>',
  ].join('');

  return cardBackCache;
}
