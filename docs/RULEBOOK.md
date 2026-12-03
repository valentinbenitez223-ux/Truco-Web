# Reglamento Oficial Implementado — Truco Argentino (ASART + Variantes)

Documento de referencia exacta del motor determinista en `src/engine/`.

---

## 1. Baraja Española y Jerarquía de Truco (40 cartas, 14 escalones)

- **Palos:** `espada`, `basto`, `oro`, `copa`.
- **Rangos válidos:** `1, 2, 3, 4, 5, 6, 7, 10, 11, 12` (sin `8`, `9` ni comodines).
- **Fuerza en Truco (`trucoStrength`, 14 = máxima, 1 = mínima; igualdad = parda):**

| Escalón | Cartas |
| :---: | :--- |
| **14** | 1 de Espada (Ancho de Espada) |
| **13** | 1 de Basto (Ancho de Basto) |
| **12** | 7 de Espada |
| **11** | 7 de Oro |
| **10** | Todos los 3 |
| **9** | Todos los 2 |
| **8** | 1 de Copa, 1 de Oro (Anchos falsos) |
| **7** | Todos los 12 |
| **6** | Todos los 11 |
| **5** | Todos los 10 |
| **4** | 7 de Copa, 7 de Basto (Sietes falsos) |
| **3** | Todos los 6 |
| **2** | Todos los 5 |
| **1** | Todos los 4 |

- **Valor para Envido/Flor (`envidoCardValue`):** cartas `1..7` valen su número; figuras `10, 11, 12` valen `0`.

---

## 2. Configuración de Reglas (`RulesConfig`) y Perfil Default ASART

| Parámetro | Valores | Default ASART |
| :--- | :--- | :--- |
| `targetScore` | `15 \| 30` | `30` (`0..14` malas, `15..30` buenas) |
| `withFlor` | `boolean` | `false` |
| `faltaEnvidoMode` | `'estandar_malas_partido' \| 'siempre_al_puntero' \| 'dos_faltas_litoral'` | `'estandar_malas_partido'` |
| `mazoPrimeraValeDos` | `boolean` | `true` |
| `florScoringMode` | `'standard_ar_1v1' \| 'acumulativa_casi'` | `'standard_ar_1v1'` |
| `allowTrucoOnFourInThird` | `boolean` | `false` |
| `playerCount` | `2 \| 4 \| 6` | `2` |

- **Equipos y asientos:** `teams: [TeamState, TeamState]` (`teamId: 0 | 1`). Los asientos `seats[]` se disponen en sentido antihorario (`0..playerCount-1`) con equipos alternados (`seatId % 2`).

---

## 3. Reparto, Bazas, Rotación y 15 Trayectorias Terminales

- Al inicio de cada mano se barajan las 40 cartas con Fisher-Yates sobre `Mulberry32` y se reparten 3 cartas únicas por asiento (`initialHand` y `hand`).
- El rol de `mano` (`manoSeatId`) rota obligatoriamente en sentido antihorario tras cada mano (`(manoSeatId + 1) % playerCount`).
- **Apertura de baza:**
  - Baza 1 (`trickIndex === 0`): abre `mano`.
  - Bazas 2 y 3: abre el asiento que ganó la baza previa, o `mano` si la baza previa fue parda (`TIE`).
- **15 trayectorias terminales** (`M` = Mano, `P` = Pie, `T` = Parda):
  - **Cierre en 2 bazas:** `M-M -> M`, `P-P -> P`, `M-T -> M`, `P-T -> P`, `T-M -> M`, `T-P -> P`.
  - **Cierre en 3 bazas:** `M-P-M -> M`, `M-P-P -> P`, `M-P-T -> M` (1.ª vale doble), `P-M-M -> M`, `P-M-P -> P`, `P-M-T -> P` (1.ª vale doble), `T-T-M -> M`, `T-T-P -> P`, `T-T-T -> M` (triple parda gana Mano).
- Si la mano termina sin alcanzar `targetScore`, pasa a `HAND_OVER` y avanza a la mano siguiente con `START_NEXT_HAND`.

---

## 4. Precedencia y Cierre Inmediato

- **Precedencia inmutable:** `1.º Flor -> 2.º Envido -> 3.º Truco`.
- Todo punto de Flor o Envido se acredita **al instante** al resolverse el tanto.
- Si tras cualquier acreditación `team.score >= targetScore`, la partida transiciona de inmediato a `MATCH_OVER` sin disputar el resto de la mano ni un Truco que hubiera quedado suspendido.

---

## 5. Envido

- **Cálculo (siempre sobre `initialHand`):**
  - 2 o 3 cartas del mismo palo: `20 + suma de las 2 mayores` (`20..33`).
  - 3 palos distintos: valor máximo entre las 3 cartas (`0..7`).
- **Desempate y `"Son buenas"`:**
  - En orden antihorario desde `mano`, `mano` declara su puntaje primero.
  - Quien sigue solo declara su puntaje si supera **estrictamente** al mejor puntaje actual; si empata o queda por debajo responde `"Son buenas"` (`saidSonBuenas = true`) sin revelar su puntaje oculto. Empate siempre gana `mano` (o el asiento más cercano a `mano`).
