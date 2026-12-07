# Table Foundation Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Deliver a running multiplayer browser table with persistent 3/4-player rooms, fair immutable walls and dice, and mouse/iPad manual tile arrangement.
**Architecture:** React/Three.js client, authoritative Node WebSocket server, SQLite snapshots. Shared strict protocol; no hidden opponent tile data reaches clients.
**Tech Stack:** TypeScript, React, Vite, Three.js, ws, Zod, node:sqlite, node:test, Playwright.
**Spec:** ../specs/2026-12-07-wenzhou-mahjong-design.md and ../../rules/fairness-and-dice.md. User approved this foundation milestone on 2026-12-07; special win/scoring rules remain deferred.

## Global Constraints
- One cryptographically random fixed wall per round; persisted random material before wall construction; dice bound in commitment.
- 3/4 players; same 128-tile no-red/no-green-dragon set; 17 dealer / 16 others; no auto-sort.
- Room code and invite links, opaque resume token, host disconnect never closes room.
- Pause on offline player's turn; continuous all-offline expiry 1 hour; restart restores deadlines.
- Desktop and iPad landscape, independent pointer drags; shared planar physics.
- This milestone is a clearly labeled dealing/arrangement practice table, not completed Wenzhou rules. Sequential discard/draw demonstrates wall consumption; no claims, wins, or scoring yet.

## Review Focus
- Duplicate commands and socket replacement cannot duplicate dice, draws, or disconnect new connection (Tasks 1/2).
- Restart between random-material persistence and wall commit must reuse the material (Task 1).
- Malformed/oversized/out-of-bounds input and opponent tile IDs must be rejected (Task 2).
- Touch cancellation and overlapping multi-pointer changes must not discard or lose tiles (Task 3).
- Mobile background/reconnect, partially empty room, and expired all-offline room must have clear recovery behavior (Tasks 2/3).

### Task 1: Fixed wall, dice and room model
Files: shared/protocol.ts, shared/audit.ts, server/fairness.ts, server/rooms.ts, server/store.ts, server/physics.ts; tests/fairness.test.ts, tests/rooms.test.ts, tests/physics.test.ts.
Interfaces: prepareMaterial(count): Material; buildWall(material): Tile[]; commitment(manifest): string; RoomService.command(identity,command): void; view(room,playerId): Snapshot; Store.save(room), loadAll().
- [x] Write failing tests for 128 unique physical tiles, 3/4 dealing, immutable wall across draws, repeat roll idempotency, hidden-information projection, one-hour expiry/reset/restart, owner-only movement and collision bounds.
- [x] Run `npm test`; observe missing-module/behavior failures.
- [x] Implement persistent random preparation, seat rolls, commitment acknowledgement, opening dice/cut, hands, sequential practice turns, room lifecycle and planar tile collisions.
- [x] Run `npm test`; all cases pass; commit.

### Task 2: WebSocket transport and runnable service
Files: server/app.ts, server/index.ts, tests/socket.test.ts, package.json, tsconfig*.json, vite.config.ts.
Interfaces: createApp({dbPath,port,host}): {server,service,close}; JSON envelopes with requestId, token/session and strict commands; individualized snapshots.
- [x] Write failing integration test for actual three clients create/join/ready/roll/drag/resume, no private leakage, old socket replacement, invalid message and auth rejection.
- [x] Run the new integration test and verify failure.
- [x] Implement heartbeat, origin/payload/rate limits, transactional snapshot persistence, private broadcast, SPA serving and health endpoint.
- [x] Run unit and integration suites and TypeScript check; commit.

### Task 3: 3D client and interaction
Files: client/App.tsx, client/useRoom.ts, client/TableScene.ts, client/TableView.tsx, client/styles.css, client/tiles.ts, client/components/*; public/tiles/*; tests/browser.spec.ts.
Interfaces: TableView(snapshot,onCommand); pointer ownership per tile; drag hand layout and public tile commands; automatic commitment receipt; error/toast and reconnection states.
- [x] Add browser acceptance scenarios for create/join, room link, dice preparation, manual drag persistence and touch cancel; run to see missing app failures.
- [x] Implement generated concept tokens, lobby overlay, table geometry/materials, real tile art, seat names, pending/dealt/dice states and audit drawer. Use procedural tabletop geometry as explicitly permitted by user; no fake game state.
- [x] Run real browser multi-context workflow, desktop and iPad viewport; compare concept/render via view_image; fix interaction and visual defects.
- [x] Run full suite/build; commit.

### Task 4: Delivery and review
Files: README.md, Dockerfile, compose.yaml, .github/workflows/ci.yml, docs/verification.md.
- [x] Document start/build/deploy commands, foundation limitations, storage and backups; write healthcheck and persistence volume configuration.
- [x] Fresh review of final branch; fix consequential findings with regression tests.
- [x] Run tests, typecheck, build, browser acceptance; record evidence and honest physical-iPad limitation.
- [x] Push branch and create draft PR for review; keep app running locally and report URL.

## Implementation ledger
- Ruling: execute inline without another permission gate; user explicitly authorized development. Use one fresh final reviewer.
- Ruling: simple custom planar OBB collision solver instead of Rapier; deterministic small table and no dependency/WASM overhead, as user requested a simple engine.
- Ruling: no special win types or scoring in this milestone. Practice discard/automatic draw ends at eight remaining tiles, reveals audit, and allows unanimous readiness for another deal.
- Visual spec: docs/design/table-concept.png. Palette #152322, felt #28594f, walnut #563d2d, ivory #f4ebd8, muted brass #d8bb80. System Chinese sans-serif; quiet full-table layout. Code-drawn 3D furniture and texture are user-authorized; CC0 tile assets supply faithful glyphs. Invented concept players and red/green dragons are replaced by actual room state and configured deck.
- Tasks 1/2: implemented. 11 unit/integration tests passed after observing initial missing-module failures; TypeScript checks passed. Real WebSocket test covers three-player preparation and private deal, invalid input and replacement connection. More recovery/expiry edge cases will be added before final review.

- Tasks 1–3: completed and exercised with 3 and 4 real WebSocket browser contexts, native pointer drag and CDP multi-touch, reload and interrupted-gesture recovery. Observed initial missing implementation failures, then verified passing behavior. Actual visual review is recorded in docs/verification.md.
- Final reviewer: foundation_code_review, one independent review. All 12 consequential findings addressed; regression coverage added for atomic persistence, hidden-wall access, original receipt binding, command context, reconnect and collision boundaries. No deferred win/scoring work was added.
- Delivery: Node production startup, Docker/Compose persistence and healthcheck, GitHub CI, README and scope limitations supplied. Docker and physical iPad remain explicitly unverified; no server credentials were supplied for public deployment.
- Plan ruling: omit a second permission/merge menu because branch publication and a reviewable draft PR are already authorized; retain the implementation worktree for continued development.

- Linux follow-up: diagnosed continuous idle GPU redraw in software rendering. Added failing draw-call regression, switched to demand-driven drawing with time-based interpolation and texture-load invalidation; all production browser interaction checks pass. Retained identical interaction coverage in CI.
