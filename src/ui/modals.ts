import {
  DEFAULT_RULES_CONFIG,
  FaltaEnvidoMode,
  getDeclinedTrucoPoints,
  getHandStake,
  PlayerObservation,
  RulesConfig,
  SeatId,
  Suit,
} from '../engine/index.js';
import {
  BotSpeed,
  DIFFICULTY_ORDER,
  DIFFICULTY_SPECS,
  DifficultyId,
  getDifficultySpec,
  getPersonalitySpec,
  PERSONALITY_ORDER,
  PERSONALITY_SPECS,
} from '../ai/public-meta.js';
import {
  CompetitiveMode,
  getDivisionForElo,
  getH2HRecord,
  getParticipantBio,
  getParticipantById,
  getParticipantDisplayName,
  getParticipantRank,
  getRivalries,
  LeagueState,
} from '../competition/index.js';
import { PwaUiState } from '../pwa/register-sw.js';
import { renderSuitIconSvg } from './card-svg.js';
import { resolveRivalDisplayName, resolveShortRivalLabel } from './event-formatter.js';
import { escapeHtml } from './html-escape.js';
import { renderScoreboardPanel } from './matchsticks-svg.js';
import { getOpposingViewerTeamId, getRelativeTeams, getViewerTeamId } from './perspective.js';
import { renderIosInstallGuideBody } from './pwa-ui.js';
import {
  ActiveModal,
  EventLogEntry,
  QuickPersonalityMode,
  UiSettings,
} from './types.js';

interface HierarchyRow {
  readonly tier: number;
  readonly label: string;
  readonly suits?: readonly Suit[];
}

const HIERARCHY_ROWS: readonly HierarchyRow[] = [
  { tier: 14, label: '1 de Espada (Ancho de Espada)', suits: ['espada'] },
  { tier: 13, label: '1 de Basto (Ancho de Basto)', suits: ['basto'] },
  { tier: 12, label: '7 de Espada', suits: ['espada'] },
  { tier: 11, label: '7 de Oro', suits: ['oro'] },
  { tier: 10, label: 'Todos los 3' },
  { tier: 9, label: 'Todos los 2' },
  { tier: 8, label: '1 de Copa y 1 de Oro (Anchos falsos)', suits: ['copa', 'oro'] },
  { tier: 7, label: 'Todos los 12 (Reyes)' },
  { tier: 6, label: 'Todos los 11 (Caballos)' },
  { tier: 5, label: 'Todos los 10 (Sotas)' },
  { tier: 4, label: '7 de Copa y 7 de Basto (Sietes falsos)', suits: ['copa', 'basto'] },
  { tier: 3, label: 'Todos los 6' },
  { tier: 2, label: 'Todos los 5' },
  { tier: 1, label: 'Todos los 4' },
];

export interface ModalCallbacks {
  readonly onClose: () => void;
  readonly onChangeDifficulty?: (difficulty: DifficultyId) => void;
  readonly onChangeQuickTarget?: (targetScore: 15 | 30) => void;
  readonly onChangeQuickWithFlor?: (withFlor: boolean) => void;
  readonly onChangeQuickPlayerCount?: (playerCount: 2 | 4 | 6) => void;
  readonly onChangeQuickPersonality?: (mode: QuickPersonalityMode) => void;
  readonly onStartQuickMatch?: () => void;
  readonly onOpenSettingsFromQuick?: () => void;
  readonly onToggleHighContrast: () => void;
  readonly onToggleSound: () => void;
  readonly onToggleBanter: () => void;
  readonly onChangeVolume: (volume: number) => void;
  readonly onChangeSpeed: (speed: BotSpeed) => void;
  readonly onUpdateConfig?: (patch: Partial<RulesConfig>) => void;
  readonly onOpenStats: () => void;
  readonly onPromptInstall: () => void;
  readonly onOpenIosInstall: () => void;
  readonly onPauseToMenu: () => void;
  readonly onRestartMatch: () => void;
  readonly onAbandonMatch: () => void;
  readonly onConfirmMazo: () => void;
  readonly onExportBackup: () => void;
  readonly onImportBackupFile: (file: File) => void;
  readonly onNavigateProfile?: (playerId: string) => void;
  readonly onBackProfile?: () => void;
}

const FALTA_MODES: readonly { readonly value: FaltaEnvidoMode; readonly label: string }[] = [
  { value: 'estandar_malas_partido', label: 'Estándar (Malas = partido)' },
  { value: 'siempre_al_puntero', label: 'Siempre al puntero' },
  { value: 'dos_faltas_litoral', label: 'Dos faltas (Litoral)' },
];

