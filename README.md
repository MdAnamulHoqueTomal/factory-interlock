# Factory Floor Traffic & Bay Interlock System
Run: `npm install` then `npm start`, then open http://localhost:3000 (API + console on one port). Tests: `npm test`. Dev with auto-reload: `npm run dev`. Postman collection: `docs/Factory Interlock API.postman_collection.json`.
Stack: Node + TypeScript + Express + SQLite (better-sqlite3) + React (CDN build, no bundler step).

## Deploy on Render
The repository includes `render.yaml` for a free Render web service. Connect the public GitHub repository in Render and choose **New Blueprint Instance** to deploy. The free instance uses ephemeral storage, so its SQLite database may reset when the service restarts or redeploys; use a host with a persistent disk before relying on restart durability.

## 1. Architecture & Concurrency
`src/domain` (pure rules, no HTTP/DB/clock) · `src/api` (REST + per-junction runtime) · `src/persistence` (SQLite) · `src/controller` (simulated PLC).
Concurrency: each junction has an **actor** (`JunctionRuntime.run`): all events, commands, acks and timer ticks are chained on one promise queue, so they execute one at a time. Idempotency (event_id) and sequence checks run inside the actor, so they are race-free. Each actor job's persistence writes use a SQLite transaction, with in-memory state restored if the transaction fails. Timers are a 200ms `setInterval`; no sleep in handlers.

## 2. Scheduling & State Machine
Stages: GREEN -> YELLOW(5s) -> ALL_RED(2s) -> GREEN. `setStage` validates the transition and `assertSafe` (no NS+EW green) before any change.
Score per phase = queue*1 + highest priority*10 (EMERGENCY 4, TRUCK 3, FORKLIFT 2, EMPLOYEE 1) + oldest wait seconds*0.5 + 100 if anyone waited >= 60s (starvation). Min green 10s; switch only if the other phase scores higher; ties keep the current phase.
Policies: EMERGENCY beats MANUAL/AUTOMATIC (still via YELLOW/ALL_RED) and ends when no emergency vehicle waits. Manual commands: last valid command wins; rejected (409) in EMERGENCY/DEGRADED. Manual expires after 60s -> AUTOMATIC.
Desired vs actual: desired is sent to the controller; actual changes only on ACK. NACK, or no ACK within 5s -> DEGRADED (desired = ALL_RED). Controller `ONLINE` recovers.

## 3. Crash Recovery
State (mode, stage, queues, controller) is saved after every job; audit log and processed event_ids are in SQLite (audit is immutable via triggers). On boot every junction is **forced to ALL_RED**, waits the clearance time, then continues; a `RECOVERED` audit row is written. We never resume a half-finished yellow/green because the controller's real state is unknown.

## 4. Assumptions / Issues
- Telemetry requires `direction`, `timestamp`, and `vehicle_id`; `junction_id` defaults to `A` for backward compatibility. The assessment's event fields omit direction/junction ID even though the console and multi-junction API need them.
- Timestamp must be a parseable date string, but wait time uses server receive time, not client timestamps (clocks can be wrong).
- Out-of-order: per vehicle, an event with a lower sequence_no than already seen is ignored (STALE). Clear for unknown vehicle = no-op, so queues never go below 0.
- Single process only; multi-instance would need DB locking.

## 5. Status & Next Steps
Done: REST endpoints, domain and HTTP integration tests, SQLite persistence, API collection, responsive operator console with polling and stress-test outcomes. Not implemented: MQTT, authentication/authorization, WebSocket/SSE (polling is used), multi-process coordination, and hardware PLC integration. The controller is a simulator, not safety-certified equipment.

## 6. AI / Tool Usage
Drafting the initial project structure and boilerplate. Generate a first version of the domain engine. I reviewed the code, ran the tests, and ran the system end to end. I chose the concurrency approach (a per-junction actor with a single promise queue) and understand why it prevents races and made the policy decisions.

## API quick reference
POST /api/telemetry/events · POST /api/junctions/:id/commands · POST /api/controller/ack · GET /api/junctions/:id/history?type=&direction=&mode= · POST /api/junctions · GET /api/junctions
