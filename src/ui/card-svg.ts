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
          <stop offset="0%" stop-color="var(--deco-ebony-top, #221a16)" />
          <stop offset="52%" stop-color="var(--surface-ebony, #18110d)" />
          <stop offset="100%" stop-color="var(--ebony-ground, #100906)" />
        </linearGradient>
        <linearGradient id="truco-deco-bronze" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="var(--deco-gold-light, #f6dc8d)" />
          <stop offset="50%" stop-color="var(--antique-brass, #c8a45d)" />
          <stop offset="100%" stop-color="#8b6528" />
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
  const isOro = suit === 'oro';
  const figureFill = isOro ? '#5c3605' : 'currentColor';
  const figureStroke = isOro ? '#2e1a03' : '#2c1e12';
  const figureStrokeOpacity = isOro ? '0.92' : '0.45';
  const foilOutline = isOro ? ' stroke="#4a2b04" stroke-width="0.65" stroke-linejoin="round"' : '';

  let figure = '';
  if (rank === 10) {
    // 10 (Sota): Geometric Art Deco heraldic escutcheon & three-plume fan crest
    figure = [
      // Three-plume geometric fan above shield
      `<polygon points="50,38 52.8,47 50,49.5 47.2,47" fill="url(#truco-gold-foil)"${foilOutline} />`,
      `<polygon points="40.5,41.5 46.8,47.5 44.8,50 38.8,46.2" fill="${figureFill}" fill-opacity="0.82"${isOro ? ` stroke="${figureStroke}" stroke-opacity="0.85" stroke-width="0.65"` : ''} />`,
      `<polygon points="59.5,41.5 61.2,46.2 55.2,50 53.2,47.5" fill="${figureFill}" fill-opacity="0.82"${isOro ? ` stroke="${figureStroke}" stroke-opacity="0.85" stroke-width="0.65"` : ''} />`,
      // Faceted hexagonal heraldic shield
      `<polygon points="50,48 63,55 60.5,70.5 50,77.5 39.5,70.5 37,55" fill="${figureFill}" fill-opacity="${isOro ? '0.96' : '0.9'}" stroke="${figureStroke}" stroke-opacity="${figureStrokeOpacity}" stroke-width="${isOro ? '1.15' : '0.7'}" />`,
      '<polygon points="50,51.5 59.5,56.8 57.6,68.8 50,74 42.4,68.8 40.5,56.8" fill="none" stroke="url(#truco-gold-foil)" stroke-width="1.15" />',
      // Internal Art Deco chevron & diamond boss
      '<path d="M41.5 61.5 L50 67.5 L58.5 61.5" fill="none" stroke="url(#truco-gold-foil)" stroke-width="1.5" stroke-linejoin="round" />',
      '<line x1="50" y1="51.5" x2="50" y2="74" stroke="url(#truco-gold-foil)" stroke-opacity="0.65" stroke-width="0.9" />',
      `<polygon points="50,56.5 53.6,60.5 50,64.5 46.4,60.5" fill="url(#truco-gold-foil)"${foilOutline} />`,
    ].join('');
  } else if (rank === 11) {
    // 11 (Caballo): Clean geometric Art Deco faceted heraldic steed emblem
    figure = [
      // Subtle Deco fan arc behind crest
      `<path d="M35 76 C35 55 42 43 50 40 C58 43 65 55 65 76" fill="none" stroke="${isOro ? '#6b4006' : 'url(#truco-gold-foil)'}" stroke-opacity="0.38" stroke-width="0.9" />`,
      // Angular faceted knight-steed silhouette
      `<polygon points="37,76 39.5,59 45,49 43.5,41.5 49,45.5 53.5,40.5 55.5,47.5 63.5,53.5 65,59.5 60,62.5 54.8,59.5 53.5,64.5 59,70.5 61,76" fill="${figureFill}" fill-opacity="${isOro ? '0.96' : '0.92'}" stroke="${figureStroke}" stroke-opacity="${figureStrokeOpacity}" stroke-width="${isOro ? '1.15' : '0.75'}" stroke-linejoin="round" />`,
      // Geometric stepped mane & bridle inlays in gold foil
      '<path d="M40.5 72.5 L43 59.5 L47.5 50.5" fill="none" stroke="url(#truco-gold-foil)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />',
      '<path d="M44.5 72.5 L46.5 61.5 L50 54.5" fill="none" stroke="url(#truco-gold-foil)" stroke-opacity="0.7" stroke-width="1.1" stroke-linecap="round" />',
      '<path d="M53.5 51 L62.5 57.5" fill="none" stroke="url(#truco-gold-foil)" stroke-width="1.4" stroke-linecap="round" />',
      `<polygon points="54.2,49.5 56.8,51.2 54.2,52.9 51.6,51.2" fill="url(#truco-gold-foil)"${foilOutline} />`,
      // Architectural pedestal collar
      `<rect x="34.5" y="74.5" width="31" height="3.2" rx="1" fill="url(#truco-gold-foil)"${foilOutline} />`,
    ].join('');
  } else {
    // 12 (Rey): Geometric Art Deco 5-spire imperial crown & sunburst emblem
    figure = [
      // Sunburst crown rays
      `<g stroke="${isOro ? '#6b4006' : 'url(#truco-gold-foil)'}" stroke-opacity="0.6" stroke-width="0.95" stroke-linecap="round">`,
      '<line x1="50" y1="37.5" x2="50" y2="41.5" />',
      '<line x1="40.5" y1="39.5" x2="43" y2="43.5" />',
      '<line x1="59.5" y1="39.5" x2="57" y2="43.5" />',
      '<line x1="33.5" y1="45" x2="36.5" y2="48" />',
      '<line x1="66.5" y1="45" x2="63.5" y2="48" />',
      '</g>',
      // 5-spire Art Deco crown body
      `<polygon points="34,66.5 32,49.5 40.5,56 45,45.5 50,53 55,45.5 59.5,56 68,49.5 66,66.5" fill="url(#truco-gold-foil)" stroke="${isOro ? '#4a2b04' : '#7a4c06'}" stroke-width="${isOro ? '1.1' : '0.75'}" stroke-linejoin="round" />`,
      // Central sovereign spire accent in dark bronze / suit color
      `<polygon points="50,41 53.2,48.5 50,53.5 46.8,48.5" fill="${figureFill}" stroke="${isOro ? '#2e1a03' : '#fff7d6'}" stroke-opacity="${isOro ? '0.9' : '0.55'}" stroke-width="${isOro ? '0.85' : '0.55'}" />`,
      // Crown jewel band in dark bronze / suit color with 3 gold lozenges
      `<rect x="33.5" y="66.5" width="33" height="5.2" rx="1.2" fill="${figureFill}" fill-opacity="${isOro ? '0.96' : '0.94'}"${isOro ? ' stroke="#2e1a03" stroke-width="0.8"' : ''} />`,
      '<polygon points="50,67.4 52.4,69.1 50,70.8 47.6,69.1" fill="url(#truco-gold-foil)" />',
      '<polygon points="40,67.7 41.8,69.1 40,70.5 38.2,69.1" fill="url(#truco-gold-foil)" />',
      '<polygon points="60,67.7 61.8,69.1 60,70.5 58.2,69.1" fill="url(#truco-gold-foil)" />',
      // Royal geometric chevron base
      `<path d="M36.5 74.5 L50 78.2 L63.5 74.5" fill="none" stroke="${isOro ? '#6b4006' : 'url(#truco-gold-foil)'}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />`,
    ].join('');
  }

  return [
    // Chamfered Art Deco court cartouche
    `<path d="M29.5 31 H70.5 L75 35.5 V114.5 L70.5 119 H29.5 L25 114.5 V35.5 Z" fill="currentColor" fill-opacity="0.055" stroke="${isOro ? '#6b4006' : 'currentColor'}" stroke-opacity="${isOro ? '0.68' : '0.4'}" stroke-width="1.2" />`,
    '<path d="M31.5 33.5 H68.5 L72.5 37.5 V112.5 L68.5 116.5 H31.5 L27.5 112.5 V37.5 Z" fill="none" stroke="url(#truco-gold-foil)" stroke-opacity="0.58" stroke-width="0.85" />',
    // Geometric horizon bar separating heraldic emblem from suit glyph
    '<line x1="32" y1="81.5" x2="45" y2="81.5" stroke="url(#truco-gold-foil)" stroke-opacity="0.7" stroke-width="0.9" />',
    `<polygon points="50,79.5 52.2,81.5 50,83.5 47.8,81.5" fill="url(#truco-gold-foil)"${foilOutline} />`,
    '<line x1="55" y1="81.5" x2="68" y2="81.5" stroke="url(#truco-gold-foil)" stroke-opacity="0.7" stroke-width="0.9" />',
    figure,
    renderPip(suit, 50, 100, 0.8, false),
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
 * Renders the geometric Art Deco Criollo SVG card back in ebony (#18110d) & antique bronze (#c8a45d).
 */
export function renderCardBackSvg(): string {
  if (cardBackCache) {
    return cardBackCache;
  }

  const bronze = 'var(--antique-brass, #c8a45d)';
  const ebony = 'var(--surface-ebony, #18110d)';

  // Symmetrical Art Deco sunburst rays & geometric chevron ribs
  const decoRays = [
    '<g stroke="' + bronze + '" stroke-opacity="0.28" stroke-width="0.9" stroke-linecap="round">',
    // Vertical & horizontal axial spine
    '<line x1="50" y1="14" x2="50" y2="136" />',
    '<line x1="14" y1="75" x2="86" y2="75" />',
    // Diagonal Deco fan rays radiating from center
    '<line x1="50" y1="75" x2="15" y2="23" />',
    '<line x1="50" y1="75" x2="85" y2="23" />',
    '<line x1="50" y1="75" x2="15" y2="127" />',
    '<line x1="50" y1="75" x2="85" y2="127" />',
    '<line x1="50" y1="75" x2="29" y2="14" />',
    '<line x1="50" y1="75" x2="71" y2="14" />',
    '<line x1="50" y1="75" x2="29" y2="136" />',
    '<line x1="50" y1="75" x2="71" y2="136" />',
    '<line x1="50" y1="75" x2="14" y2="49" />',
    '<line x1="50" y1="75" x2="86" y2="49" />',
    '<line x1="50" y1="75" x2="14" y2="101" />',
    '<line x1="50" y1="75" x2="86" y2="101" />',
    '</g>',
  ].join('');

  // Stepped Art Deco corner brackets + upper/lower architectural chevrons
  const cornerBrackets = [
    '<g fill="none" stroke="' + bronze + '" stroke-opacity="0.72" stroke-width="1.15" stroke-linejoin="miter">',
    '<path d="M12 24 V12 H24 M15.5 24 V15.5 H24" />',
    '<path d="M88 24 V12 H76 M84.5 24 V15.5 H76" />',
    '<path d="M12 126 V138 H24 M15.5 126 V134.5 H24" />',
    '<path d="M88 126 V138 H76 M84.5 126 V134.5 H76" />',
    // Top & bottom Deco stepped gables
    '<path d="M32 23 L50 13.5 L68 23 M37 27 L50 19.5 L63 27" stroke-opacity="0.6" />',
    '<path d="M32 127 L50 136.5 L68 127 M37 123 L50 130.5 L63 123" stroke-opacity="0.6" />',
    '</g>',
  ].join('');

  cardBackCache = [
    '<svg viewBox="0 0 100 150" class="card-back-svg" aria-hidden="true">',
    // Outer ebony card body with crisp antique-bronze trim
    `<rect x="1.5" y="1.5" width="97" height="147" rx="9.5" fill="${ebony}" stroke="${bronze}" stroke-opacity="0.86" stroke-width="2" />`,
    // Recessed ebony gradient field framed by double Art Deco bronze hairline
    `<rect x="6" y="6" width="88" height="138" rx="6.5" fill="url(#truco-back-felt)" stroke="${bronze}" stroke-opacity="0.78" stroke-width="1.35" />`,
    `<rect x="9.5" y="9.5" width="81" height="131" rx="4" fill="none" stroke="${bronze}" stroke-opacity="0.34" stroke-width="0.85" />`,
    decoRays,
    // Stepped outer octagonal Art Deco ring
    `<polygon points="50,33 76,56 76,94 50,117 24,94 24,56" fill="none" stroke="${bronze}" stroke-opacity="0.52" stroke-width="1.1" />`,
    cornerBrackets,
    // Central Art Deco diamond medallion on solid ebony
    `<polygon points="50,48 69,75 50,102 31,75" fill="${ebony}" stroke="${bronze}" stroke-width="1.9" />`,
    `<polygon points="50,54.5 64,75 50,95.5 36,75" fill="none" stroke="${bronze}" stroke-opacity="0.72" stroke-width="1" />`,
    // 8-point Criollo Art Deco compass star at center
    '<polygon points="50,63 52.8,71.8 61.5,75 52.8,78.2 50,87 47.2,78.2 38.5,75 47.2,71.8" fill="url(#truco-deco-bronze)" />',
    `<polygon points="50,70.5 53.5,75 50,79.5 46.5,75" fill="${ebony}" stroke="${bronze}" stroke-width="0.8" />`,
    '<circle cx="50" cy="75" r="1.8" fill="url(#truco-deco-bronze)" />',
    '</svg>',
  ].join('');

  return cardBackCache;
}