function renderHelpBody(): string {
  const rowsHtml = HIERARCHY_ROWS.map((row) => {
    const icons = row.suits
      ? row.suits.map((s) => renderSuitIconSvg(s, 15)).join('')
      : '<span class="tier-all-suits">4 palos</span>';
    return `
      <tr>
        <td class="tier-num">${row.tier}</td>
        <td class="tier-icons">${icons}</td>
        <td>${row.label}</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="help-sections">
      <section class="help-block">
        <h3>Jerarquía de Truco (14 escalones)</h3>
        <div class="hierarchy-table-wrap">
          <table class="hierarchy-table">
            <thead>
              <tr><th>Fuerza</th><th>Palo</th><th>Naipe</th></tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </section>
      <section class="help-block">
        <h3>Cálculo de Envido y Flor</h3>
        <ul class="help-list">
          <li><strong>Valores:</strong> cartas del <code>1</code> al <code>7</code> valen su número; figuras (<code>10, 11, 12</code>) valen <code>0</code>.</li>
          <li><strong>Envido (2 del mismo palo):</strong> <code>20 + suma de las 2 mayores</code> (máx. 33). Con 3 palos distintos vale la carta más alta (<code>0..7</code>).</li>
          <li><strong>Empate:</strong> siempre gana el jugador que es <strong>Mano</strong>.</li>
          <li><strong>Flor (3 del mismo palo):</strong> <code>20 + suma de las 3 cartas</code> (máx. 38). Se canta antes de jugar en 1.ª baza y anula al Envido.</li>
        </ul>
      </section>
      <section class="help-block">
        <h3>Atajos de teclado (PC)</h3>
        <div class="shortcuts-grid">
          <div><kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> Jugar carta</div>
          <div><kbd>E</kbd> Envido</div>
          <div><kbd>R</kbd> Real Envido</div>
          <div><kbd>F</kbd> Falta Envido · <kbd>A</kbd> Al resto</div>
          <div><kbd>L</kbd> Flor</div>
          <div><kbd>C</kbd> Contraflor</div>
          <div><kbd>T</kbd> Truco / Retruco / Vale 4</div>
          <div><kbd>Q</kbd> Quiero</div>
          <div><kbd>N</kbd> No quiero / Me achico</div>
          <div><kbd>M</kbd> Irse al Mazo</div>
          <div><kbd>S</kbd> Silenciar sonido</div>
          <div><kbd>Enter</kbd> / <kbd>Espacio</kbd> Siguiente mano</div>
          <div><kbd>H</kbd> Ayuda · <kbd>Esc</kbd> Cerrar</div>
        </div>
      </section>
    </div>
  `;
}

export function renderSettingsBody(
  settings: UiSettings,
  config: RulesConfig,
  inMatch: boolean,
  pwaState: PwaUiState,
  activeMatchMode: CompetitiveMode,
  activeRivalSummary?: string,
  isOnlineMatch = false,
): string {
  const diffName = getDifficultySpec(settings.difficulty).name;
  const persName = getPersonalitySpec(settings.personality).name;
  const rivalSummary = activeRivalSummary
    ? escapeHtml(activeRivalSummary)
    : isOnlineMatch
      ? 'Rival online'
      : `IA · ${diffName} (${persName})`;
  const volumePercent = Math.round(settings.soundVolume * 100);

  const faltaOptions = FALTA_MODES.map(
    (m) =>
      `<option value="${m.value}" ${config.faltaEnvidoMode === m.value ? 'selected' : ''}>${m.label}</option>`,
  ).join('');

  const installRow = pwaState.canPromptInstall
    ? `
      <div class="setting-row">
        <div>
          <div class="setting-title">Instalar aplicación</div>
          <div class="setting-desc">Agregala a tu dispositivo para jugar offline.</div>
        </div>
        <button type="button" class="btn btn-secondary" data-testid="settings-install-app-btn">
          Instalar app
        </button>
      </div>
    `
    : pwaState.platform.canShowIosGuide
      ? `
      <div class="setting-row">
        <div>
          <div class="setting-title">Instalar en iPhone / iPad</div>
          <div class="setting-desc">Guía rápida para pantalla de inicio en Safari.</div>
        </div>
        <button type="button" class="btn btn-secondary" data-testid="settings-ios-install-btn">
          Ver guía
        </button>
      </div>
    `
      : '';

  const isCompetitive =
    !isOnlineMatch && inMatch && (activeMatchMode === 'ranked' || activeMatchMode === 'tournament');
  const abandonWarning = isOnlineMatch
    ? '<p class="competitive-abandon-note" data-testid="online-abandon-note">Si salís de la mesa online, la partida se dará por abandonada para todos los jugadores.</p>'
    : activeMatchMode === 'tournament'
      ? '<p class="competitive-abandon-note" data-testid="competitive-abandon-note">En Torneo no se puede reiniciar: abandonar cuenta como derrota, afecta tu Elo y te elimina de la copa.</p>'
      : activeMatchMode === 'ranked'
        ? '<p class="competitive-abandon-note" data-testid="competitive-abandon-note">En Modo Ranking no se puede reiniciar: abandonar cuenta como derrota y descuenta puntos de Elo.</p>'
        : '';

  const matchActions = inMatch
    ? isOnlineMatch
      ? `
        <section class="settings-group">
          <div class="settings-group-title">Partida online en curso</div>
          <div class="setting-row">
            <div>
              <div class="setting-title">Sala activa</div>
              <div class="setting-desc" data-testid="settings-rival-label">${rivalSummary}</div>
            </div>
          </div>
          <div class="settings-actions-wrap">
            ${abandonWarning}
            <div class="settings-actions">
              <button type="button" class="btn btn-danger" data-action="abandon-match" data-testid="abandon-match-btn">Salir de la mesa</button>
            </div>
          </div>
        </section>
      `
      : `
        <section class="settings-group">
          <div class="settings-group-title">Partida en curso</div>
          <div class="setting-row">
            <div>
              <div class="setting-title">Rival activo</div>
              <div class="setting-desc" data-testid="settings-rival-label">${rivalSummary}</div>
            </div>
            <button type="button" class="btn btn-secondary" data-testid="settings-open-stats-btn">
              Ver estadísticas
            </button>
          </div>
          <div class="settings-actions-wrap">
            ${abandonWarning}
            <div class="settings-actions">
              <button type="button" class="btn btn-secondary" data-action="pause-to-menu" data-testid="pause-to-menu-btn">Pausar al menú</button>
              ${
                isCompetitive
                  ? ''
                  : '<button type="button" class="btn btn-secondary" data-action="restart-match" data-testid="restart-match-btn">Reiniciar partida</button>'
              }
              <button type="button" class="btn btn-danger" data-action="abandon-match" data-testid="abandon-match-btn">${isCompetitive ? 'Abandonar (derrota)' : 'Abandonar partida'}</button>
            </div>
          </div>
        </section>
      `
    : '';

  const aiAudioControlsHtml = isOnlineMatch
    ? ''
    : `
      <div class="setting-row">
        <div>
          <div class="setting-title">Velocidad de la IA</div>
          <div class="setting-desc">Ritmo de respuesta del rival en la mesa.</div>
        </div>
        <div class="segmented" role="group" aria-label="Velocidad de la IA">
          <button
            type="button"
            class="seg-btn ${settings.speed === 'normal' ? 'is-selected' : ''}"
            data-speed="normal"
            data-testid="speed-normal"
            aria-pressed="${settings.speed === 'normal' ? 'true' : 'false'}"
          >Normal</button>
          <button
            type="button"
            class="seg-btn ${settings.speed === 'fast' ? 'is-selected' : ''}"
            data-speed="fast"
            data-testid="speed-fast"
            aria-pressed="${settings.speed === 'fast' ? 'true' : 'false'}"
          >Rápida</button>
        </div>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-title">Frases del rival</div>
          <div class="setting-desc">Diálogos criollos y personalidad de la IA en la mesa.</div>
        </div>
        <button
          type="button"
          class="btn toggle-btn ${settings.rivalBanterEnabled ? 'is-on' : ''}"
          role="switch"
          aria-checked="${settings.rivalBanterEnabled ? 'true' : 'false'}"
          data-testid="toggle-banter"
        >${settings.rivalBanterEnabled ? 'Activadas' : 'Silenciadas'}</button>
      </div>
    `;

  return `
    <div class="settings-sections">
      ${matchActions}
      <section class="settings-group">
        <div class="settings-group-title">Audio y ritmo</div>
        <div class="setting-row">
          <div>
            <div class="setting-title">Sonido</div>
            <div class="setting-desc">Efectos sutiles de cartas, cantos y fósforos.</div>
          </div>
          <button
            type="button"
            class="btn toggle-btn ${settings.soundEnabled ? 'is-on' : ''}"
            role="switch"
            aria-checked="${settings.soundEnabled ? 'true' : 'false'}"
            data-testid="toggle-sound"
          >${settings.soundEnabled ? 'Activado' : 'Silenciado'}</button>
        </div>
        <div class="setting-row volume-row">
          <div>
            <div class="setting-title">Volumen</div>
            <div class="setting-desc" data-testid="volume-value-label">${volumePercent}%</div>
          </div>
          <input
            type="range"
            min="0"
            max="100"
            step="5"
            value="${volumePercent}"
            class="volume-slider"
            data-testid="volume-slider"
            aria-label="Volumen de sonido"
            ${settings.soundEnabled ? '' : 'disabled'}
          />
        </div>
        ${aiAudioControlsHtml}
        <div class="setting-row">
          <div>
            <div class="setting-title">Modo Alto Contraste</div>
            <div class="setting-desc">Refuerza bordes, textos y palos de las cartas.</div>
          </div>
          <button
            type="button"
            class="btn toggle-btn ${settings.highContrast ? 'is-on' : ''}"
            role="switch"
            aria-checked="${settings.highContrast ? 'true' : 'false'}"
            data-testid="toggle-high-contrast"
          >${settings.highContrast ? 'Activado' : 'Desactivado'}</button>
        </div>
      </section>

      <section class="settings-group">
        <div class="settings-group-title">Reglas avanzadas de la mesa</div>
        ${
          inMatch
            ? '<div class="setting-desc">Estas reglas se configuran antes de iniciar la partida.</div>'
            : ''
        }
        <div class="setup-field">
          <label for="settings-falta-select">Falta Envido</label>
          <select
            id="settings-falta-select"
            class="setup-select"
            data-testid="falta-mode-select"
            ${inMatch || config.targetScore === 15 ? 'disabled' : ''}
          >
            ${faltaOptions}
          </select>
          ${
            config.targetScore === 15
              ? '<span class="field-hint">A 15 puntos la Falta siempre vale lo que le falta al puntero.</span>'
              : ''
          }
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">Mazo en 1.ª vale 2</div>
            <div class="setting-desc">Si nadie cantó Envido en primera baza.</div>
          </div>
          <div class="segmented" role="group" aria-label="Mazo en primera vale 2">
            <button
              type="button"
              class="seg-btn ${config.mazoPrimeraValeDos ? 'is-selected' : ''}"
              data-testid="mazo2-on"
              aria-pressed="${config.mazoPrimeraValeDos ? 'true' : 'false'}"
              ${inMatch ? 'disabled' : ''}
            >Sí (2 pts)</button>
            <button
              type="button"
              class="seg-btn ${!config.mazoPrimeraValeDos ? 'is-selected' : ''}"
              data-testid="mazo2-off"
              aria-pressed="${!config.mazoPrimeraValeDos ? 'true' : 'false'}"
              ${inMatch ? 'disabled' : ''}
            >No (1 pt)</button>
          </div>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">Cantar sobre un 4 en 3.ª</div>
            <div class="setting-desc">Clásico bloquea cantar con o frente a un 4.</div>
          </div>
          <div class="segmented" role="group" aria-label="Permitir cantar sobre un 4 en tercera">
            <button
              type="button"
              class="seg-btn ${!config.allowTrucoOnFourInThird ? 'is-selected' : ''}"
              data-testid="four3-off"
              aria-pressed="${!config.allowTrucoOnFourInThird ? 'true' : 'false'}"
              ${inMatch ? 'disabled' : ''}
            >No (clásico)</button>
            <button
              type="button"
              class="seg-btn ${config.allowTrucoOnFourInThird ? 'is-selected' : ''}"
              data-testid="four3-on"
              aria-pressed="${config.allowTrucoOnFourInThird ? 'true' : 'false'}"
              ${inMatch ? 'disabled' : ''}
            >Sí (libre)</button>
          </div>
        </div>
      </section>
      ${
        installRow || !inMatch
          ? `<section class="settings-group">
              ${installRow}
              ${
                !inMatch
                  ? `<div class="setting-row">
                      <div>
                        <div class="setting-title">Estadísticas y respaldo</div>
                        <div class="setting-desc">Historial local, rachas y copias JSON.</div>
                      </div>
                      <button type="button" class="btn btn-secondary" data-testid="settings-open-stats-btn">
                        Ver estadísticas
                      </button>
                    </div>`
                  : ''
              }
            </section>`
          : ''
      }
    </div>
  `;
}

function extractScoreBadge(
  text: string,
  rivalName?: string,
  shortRival?: string,
): { label: string; teamClass: 'is-us' | 'is-them' } | null {
  const normRival = rivalName?.trim() ?? '';
  const rivalTag = shortRival?.trim() || normRival || 'Rival';
  const isCustomRival =
    normRival.length > 0 && !/^(vos|nosotros|ellos|ia|rival|el rival)$/i.test(normRival);

  const paraMatch = text.match(/\+(\d+)\s+para\s+/i);
  if (paraMatch) {
    const pts = paraMatch[1]!;
    const afterPara = text.slice((paraMatch.index ?? 0) + paraMatch[0].length).trimStart();
    if (/^nosotros(?![a-záéíóúñ])/i.test(afterPara)) {
      return { label: `+${pts} Nos`, teamClass: 'is-us' };
    }
    if (/^ellos(?![a-záéíóúñ])/i.test(afterPara)) {
      return { label: `+${pts} Ellos`, teamClass: 'is-them' };
    }
    if (isCustomRival && afterPara.toLowerCase().startsWith(normRival.toLowerCase())) {
      const nextChar = afterPara.slice(normRival.length, normRival.length + 1);
      if (!nextChar || !/[a-záéíóúñ0-9]/i.test(nextChar)) {
        return { label: `+${pts} ${rivalTag}`, teamClass: 'is-them' };
      }
    }
    if (/^vos(?![a-záéíóúñ])/i.test(afterPara)) {
      return { label: `+${pts} Vos`, teamClass: 'is-us' };
    }
    if (/^ia(?![a-záéíóúñ])/i.test(afterPara)) {
      return { label: `+${pts} IA`, teamClass: 'is-them' };
    }
    if (/^(?:el\s+)?rival(?![a-záéíóúñ])/i.test(afterPara)) {
      return { label: `+${pts} ${rivalTag}`, teamClass: 'is-them' };
    }
  }

  const ganoMatch = text.match(/gan[óo]\s+(.+?)\s*\(\+(\d+)\)/i);
  if (ganoMatch) {
    const rawActor = ganoMatch[1]!.trim();
    const pts = ganoMatch[2]!;
    const lowerActor = rawActor.toLowerCase();
    if (lowerActor === 'vos') {
      return { label: `+${pts} Vos`, teamClass: 'is-us' };
    }
    if (lowerActor === 'nosotros') {
      return { label: `+${pts} Nos`, teamClass: 'is-us' };
    }
    if (lowerActor === 'ellos') {
      return { label: `+${pts} Ellos`, teamClass: 'is-them' };
    }
    if (lowerActor === 'ia') {
      return { label: `+${pts} IA`, teamClass: 'is-them' };
    }
    if (lowerActor === 'rival' || lowerActor === 'el rival') {
      return { label: `+${pts} ${rivalTag}`, teamClass: 'is-them' };
    }
    if (isCustomRival && lowerActor === normRival.toLowerCase()) {
      return { label: `+${pts} ${rivalTag}`, teamClass: 'is-them' };
    }
  }

  return null;
}

function renderScoreboardBody(
  obs: PlayerObservation,
  logs: readonly EventLogEntry[],
  viewerSeatId: SeatId = obs.viewerSeatId,
  isOnlineMatch = false,
  seatNames?: Readonly<Record<number, string>>,
): string {
  const recentLogs = logs.length > 0 ? logs.slice(-16).reverse() : [];
  const isOnlineOrNamed = isOnlineMatch || Boolean(seatNames);
  const fullRivalName = isOnlineOrNamed
    ? resolveRivalDisplayName(viewerSeatId, seatNames, 'Rival')
    : 'IA';
  const shortRivalName = isOnlineOrNamed
    ? resolveShortRivalLabel(fullRivalName, 10)
    : 'IA';
  const teamNames: readonly [string, string] =
    obs.config.playerCount > 2 ? ['Nosotros', 'Ellos'] : ['Vos', shortRivalName];
  const orientedTeams = getRelativeTeams(obs.teams, viewerSeatId);
  const logHtml =
    recentLogs.length > 0
      ? recentLogs
          .map((e) => {
            const badge = extractScoreBadge(e.text, fullRivalName, shortRivalName);
            const badgeHtml = badge
              ? `<span class="log-pts-badge ${badge.teamClass}">${escapeHtml(badge.label)}</span>`
              : '';
            return `<li class="log-item scoreboard-log-item tone-${e.tone}"><span class="log-item-text">${escapeHtml(e.text)}</span>${badgeHtml}</li>`;
          })
          .join('')
      : '<li class="log-item tone-neutral">Sin eventos todavía en esta mano.</li>';

  return `
    <div class="scoreboard-modal-body">
      <div class="scoreboard-wells-wrap">
        ${renderScoreboardPanel(orientedTeams, obs.config.targetScore, undefined, teamNames)}
      </div>
      <div class="hand-log-block scoreboard-history-block">
        <div class="scoreboard-history-head">
          <h3>Historial reciente</h3>
          <span class="scoreboard-hand-chip">Mano ${obs.handNumber}</span>
        </div>
        <ul class="hand-log-list scoreboard-log-list">${logHtml}</ul>
      </div>
    </div>
  `;
}

function hasUndeclaredOwnFlor(
  obs: PlayerObservation,
  viewerSeatId: SeatId = obs.viewerSeatId,
): boolean {
  if (!obs.config.withFlor || obs.trickIndex !== 0) {
    return false;
  }
  const mySeat = obs.seats[viewerSeatId];
  if (!mySeat || mySeat.hasDeclaredFlor) {
    return false;
  }
  const allCards = [...obs.myHand, ...mySeat.cardsPlayed];
  return (
    allCards.length === 3 &&
    allCards[0]!.suit === allCards[1]!.suit &&
    allCards[1]!.suit === allCards[2]!.suit
  );
}

export function getMazoAwardPoints(obs: PlayerObservation): number {
  if (obs.phase === 'AWAITING_TRUCO_RESPONSE') {
    return getDeclinedTrucoPoints(obs.truco.pendingLevel ?? 1);
  }
  const extraFirstTrick =
    obs.trickIndex === 0 &&
    obs.config.mazoPrimeraValeDos &&
    obs.envido.status === 'OPEN' &&
    obs.flor.status !== 'RESOLVED'
      ? 1
      : 0;
  return getHandStake(obs.truco.level) + extraFirstTrick;
}

function hasActiveHumanTeammate(
  obs: PlayerObservation,
  viewerSeatId: SeatId = obs.viewerSeatId,
): boolean {
  const myTeam = getViewerTeamId(viewerSeatId);
  return (
    obs.config.playerCount > 2 &&
    obs.phase === 'PLAYING' &&
    obs.seats.some((s) => s.seatId !== viewerSeatId && s.teamId === myTeam && !s.hasFolded)
  );
}

/**
 * Returns true iff folding to Mazo requires an explicit confirmation modal:
 * 1) 1st trick worth 2 pts (Envido still open) when folding ends the hand,
 * 2) player holds own undeclared Flor in trick 0, or
 * 3) folding awards enough points for the rival to reach targetScore and win the match.
 */
export function isCriticalMazo(
  obs: PlayerObservation,
  viewerSeatId: SeatId = obs.viewerSeatId,
): boolean {
  if (hasUndeclaredOwnFlor(obs, viewerSeatId)) {
    return true;
  }
  if (hasActiveHumanTeammate(obs, viewerSeatId)) {
    return false;
  }
  const twoPtsFirstTrick =
    obs.phase === 'PLAYING' &&
    obs.trickIndex === 0 &&
    obs.config.mazoPrimeraValeDos &&
    obs.envido.status === 'OPEN' &&
    obs.flor.status !== 'RESOLVED';
  if (twoPtsFirstTrick) {
    return true;
  }
  const oppTeam = getOpposingViewerTeamId(viewerSeatId);
  const mazoPts = getMazoAwardPoints(obs);
  const priorPicaOpp =
    obs.handMode === 'PICA_PICA' && obs.picaPica
      ? obs.picaPica.summaries.reduce(
          (acc, s) => acc + (s.completed ? (oppTeam === 0 ? s.pointsTeam0 : s.pointsTeam1) : 0),
          0,
        )
      : 0;
  return obs.teams[oppTeam].score + priorPicaOpp + mazoPts >= obs.config.targetScore;
}

function renderMazoConfirmBody(
  obs: PlayerObservation,
  viewerSeatId: SeatId = obs.viewerSeatId,
): string {
  const oppTeam = getOpposingViewerTeamId(viewerSeatId);
  const mazoPts = getMazoAwardPoints(obs);
  const priorPicaOpp =
    obs.handMode === 'PICA_PICA' && obs.picaPica
      ? obs.picaPica.summaries.reduce(
          (acc, s) => acc + (s.completed ? (oppTeam === 0 ? s.pointsTeam0 : s.pointsTeam1) : 0),
          0,
        )
      : 0;
  const teammateActive = hasActiveHumanTeammate(obs, viewerSeatId);
  const definesMatch =
    !teammateActive && obs.teams[oppTeam].score + priorPicaOpp + mazoPts >= obs.config.targetScore;
  const info = hasUndeclaredOwnFlor(obs, viewerSeatId)
    ? 'Tenés Flor propia sin declarar en esta mano. Si te vas al mazo perderás esos puntos.'
    : teammateActive
      ? 'Te plegás de esta mano y continúa tu equipo en mesa.'
      : definesMatch
        ? `Si te vas al mazo ahora (+${mazoPts} pt${mazoPts === 1 ? '' : 's'}), el rival alcanza ${obs.config.targetScore} puntos y gana el partido.`
        : obs.trickIndex === 0 && obs.config.mazoPrimeraValeDos && obs.envido.status === 'OPEN'
          ? 'En 1.ª baza sin Envido cerrado el mazo entrega 2 puntos.'
          : 'Entregás la mano actual al rival.';

  return `
    <div class="mazo-confirm-body">
      <p>${info}</p>
      <div class="mazo-confirm-actions">
        <button type="button" class="btn btn-secondary" data-testid="cancel-mazo-btn">Cancelar</button>
        <button type="button" class="btn btn-danger" data-testid="confirm-mazo-btn">Sí, irme al mazo</button>
      </div>
    </div>
  `;
}

function renderQuickMatchModalBody(
  settings: UiSettings,
  config: RulesConfig,
  quickTargetScore: 15 | 30,
  quickPlayerCount: 2 | 4 | 6 = 2,
  quickWithFlor: boolean = config.withFlor,
): string {
  const activeDiffSpec = DIFFICULTY_SPECS[settings.difficulty];
  const persLabel =
    settings.quickPersonality === 'aleatoria'
      ? 'Aleatoria'
      : getPersonalitySpec(settings.quickPersonality).name;
  const modeLabel =
    quickPlayerCount === 6 ? '3 vs 3' : quickPlayerCount === 4 ? '2 vs 2' : '1 vs 1';

  const difficultyButtonsHtml = DIFFICULTY_ORDER.map((id) => {
    const spec = DIFFICULTY_SPECS[id];
    const selected = settings.difficulty === id;
    return `
      <button
        type="button"
        class="quick-touch-chip quick-diff-btn ${selected ? 'is-selected' : ''}"
        data-testid="difficulty-${id}"
        data-difficulty-id="${id}"
        aria-pressed="${selected ? 'true' : 'false'}"
      >${escapeHtml(spec.name)}</button>
    `;
  }).join('');

  const personalityModes: readonly { readonly id: QuickPersonalityMode; readonly label: string }[] = [
    { id: 'aleatoria', label: 'Aleatoria' },
    ...PERSONALITY_ORDER.map((id) => ({
      id,
      label: PERSONALITY_SPECS[id].name,
    })),
  ];

  const personalityChipsHtml = personalityModes
    .map((item) => {
      const selected = settings.quickPersonality === item.id;
      return `
        <button
          type="button"
          class="quick-touch-chip quick-pers-chip ${selected ? 'is-selected' : ''}"
          data-testid="quick-personality-${item.id}"
          data-quick-personality="${item.id}"
          aria-pressed="${selected ? 'true' : 'false'}"
        >${escapeHtml(item.label)}</button>
      `;
    })
    .join('');

  return `
    <div class="quick-modal-body" data-testid="quick-match-modal-body">
      <fieldset class="setup-field quick-section">
        <legend>Modo de juego</legend>
        <div class="segmented quick-mode-row" role="group" aria-label="Modo de juego de Partida Rápida">
          <button
            type="button"
            class="seg-btn ${quickPlayerCount === 2 ? 'is-selected' : ''}"
            data-testid="mode-1v1"
            aria-pressed="${quickPlayerCount === 2 ? 'true' : 'false'}"
          >1 vs 1</button>
          <button
            type="button"
            class="seg-btn ${quickPlayerCount === 4 ? 'is-selected' : ''}"
            data-testid="mode-2v2"
            aria-pressed="${quickPlayerCount === 4 ? 'true' : 'false'}"
          >2 vs 2</button>
          <button
            type="button"
            class="seg-btn ${quickPlayerCount === 6 ? 'is-selected' : ''}"
            data-testid="mode-3v3"
            aria-pressed="${quickPlayerCount === 6 ? 'true' : 'false'}"
          >3 vs 3</button>
        </div>
      </fieldset>

      <div class="quick-dual-fields">
        <fieldset class="setup-field quick-section">
          <legend>Puntaje</legend>
          <div class="segmented" role="group" aria-label="Puntaje de Partida Rápida">
            <button
              type="button"
              class="seg-btn ${quickTargetScore === 15 ? 'is-selected' : ''}"
              data-testid="target-15"
              aria-label="15 puntos"
              aria-pressed="${quickTargetScore === 15 ? 'true' : 'false'}"
            >15</button>
            <button
              type="button"
              class="seg-btn ${quickTargetScore === 30 ? 'is-selected' : ''}"
              data-testid="target-30"
              aria-label="30 puntos"
              aria-pressed="${quickTargetScore === 30 ? 'true' : 'false'}"
            >30</button>
          </div>
        </fieldset>

        <fieldset class="setup-field quick-section">
          <legend>Flor</legend>
          <div class="segmented" role="group" aria-label="Modo de Flor en Partida Rápida">
            <button
              type="button"
              class="seg-btn ${!quickWithFlor ? 'is-selected' : ''}"
              data-testid="quick-flor-off"
              aria-label="Sin Flor"
              aria-pressed="${!quickWithFlor ? 'true' : 'false'}"
            >Sin</button>
            <button
              type="button"
              class="seg-btn ${quickWithFlor ? 'is-selected' : ''}"
              data-testid="quick-flor-on"
              aria-label="Con Flor"
              aria-pressed="${quickWithFlor ? 'true' : 'false'}"
            >Con</button>
          </div>
        </fieldset>
      </div>

      <fieldset class="setup-field quick-section">
        <legend>Nivel de la IA</legend>
        <div
          class="quick-diff-grid"
          role="group"
          aria-label="Nivel de la IA"
          data-testid="difficulty-grid"
        >
          ${difficultyButtonsHtml}
        </div>
        <p class="quick-modal-diff-desc" data-testid="difficulty-desc">${escapeHtml(activeDiffSpec.description)}</p>
      </fieldset>

      <fieldset class="setup-field quick-section">
        <legend>Personalidad del rival</legend>
        <div
          class="quick-personality-chips"
          role="group"
          aria-label="Personalidad del rival"
          data-testid="quick-personality-grid"
        >
          ${personalityChipsHtml}
        </div>
      </fieldset>

      <div class="quick-modal-inherited">
        <span class="quick-inherited-text" data-testid="quick-inherited-rules">
          ${modeLabel} · ${quickTargetScore} pts · ${quickWithFlor ? 'Con Flor' : 'Sin Flor'} · ${escapeHtml(activeDiffSpec.name)} · Personalidad: ${escapeHtml(persLabel)}
        </span>
        <button
          type="button"
          class="quick-settings-link"
          data-testid="quick-open-settings-btn"
        >Ajustes →</button>
      </div>

      <button type="button" class="btn btn-cta quick-main-cta" data-testid="start-match-btn">
        Jugar ahora
      </button>
    </div>
  `;
}

function renderDecoDividerSvg(): string {
  return `
    <div class="deco-inline-divider" aria-hidden="true">
      <svg viewBox="0 0 220 14" fill="none">
        <line x1="8" y1="7" x2="94" y2="7" stroke="rgba(240, 195, 81, 0.45)" stroke-width="1"></line>
        <line x1="126" y1="7" x2="212" y2="7" stroke="rgba(240, 195, 81, 0.45)" stroke-width="1"></line>
        <polygon points="110,1.5 115.5,7 110,12.5 104.5,7" stroke="#f6dc8d" stroke-width="1.1" fill="#d6a43e" fill-opacity="0.35"></polygon>
        <polygon points="99,7 101.5,5 104,7 101.5,9" fill="#d6a43e" fill-opacity="0.72"></polygon>
        <polygon points="116,7 118.5,5 121,7 118.5,9" fill="#d6a43e" fill-opacity="0.72"></polygon>
      </svg>
    </div>
  `;
}

function renderPlayerProfileBody(league: LeagueState, playerId: string): string {
  const participant = getParticipantById(league, playerId);
  if (!participant) {
    return '<p class="profile-empty-note">No se encontró el perfil solicitado.</p>';
  }

  const displayName = getParticipantDisplayName(participant);
  const rank = getParticipantRank(league, participant.playerId);
  const totalParticipants = league.participants.length;
  const division = getDivisionForElo(participant.elo);
  const bio = participant.isHuman ? null : getParticipantBio(participant.playerId);
  const rivalries = getRivalries(participant.playerId, league.h2h, league.participants);

  const botMetaHtml =
    !participant.isHuman && participant.botConfig
      ? `<div class="profile-style-line" data-testid="profile-bot-style">${escapeHtml(DIFFICULTY_SPECS[participant.botConfig.difficulty].shortLabel)} · ${escapeHtml(PERSONALITY_SPECS[participant.botConfig.personality].name)}</div>`
      : '';

  const bioHtml =
    !participant.isHuman && bio
      ? `
        ${renderDecoDividerSvg()}
        <section class="profile-bio-section" data-testid="profile-bio-section" aria-label="Historia del jugador">
          <h3 class="profile-section-kicker">Historia en el paño</h3>
          <p class="profile-bio-paragraph">${escapeHtml(bio[0])}</p>
          <p class="profile-bio-paragraph">${escapeHtml(bio[1])}</p>
        </section>
      `
      : '';

  const h2hWithHumanHtml = !participant.isHuman
    ? (() => {
        const rec = getH2HRecord(league.h2h, league.playerId, participant.playerId);
        const total = rec.wins + rec.losses;
        const summary =
          total > 0
            ? `<strong>${rec.wins}G – ${rec.losses}P</strong>`
            : '<strong>Sin enfrentamientos todavía</strong>';
        return `
          <div class="profile-human-h2h" data-testid="profile-human-h2h">
            <span class="profile-human-h2h-label">Tu historial contra este rival:</span>
            <span class="profile-human-h2h-val">${summary}</span>
          </div>
        `;
      })()
    : '';

  const padreCardHtml = rivalries.padre
    ? `
      <button
        type="button"
        class="rivalry-card is-padre is-clickable"
        data-testid="profile-rivalry-padre"
        data-profile-target="${escapeHtml(rivalries.padre.opponentId)}"
        aria-label="Ver perfil de ${escapeHtml(rivalries.padre.opponentName)} (${rivalries.padre.wins}–${rivalries.padre.losses})"
      >
        <span class="rivalry-kicker">Lo tiene de padre</span>
        <strong class="rivalry-name">${escapeHtml(rivalries.padre.opponentName)}</strong>
        <span class="rivalry-meta">${rivalries.padre.wins}–${rivalries.padre.losses} · Ver perfil ›</span>
      </button>
    `
    : `
      <div class="rivalry-card is-padre is-empty" data-testid="profile-rivalry-padre">
        <span class="rivalry-kicker">Lo tiene de padre</span>
        <span class="rivalry-empty-copy">Sin paternidad definida</span>
      </div>
    `;

  const hijoCardHtml = rivalries.hijo
    ? `
      <button
        type="button"
        class="rivalry-card is-hijo is-clickable"
        data-testid="profile-rivalry-hijo"
        data-profile-target="${escapeHtml(rivalries.hijo.opponentId)}"
        aria-label="Ver perfil de ${escapeHtml(rivalries.hijo.opponentName)} (${rivalries.hijo.wins}–${rivalries.hijo.losses})"
      >
        <span class="rivalry-kicker">Lo tiene de hijo</span>
        <strong class="rivalry-name">${escapeHtml(rivalries.hijo.opponentName)}</strong>
        <span class="rivalry-meta">${rivalries.hijo.wins}–${rivalries.hijo.losses} · Ver perfil ›</span>
      </button>
    `
    : `
      <div class="rivalry-card is-hijo is-empty" data-testid="profile-rivalry-hijo">
        <span class="rivalry-kicker">Lo tiene de hijo</span>
        <span class="rivalry-empty-copy">Sin paternidad definida</span>
      </div>
    `;

  return `
    <div class="profile-modal-body">
      <header class="profile-header-card">
        <div class="profile-header-top">
          <div class="profile-identity">
            <h3 class="profile-player-name" data-testid="profile-player-name">${escapeHtml(displayName)}</h3>
            ${botMetaHtml}
          </div>
          <span class="div-pill div-${division.id} is-lg">${division.badgeSymbol} ${division.name}</span>
        </div>
        <div class="profile-rank-elo-row">
          <span class="profile-rank-badge" data-testid="profile-player-rank">#${rank} / ${totalParticipants}</span>
          <span class="profile-elo-pill" data-testid="profile-player-elo">${participant.elo} Elo</span>
        </div>
      </header>

      ${bioHtml}

      ${renderDecoDividerSvg()}

      <section class="profile-stats-section" aria-label="Palmarés y estadísticas">
        <h3 class="profile-section-kicker">Palmarés</h3>
        <div class="profile-palmares-grid" data-testid="profile-palmares">
          <div class="profile-stat-tile">
            <span class="stat-label">Récord G–P</span>
            <strong class="stat-value">${participant.wins}–${participant.losses}</strong>
          </div>
          <div class="profile-stat-tile">
            <span class="stat-label">Elo máx.</span>
            <strong class="stat-value">${participant.peakElo}</strong>
          </div>
          <div class="profile-stat-tile">
            <span class="stat-label">Copas</span>
            <strong class="stat-value">${participant.tournamentsWon}</strong>
          </div>
          <div class="profile-stat-tile">
            <span class="stat-label">Racha actual</span>
            <strong class="stat-value">${participant.currentStreak}</strong>
          </div>
        </div>
      </section>

      ${h2hWithHumanHtml}

      <section class="profile-rivalries-section" aria-label="Paternidades">
        <h3 class="profile-section-kicker">Paternidades</h3>
        <div class="profile-rivalries-grid" data-testid="profile-rivalries">
          ${padreCardHtml}
          ${hijoCardHtml}
        </div>
      </section>
    </div>
  `;
}

export function bindSettingsBodyListeners(
  container: HTMLElement,
  callbacks: Pick<
    ModalCallbacks,
    | 'onToggleHighContrast'
    | 'onToggleSound'
    | 'onToggleBanter'
    | 'onChangeVolume'
    | 'onChangeSpeed'
    | 'onUpdateConfig'
    | 'onOpenStats'
    | 'onPromptInstall'
    | 'onOpenIosInstall'
    | 'onPauseToMenu'
    | 'onRestartMatch'
    | 'onAbandonMatch'
  >,
): void {
  container.querySelector('[data-testid="toggle-high-contrast"]')?.addEventListener('click', () => {
    callbacks.onToggleHighContrast();
  });

  container.querySelector('[data-testid="toggle-sound"]')?.addEventListener('click', () => {
    callbacks.onToggleSound();
  });

  container.querySelector('[data-testid="toggle-banter"]')?.addEventListener('click', () => {
    callbacks.onToggleBanter();
  });

  container
    .querySelector<HTMLInputElement>('[data-testid="volume-slider"]')
    ?.addEventListener('input', (event) => {
      const val = Number.parseInt((event.currentTarget as HTMLInputElement).value, 10);
      if (Number.isFinite(val)) {
        const label = container.querySelector('[data-testid="volume-value-label"]');
        if (label) {
          label.textContent = `${val}%`;
        }
        callbacks.onChangeVolume(Math.max(0, Math.min(1, val / 100)));
      }
    });

  container.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const speed = btn.dataset.speed === 'fast' ? 'fast' : 'normal';
      callbacks.onChangeSpeed(speed);
    });
  });

  container
    .querySelector<HTMLSelectElement>('[data-testid="falta-mode-select"]')
    ?.addEventListener('change', (event) => {
      const val = (event.currentTarget as HTMLSelectElement).value as FaltaEnvidoMode;
      callbacks.onUpdateConfig?.({ faltaEnvidoMode: val });
    });
  container.querySelector('[data-testid="mazo2-on"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig?.({ mazoPrimeraValeDos: true });
  });
  container.querySelector('[data-testid="mazo2-off"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig?.({ mazoPrimeraValeDos: false });
  });
  container.querySelector('[data-testid="four3-off"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig?.({ allowTrucoOnFourInThird: false });
  });
  container.querySelector('[data-testid="four3-on"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig?.({ allowTrucoOnFourInThird: true });
  });

  container.querySelector('[data-testid="settings-open-stats-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenStats();
  });

  container
    .querySelector('[data-testid="settings-install-app-btn"]')
    ?.addEventListener('click', () => {
      callbacks.onPromptInstall();
    });

  container
    .querySelector('[data-testid="settings-ios-install-btn"]')
    ?.addEventListener('click', () => {
      callbacks.onOpenIosInstall();
    });

  container.querySelector('[data-action="pause-to-menu"]')?.addEventListener('click', () => {
    callbacks.onPauseToMenu();
  });

  container.querySelector('[data-action="restart-match"]')?.addEventListener('click', () => {
    callbacks.onRestartMatch();
  });

  container.querySelector('[data-action="abandon-match"]')?.addEventListener('click', () => {
    callbacks.onAbandonMatch();
  });
}

