---
trigger: glob
globs: "src/ai/**/*.ts"
---

# Regla de Equidad de IA / Zero-Cheating (`src/ai/`)

Al diseñar o implementar módulos en `src/ai/`:

1. **Observación estricta:** La IA solo puede recibir `PlayerObservation` generado por `toPlayerObservation(state, seatId)`.
2. **Prohibición de acceso oculto:** Nunca recibir `MatchState` completo, nunca leer cartas en mano rivales (`hand` / `initialHand`), nunca acceder a `rngState` ni deducir cartas por fuera de las observadas en mesa o inferencia bayesiana (`BeliefTracker`).
3. **Respeto a `"Son buenas"`:** Si un rival dijo `"Son buenas"` en Envido o Flor, su puntaje permanece oculto (`null`); la IA solo puede inferir la cota superior pública (`<= puntaje ganador`).
4. **Ejecución aislada:** Mantener la lógica compatible con Web Worker (sin acceso directo al DOM).
