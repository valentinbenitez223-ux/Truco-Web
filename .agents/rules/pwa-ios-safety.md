---
trigger: model_decision
description: "Aplicar al editar Service Worker, manifest, IndexedDB o Web Audio"
---

# Regla de Seguridad PWA, Offline-First e iOS

Al trabajar sobre Service Worker, `manifest.webmanifest`, IndexedDB o Web Audio API:

1. **Offline-First real:** El app shell y los recursos del juego deben cachearse de forma determinista y versionada para operar al 100% sin conexión.
2. **Web Audio en iOS/Safari:** Crear o reanudar `AudioContext` (`ctx.resume()`) únicamente dentro de un handler sincrónico de gesto del usuario (`pointerdown` / `click`), tolerando audio bloqueado sin romper el flujo del juego.
3. **IndexedDB resiliente:** Definir `onupgradeneeded` explícito, manejar `QuotaExceededError` y fallos en navegación privada sin bloquear la partida.
4. **Viewport y Safe Areas iOS:** Respetar `viewport-fit=cover`, `env(safe-area-inset-top/bottom/left/right)` y prevenir zoom/bounce accidental en gestos táctiles de cartas.