export function renderModal(
  container: HTMLElement,
  modal: ActiveModal,
  settings: UiSettings,
  obs: PlayerObservation | null,
  logs: readonly EventLogEntry[],
  pwaState: PwaUiState,
  callbacks: ModalCallbacks,
  activeMatchMode: CompetitiveMode = 'quick',
  activeRivalSummary?: string,
  config: RulesConfig = DEFAULT_RULES_CONFIG,
  quickTargetScore: 15 | 30 = config.targetScore,
  league?: LeagueState,
  profileStack: readonly string[] = [],
  quickPlayerCount: 2 | 4 | 6 = 2,
  quickWithFlor: boolean = config.withFlor,
  statsBodyHtml?: string,
  viewerSeatId: SeatId = obs?.viewerSeatId ?? 0,
  isOnlineMatch = false,
  seatNames?: Readonly<Record<number, string>>,
): void {
  if (modal === 'none') {
    container.innerHTML = '';
    return;
  }

  let title = '';
  let body = '';
  let sizeClass = 'modal-md';
  let extraDialogClass = '';
  let extraBackdropClass = '';

  switch (modal) {
    case 'quick_match':
      title = 'Partida Rápida';
      body = renderQuickMatchModalBody(
        settings,
        config,
        quickTargetScore,
        quickPlayerCount,
        quickWithFlor,
      );
      sizeClass = 'modal-md';
      extraDialogClass = 'is-quick-match-modal is-deco-modal art-deco-double';
      break;
    case 'player_profile': {
      title = 'Perfil de jugador';
      const targetId = profileStack[profileStack.length - 1];
      body = league && targetId ? renderPlayerProfileBody(league, targetId) : '';
      sizeClass = 'modal-md';
      extraDialogClass = 'is-deco-modal';
      break;
    }
    case 'help':
      title = 'Ayuda rápida — Truco Argentino';
      body = renderHelpBody();
      sizeClass = 'modal-lg';
      break;
    case 'settings':
      title = 'Configuración';
      body = renderSettingsBody(
        settings,
        config,
        obs !== null,
        pwaState,
        activeMatchMode,
        activeRivalSummary,
        isOnlineMatch,
      );
      sizeClass = 'modal-lg';
      break;
    case 'scoreboard':
      title = `Tanteador (${obs?.config.targetScore ?? 30} pts)`;
      body = obs ? renderScoreboardBody(obs, logs, viewerSeatId, isOnlineMatch, seatNames) : '';
      extraBackdropClass = 'is-sheet-backdrop';
      extraDialogClass = 'is-scoreboard-sheet is-deco-modal art-deco-double';
      break;
    case 'mazo_confirm':
      title = '¿Irte al mazo?';
      body = obs ? renderMazoConfirmBody(obs, viewerSeatId) : '';
      sizeClass = 'modal-sm';
      break;
    case 'stats':
      title = 'Estadísticas y respaldo';
      body = statsBodyHtml ?? '<p class="lazy-loading-note" role="status">Cargando estadísticas…</p>';
      sizeClass = 'modal-lg';
      break;
    case 'ios_install':
      title = 'Instalar en iPhone / iPad';
      body = renderIosInstallGuideBody();
      sizeClass = 'modal-sm';
      break;
  }

  const backHeaderBtn =
    modal === 'player_profile' && profileStack.length > 1
      ? '<button type="button" class="btn btn-secondary modal-back-btn" data-testid="profile-back-btn">← Anterior</button>'
      : '';
  const sheetHandleHtml =
    modal === 'scoreboard'
      ? '<div class="sheet-handle-bar" aria-hidden="true"><span class="sheet-handle"></span></div>'
      : '';

  container.innerHTML = `
    <div class="modal-backdrop ${extraBackdropClass}" data-testid="modal-backdrop">
      <div
        class="modal-dialog ${sizeClass} ${extraDialogClass}"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        data-testid="modal-${modal}"
      >
        ${sheetHandleHtml}
        <div class="modal-header ${backHeaderBtn ? 'has-back-btn' : ''}">
          ${backHeaderBtn}
          <h2 id="modal-title">${title}</h2>
          <button type="button" class="icon-btn modal-close-btn" aria-label="Cerrar ventana" data-testid="modal-close-btn">✕</button>
        </div>
        <div class="modal-content">
          ${body}
        </div>
      </div>
    </div>
  `;

  const backdrop = container.querySelector<HTMLElement>('[data-testid="modal-backdrop"]');
  const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
  const closeBtn = container.querySelector<HTMLButtonElement>('[data-testid="modal-close-btn"]');

  backdrop?.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      callbacks.onClose();
    }
  });
  closeBtn?.addEventListener('click', () => callbacks.onClose());

  if (modal === 'quick_match') {
    container.querySelector('[data-testid="mode-1v1"]')?.addEventListener('click', () => {
      callbacks.onChangeQuickPlayerCount?.(2);
    });
    container.querySelector('[data-testid="mode-2v2"]')?.addEventListener('click', () => {
      callbacks.onChangeQuickPlayerCount?.(4);
    });
    container.querySelector('[data-testid="mode-3v3"]')?.addEventListener('click', () => {
      callbacks.onChangeQuickPlayerCount?.(6);
    });
    container.querySelectorAll<HTMLButtonElement>('[data-difficulty-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.difficultyId as DifficultyId | undefined;
        if (val) {
          callbacks.onChangeDifficulty?.(val);
        }
      });
    });
    container.querySelectorAll<HTMLButtonElement>('[data-quick-personality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.quickPersonality as QuickPersonalityMode | undefined;
        if (val) {
          callbacks.onChangeQuickPersonality?.(val);
        }
      });
    });
    container.querySelector('[data-testid="target-15"]')?.addEventListener('click', () => {
      callbacks.onChangeQuickTarget?.(15);
    });
    container.querySelector('[data-testid="target-30"]')?.addEventListener('click', () => {
      callbacks.onChangeQuickTarget?.(30);
    });
    container.querySelector('[data-testid="quick-flor-off"]')?.addEventListener('click', () => {
      callbacks.onChangeQuickWithFlor?.(false);
    });
    container.querySelector('[data-testid="quick-flor-on"]')?.addEventListener('click', () => {
      callbacks.onChangeQuickWithFlor?.(true);
    });
    container.querySelector('[data-testid="quick-open-settings-btn"]')?.addEventListener('click', () => {
      callbacks.onOpenSettingsFromQuick?.();
    });
    container.querySelector('[data-testid="start-match-btn"]')?.addEventListener('click', () => {
      callbacks.onStartQuickMatch?.();
    });
  }

  if (modal === 'player_profile') {
    container.querySelector('[data-testid="profile-back-btn"]')?.addEventListener('click', () => {
      callbacks.onBackProfile?.();
    });
    container.querySelectorAll<HTMLElement>('[data-profile-target]').forEach((el) => {
      el.addEventListener('click', () => {
        const targetId = el.dataset.profileTarget;
        if (targetId) {
          callbacks.onNavigateProfile?.(targetId);
        }
      });
    });
  }

  bindSettingsBodyListeners(container, callbacks);

  container.querySelector('[data-testid="cancel-mazo-btn"]')?.addEventListener('click', () => {
    callbacks.onClose();
  });

  container.querySelector('[data-testid="confirm-mazo-btn"]')?.addEventListener('click', () => {
    callbacks.onConfirmMazo();
  });

  container.querySelector('[data-testid="export-backup-btn"]')?.addEventListener('click', () => {
    callbacks.onExportBackup();
  });

  const importInput = container.querySelector<HTMLInputElement>('[data-testid="import-backup-input"]');
  container.querySelector('[data-testid="import-backup-btn"]')?.addEventListener('click', () => {
    importInput?.click();
  });

  importInput?.addEventListener('change', () => {
    const file = importInput.files?.[0];
    if (file) {
      callbacks.onImportBackupFile(file);
    }
    importInput.value = '';
  });

  if (dialog) {
    dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab') {
        return;
      }
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    const initialFocus =
      dialog.querySelector<HTMLElement>('[data-testid="cancel-mazo-btn"]') ?? closeBtn;
    initialFocus?.focus();
  }
}