- **Ventana de canto:**
  - En `PLAYING`: solo en `trickIndex === 0`, antes de jugar la 1.ª carta propia (`cardsPlayed.length === 0`), con `envido.status === 'OPEN'`, `flor.status === 'OPEN'` (sin Flor pendiente) y `truco.level === 0`.
  - **Interrupción sobre Truco ("El Envido está primero"):** en `AWAITING_TRUCO_RESPONSE`, si `truco.pendingLevel === 1 && trickIndex === 0 && envido.status === 'OPEN' && flor.status === 'OPEN'` (y sin Flor sin declarar en el respondedor), el respondedor puede cantar Envido/Real/Falta **aún si ya jugó su 1.ª carta**. El Truco queda suspendido (`suspendedByEnvidoOrFlor = true`) y, al resolverse el Envido sin `MATCH_OVER`, el estado vuelve exactamente a `AWAITING_TRUCO_RESPONSE` con el mismo respondedor.
- **11 cadenas canónicas ASART (`Quiero / No quiero`):**
  1. `E` (`2 / 1`)
  2. `RE` (`3 / 1`)
  3. `FE` (`Falta / 1`)
  4. `E-E` (`4 / 2`)
  5. `E-RE` (`5 / 2`)
  6. `E-FE` (`Falta / 2`)
  7. `RE-FE` (`Falta / 3`)
  8. `E-E-RE` (`7 / 4`)
  9. `E-E-FE` (`Falta / 4`)
  10. `E-RE-FE` (`Falta / 5`)
  11. `E-E-RE-FE` (`Falta / 7`)
  Cualquier otra secuencia lanza `IllegalActionError`.
- **Cálculo de Falta Envido (`maxS = Math.max(sA, sB)`):**
  - `targetScore === 15`: `15 - maxS`.
  - `targetScore === 30`:
    - `estandar_malas_partido`: `maxS < 15 ? 30 : 30 - maxS`.
    - `siempre_al_puntero`: `30 - maxS`.
    - `dos_faltas_litoral`: `maxS < 15 ? 15 - maxS : 30 - maxS`.

---

## 6. Flor (Opcional cuando `withFlor === true`)

- **Condición y puntaje (siempre sobre `initialHand`):** 3 cartas del mismo palo -> `20 + suma de las 3 cartas` (`20..38`).
- **Obligatoriedad y anulación de Envido:**
  - En `trickIndex === 0`, si el asiento activo tiene Flor sin declarar, se bloquean `PLAY_CARD`, cantos de Envido y `CALL_TRUCO` hasta que ejecute `DECLARE_FLOR`.
  - Si hay Envido pendiente (`AWAITING_ENVIDO_RESPONSE`) y el respondedor tiene Flor sin declarar, debe responder con `DECLARE_FLOR`, anulando el Envido (`CANCELLED_BY_FLOR`).
  - Si hay Truco pendiente en baza 0 y el respondedor tiene Flor sin declarar, `DECLARE_FLOR` suspende el Truco, anula el Envido y regresa a `AWAITING_TRUCO_RESPONSE` al resolverse la Flor (si no hubo `MATCH_OVER`).
- **Puntaje (`standard_ar_1v1` y `acumulativa_casi`):**
  - Flor única (rival sin Flor): `3` pts inmediatos.
  - Si el rival también tiene Flor:
    - Ante `FLOR`: `CON_FLOR_QUIERO` (`4` pts en `standard_ar_1v1`, `6` en `acumulativa_casi` 1v1), `CON_FLOR_ME_ACHICO` (`3` pts), `CONTRAFLOR`, `CONTRAFLOR_RESTO`.
    - Ante `CONTRAFLOR`: `CON_FLOR_QUIERO` (`6` pts), `CON_FLOR_ME_ACHICO` (`4` pts), `CONTRAFLOR_RESTO`.
    - Ante `CONTRAFLOR_RESTO`: `CON_FLOR_QUIERO` (Falta Envido según modo), `CON_FLOR_ME_ACHICO` (`4` pts directo desde Flor, `6` pts si vino tras Contraflor).

---

## 7. Truco y Mazo

- **Escalera estricta:** `0 (1 pt) -> Truco (2 / no quiero 1) -> Retruco (3 / no quiero 2) -> Vale Cuatro (4 / no quiero 3)`.
- **Propiedad del Quiero (`quieroOwner`):** solo el equipo que aceptó el canto vigente puede subir al siguiente escalón durante el juego libre. El respondedor de un canto pendiente puede aceptar, rechazar o subir directamente al escalón inmediato.
- **`allowTrucoOnFourInThird`:** por defecto `false`. En `trickIndex === 2` bloquea cantar o subir el Truco tanto si la última carta en mano del jugador es un `4` como si ya hay un `4` propio o rival expuesto sobre la mesa en 3.ª baza.
- **`GO_TO_MAZO`:**
  - Con Truco pendiente (`AWAITING_TRUCO_RESPONSE`): equivale a `REJECT_TRUCO`.
  - En juego libre (`PLAYING`): otorga al rival `Math.max(1, acceptedTrucoValue) + extra`, donde `extra = 1` si `mazoPrimeraValeDos && trickIndex === 0 && envido.status === 'OPEN' && flor.status !== 'RESOLVED'`.

---

## 8. Barrera Zero-Cheating (`toPlayerObservation`)

`toPlayerObservation(state, seatId)` devuelve un objeto inmutable y JSON-serializable con únicamente:
- La mano restante propia (`myHand`) del asiento solicitado.
- Contadores `cardsRemaining` y cartas ya jugadas (`cardsPlayed`) por asiento.
- Puntajes públicos declarados de Envido/Flor (nunca el puntaje oculto de quien dijo `"Son buenas"`).
- Estado de mesa, bazas, cantos, marcador y acciones legales (`legalActions`).
- Nunca incluye `hand` ni `initialHand` de asientos rivales ni `rngState`.
