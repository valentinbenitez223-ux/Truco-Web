# Truco Argentino PWA (Offline-First & Online Multiplayer)

**Truco Web** is a progressive web app (PWA) for playing **Truco Argentino** under official ASART rules (`1v1`, `2v2`, and `3v3` with *Redondo* and *Pica-Pica*), built with **Vanilla TypeScript** (`strict: true`), zero runtime dependencies in the game engine, offline-first local play against deterministic/zero-cheating AI, and optional real-time online multiplayer via Supabase + WebRTC voice chat.

> **Versión en español:** Aplicación web progresiva (PWA) de **Truco Argentino** (reglamento oficial ASART `1v1`, `2v2` y `3v3` con *Redondo* y *Pica-Pica*), desarrollada en TypeScript puro sin dependencias externas en el motor, 100% jugable offline contra IA justa (*Zero-Cheating*) y con modo online en tiempo real (salas, torneos, ligas, chat con notas de audio y voz WebRTC).

---

## Key Features / Características principales

- **Official ASART Engine (`1v1` / `2v2` / `3v3`):** Pure, immutable state machine with deterministic `Mulberry32` PRNG, strict `Flor -> Envido -> Truco` precedence, *Falta Envido*, *Pica-Pica*, and instant `MATCH_OVER` scoring.
- **Zero-Cheating AI:** AI bots run in a dedicated Web Worker and consume **only** `PlayerObservation` (`toPlayerObservation(state, seatId)`), never inspecting hidden opponent cards or `rngState`.
- **Offline-First PWA:** Installable on desktop and iOS/Android, with precached assets, Web Audio API synthesized sound effects, and IndexedDB persistence.
- **Online Multiplayer:** Room codes (`1v1`/`2v2`/`3v3` with configurable bots), tournaments & ELO leagues, live popup chat with voice notes, and P2P WebRTC voice chat.

---

## Architecture Overview (`src/engine` + `src/ai`)

```text
User / AI Worker
       │
       ▼  Action (PLAY_CARD, CALL_ENVIDO, CALL_TRUCO, ...)
┌─────────────────────────────────────────────────────────────┐
│                    src/engine/ (Pure, No DOM)               │
│                                                             │
│  rules-engine.ts ──► createMatch / getLegalActions /        │
│       │              applyAction / toPlayerObservation      │
│       ├──► flor.ts   (1st precedence)                       │
│       ├──► envido.ts (2nd precedence & Falta Envido)        │
│       └──► truco.ts  (3rd precedence & trick resolution)    │
└──────┬──────────────────────────────────────────────┬───────┘
       │ PlayerObservation (hidden hands masked)      │ DomainEvent[]
       ▼                                              ▼
┌──────────────────────────────────────┐      UI / Transport /
│       src/ai/ (Zero-Cheating)        │      Supabase Sync
│                                      │
│  ai.worker.ts ──► Heuristic & MCTS   │
│  personas / team signals / banter    │
└──────────────────────────────────────┘
```

---

## Quick Start & Testing

### Prerequisites
- Node.js 20+ (tested with Node 22) and `npm`

### Commands
```bash
# Install dependencies
npm install

# Run unit tests (Vitest)
npm test

# Run unit tests with V8 coverage
npm run test:coverage

# Typecheck (app + pure engine + supabase bridge) & purity checks
npm run typecheck
npm run check:purity
npm run check:supabase-engine

# Start local dev server
npm run dev

# Production build + PWA verification
npm run build
npm run verify:pwa-build
```

---

## License

This project is licensed under the [MIT License](LICENSE).
