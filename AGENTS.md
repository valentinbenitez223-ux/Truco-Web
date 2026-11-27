# AGENTS.md — Truco Argentino PWA (Offline-First)

Guía raíz del repositorio para agentes e ingeniería.

## 1. Stack y Prohibiciones (Innegociables)
- **Stack permitido:** Vanilla TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), Vite, Vitest (`@vitest/coverage-v8`), DOM/CSS/SVG nativos, Web Worker, IndexedDB, Web Audio API, `vite-plugin-pwa`, Playwright.
- **Prohibido:** Instalar React, Vue, Angular, Svelte, Phaser, PixiJS, Three.js o frameworks CSS pesados (Tailwind/Bootstrap). Cero dependencias runtime externas en el motor.

## 2. Pureza del Motor (`src/engine/`)
- Cero imports o referencias a `window`, `document`, `localStorage`, `sessionStorage`, `navigator`, `crypto`, `performance.now`, `Date.now()`, `new Date()` o `Math.random()`.
- Todo azar se inyecta mediante el PRNG determinista `Mulberry32` almacenado como `rngState` en `MatchState`.
- API inmutable (`createMatch`, `getLegalActions`, `applyAction`, `toPlayerObservation`), retornando nuevo estado y lista de `DomainEvent`.
- Barrera doble: compilación estricta sin DOM (`tsconfig.engine.json`) + chequeo estático (`npm run check:purity`).

## 3. Equidad de IA / Zero-Cheating (`src/ai/`)
- La IA y cualquier consumidor externo de partidas debe consumir **exclusivamente** `PlayerObservation` obtenido vía `toPlayerObservation(state, seatId)`.
- Prohibido inspeccionar `MatchState` crudo, `rngState`, `hand`/`initialHand` de asientos rivales o puntajes no declarados tras `"Son buenas"`.

## 4. Reglamento ASART y Escalabilidad 2/4/6 Jugadores
- Modelar puntajes en `teams: [TeamState, TeamState]` y asientos en `seats[]` en sentido antihorario con `teamId: 0 | 1`.
- Precedencia inmutable: `1.º Flor -> 2.º Envido -> 3.º Truco`. Todo punto de Flor o Envido se acredita al instante y dispara `MATCH_OVER` inmediato si alcanza `targetScore`.
- Las manos finalizan en `HAND_OVER` y avanzan a la siguiente con `START_NEXT_HAND` (rotando `manoSeatId`).

## 5. Seguridad PWA, Offline-First e iOS
- 100% funcional sin red tras la primera carga; sin trackers, sin anuncios, sin llamadas externas obligatorias.
- Web Audio API debe inicializarse/desbloquearse únicamente dentro de un gesto explícito del usuario.
- IndexedDB debe versionarse con migraciones defensivas y degradación limpia ante cuotas o modo privado.
- Respetar `viewport-fit=cover` y `env(safe-area-inset-*)` en la futura UI móvil.

## 6. Comandos Reales (`package.json`)
- `npm run dev`: servidor local Vite.
- `npm run build`: typecheck completo + build de producción Vite.
- `npm run typecheck`: `tsc --noEmit && tsc -p tsconfig.engine.json --noEmit`.
- `npm run check:purity`: valida pureza determinista y ausencia de Web APIs en `src/engine/`.
- `npm test`: ejecuta la suite unitaria Vitest (`tests/unit/**/*.test.ts`).
- `npm run test:coverage`: ejecuta Vitest con cobertura V8 (umbral > 95% en `src/engine/`).
