import { PwaUiState } from '../pwa/register-sw.js';

export interface PwaOverlayCallbacks {
  readonly onApplyUpdate: () => void;
  readonly onDismissUpdate: () => void;
  readonly onDismissOfflineReady: () => void;
}

export function renderOfflineBadge(isOffline: boolean): string {
  if (!isOffline) {
    return '';
  }
  return '<span class="offline-badge" data-testid="pwa-offline-badge" role="status">Sin conexión</span>';
}

export function renderIosInstallGuideBody(): string {
  const shareIcon = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="ios-share-icon">
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"></path>
      <polyline points="16 6 12 2 8 6"></polyline>
      <line x1="12" y1="2" x2="12" y2="15"></line>
    </svg>
  `;

  return `
    <div class="ios-install-body">
      <p class="ios-install-lead">
        Instalando Truco Web en tu pantalla de inicio jugás sin barra del navegador, 100% sin conexión y protegés tus estadísticas locales.
      </p>
      <ol class="ios-install-steps">
        <li>
          <span class="ios-step-num">1</span>
          <span>Tocá el botón <strong>Compartir</strong> ${shareIcon} en la barra de Safari.</span>
        </li>
        <li>
          <span class="ios-step-num">2</span>
          <span>Elegí <strong>Agregar a pantalla de inicio</strong> y confirmá <strong>Agregar</strong>.</span>
        </li>
      </ol>
    </div>
  `;
}

export function renderPwaOverlays(
  container: HTMLElement,
  state: PwaUiState,
  isMidHand: boolean,
  callbacks: PwaOverlayCallbacks,
): void {
  const parts: string[] = [];

  if (state.updateAvailable) {
    const message = isMidHand
      ? 'Nueva versión lista — Podés actualizar al terminar la mano.'
      : 'Nueva versión lista — Actualizá para usar la versión más reciente.';
    parts.push(`
      <div class="pwa-update-banner" data-testid="pwa-update-banner" role="region" aria-label="Actualización disponible">
        <span class="pwa-banner-text">${message}</span>
        <div class="pwa-banner-actions">
          <button type="button" class="btn btn-cta pwa-banner-btn" data-testid="pwa-update-now-btn">
            Actualizar ahora
          </button>
          <button type="button" class="btn btn-secondary pwa-banner-btn" data-testid="pwa-update-later-btn">
            Más tarde
          </button>
        </div>
      </div>
    `);
  } else if (state.offlineReady) {
    parts.push(`
      <div class="pwa-toast" data-testid="pwa-offline-ready-toast" role="status" aria-live="polite">
        <span>Listo para jugar sin conexión</span>
        <button type="button" class="icon-btn pwa-toast-close" data-testid="pwa-offline-ready-dismiss" aria-label="Cerrar aviso">✕</button>
      </div>
    `);
  }

  container.innerHTML = parts.join('');

  container.querySelector('[data-testid="pwa-update-now-btn"]')?.addEventListener('click', () => {
    callbacks.onApplyUpdate();
  });
  container.querySelector('[data-testid="pwa-update-later-btn"]')?.addEventListener('click', () => {
    callbacks.onDismissUpdate();
  });
  container
    .querySelector('[data-testid="pwa-offline-ready-dismiss"]')
    ?.addEventListener('click', () => {
      callbacks.onDismissOfflineReady();
    });
}
