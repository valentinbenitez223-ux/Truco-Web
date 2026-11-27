---
trigger: glob
globs: "src/engine/**/*.ts"
---

# Regla de Pureza del Motor (`src/engine/`)

Al crear o modificar archivos dentro de `src/engine/`:

1. **Cero Web APIs y cero reloj/azar nativo:** Nunca usar `window`, `document`, `localStorage`, `sessionStorage`, `navigator`, `crypto`, `performance.now`, `Date.now`, `new Date` ni `Math.random`.
2. **Solo imports internos:** Únicamente se permiten imports relativos `./...` dentro de `src/engine/`. Prohibido importar de `src/ai/`, `src/ui/` o paquetes externos.
3. **Determinismo e inmutabilidad:** Todo estado (`MatchState`, `SeatState`, `TeamState`, etc.) debe tratarse como inmutable (`readonly`). Toda aleatoriedad debe pasar por `src/engine/rng.ts` (`Mulberry32`).
4. **Cálculo sobre `initialHand`:** `calculateEnvidoPoints`, `hasFlor` y `calculateFlorPoints` deben operar siempre sobre `seat.initialHand`, nunca sobre `seat.hand`.
5. **Verificación obligatoria:** Tras editar `src/engine/`, ejecutar `npm run typecheck`, `npm run check:purity`, `npm test` y `npm run test:coverage`.
