# Wenzhou Mahjong actions and settlement implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Play a complete 3/4-player Wenzhou hand with authoritative claims and itemized zero-sum scoring, without changing the running public preview.
**Architecture:** A deterministic shared game reducer validates commands and replays the terminal audit; RoomService persists reducer state and private projections. Existing foundation rooms retain their protocol and behavior; new UI rooms select the Wenzhou rules version.
**Tech Stack:** Existing TypeScript, React, Three.js, ws, SQLite; no new runtime dependencies.
**Spec:** `docs/superpowers/specs/2026-12-07-wenzhou-mahjong-design.md`, `docs/rules/weile-wenzhou.md`, and user confirmations dated 2026-12-07.

## Global Constraints
- 3/4 players; 128 tiles (no red/green dragons), dealer 17/others 16; 8 remaining ends play.
- Immutable crypto-random wall committed before reveal; independent committed dice for opening and tail-stack财神. Flip top tile itself; white substitutes that tile's natural identity. Indicator remains reserved in its original position and is included in the final 8; never replace or reshuffle a tile.
- 17-tile eight pairs permits any extra tile. Highest multiplier 4, no stacking; 单吊/全球神/双财神归位 bonuses deferred with user approval.
- Dealer win/draw raises base 2→4→6→8; rotate after three consecutive dealer hands or nondealer win; new dealer base2. Three circles means 3 full dealer rotations.
- Buy/top/followwind zero; draw cancels win/kong but settles 财神. Winner's 财神 income doubled only at multiplier4.
- Manual hand poses/free discards remain; no autoplay. Uniform response window 10 online seconds, paused whenever any participant disconnects; no hidden-hand-dependent disconnect behavior.
- All scoring and action eligibility computed server-side; private hands/eligible actions remain private until terminal audit.

## Review Focus
- Concurrent/replayed commands must not claim twice or cross turns: reducer and RoomService idempotency tests.
- White substitution/wild natural usage must not misclassify hard/soft or accept invalid chow: pure rule fixtures.
- Claims/kong tail draws must not weaken fixed-wall validation: reducer replay and tampered audit tests.
- Disconnect/restart during claim/rob-kong must preserve pending choices and remaining timer: room persistence tests.
- Draw settlement/next dealer and rounding must conserve points: explicit 3/4-player ledger fixtures.

### Task 1: Pure rules and score ledger
**Files:** create `shared/rules.ts`, `shared/game-types.ts`, `tests/rules.test.ts`; update rules document.
**Interfaces:** `evaluateWin(kinds, melds, context): WinResult|null`; `settle(input): Settlement`; `nextDealer(...)`.
- [x] Write/run failing fixtures: five melds+pair, soft/hard, white substitution, eight pairs+extra, invalid honor run, pure suit structure, all-pung, three财神, running horse restriction, 3/4-player zero-sum component ledgers.
- [x] Implement memoized wildcard decomposition and pair counting; cap multiplier4 and defer approved bonuses.
- [x] Run `node --import tsx --test tests/rules.test.ts` (all pass); commit.

### Task 2: Deterministic game reducer and verifiable wall
**Files:** create `shared/game.ts`, `tests/game.test.ts`; modify protocol/fairness/audit/receipts.
**Interfaces:** `startGame(manifest): GameState`; `availableActions(state,seat): ActionOption[]`; `act(state,manifest,seat,action): void`; ordered action log replay reconstructs exact draws and settlement.
- [x] Write/run failing tests for claim precedence independent of arrival, next-seat chow, own kong and rob added kong, no illegal/stale action, 8-tile draw and winner terminal.
- [x] Implement response arbitration, fixed-head/tail draws, private/public meld representation, capped scoring and auditable actions.
- [x] Test malicious reordered draw logs and legal audit replay; verify no live hidden information; commit after suite passes.

### Task 3: Durable rooms and browser actions
**Files:** modify server rooms/app, client App/useRoom/TableScene; create action/settlement component and room/browser integration tests.
**Interfaces:** new-room mode `wenzhou`; snapshot `game` contains own eligible options, public pending status/melds/财神, terminal ledger; commands include round and action revision.
- [x] Write/run failing real RoomService tests for pause/restart/timeout, claims, totals/next dealer, rollback, private projections.
- [x] Integrate reducer atomically; migrate only explicitly new Wenzhou rooms; preserve hand pose and public discard positioning.
- [x] Add accessible action choices, public meld display, 财神/dice, per-component ledger, next-hand readiness and 3-circle completion.
- [x] Run full unit, typecheck/build, real browser 3/4-player and touch checks; commit and fresh final review.

## Added scope completed

User subsequently requested single-row manual order, persisted pitch, visible draw/discard/claim animations and deployment together. Implemented and verified with desktop/iPad-sized mouse and independent-touch browser cases. Release ced2145 deployed to existing Aliyun service; existing committed walls preserved. See docs/deployment.md and docs/verification.md.
