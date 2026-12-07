import { JunctionState, Direction, VehicleType, phaseOf } from '../domain/types.js';
import { addVehicle, clearVehicle, enterDegraded, manualGreen, recoverFromDegraded, returnToAutomatic, tick } from '../domain/engine.js';
import { allRed } from '../domain/safety.js';
import { chooseNextPhase, scorePhase } from '../domain/scoring.js';
import { Ctrl, ACK_TIMEOUT_MS, AUTO_ACK_MS } from '../controller/simulator.js';
import * as store from '../persistence/db.js';

/** ACTOR: every read-modify-write on a junction goes through `run`, which chains promises,
 *  so jobs execute strictly one after another. No two events can interleave => no races. */
export class JunctionRuntime {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(public state: JunctionState, public ctrl: Ctrl) {}

  run<T>(fn: () => T): Promise<T> {
    const p = this.chain.then(() => {
      const stateBefore = structuredClone(this.state);
      const ctrlBefore = structuredClone(this.ctrl);
      try {
        return store.transaction(() => {
          const before = this.state.mode;
          const r = fn();
          const now = Date.now();
          if (this.state.mode !== before) this.audit('MODE_CHANGE', null, `${before} -> ${this.state.mode}`);
          this.syncController(now);
          store.saveJunction(this.state.id, this.state, this.ctrl);
          return r;
        });
      } catch (error) {
        Object.assign(this.state, stateBefore);
        Object.assign(this.ctrl, ctrlBefore);
        throw error;
      }
    });
    this.chain = p.catch(() => {});
    return p;
  }
  audit(type: string, dir: string | null, detail: string) { store.writeAudit(this.state.id, type, dir, this.state.mode, detail); }

  /** Desired vs actual: send desired to the controller, wait for ACK, fail safe on NACK/timeout. */
  private syncController(now: number) {
    const s = this.state, c = this.ctrl, d = JSON.stringify(s.desired);
    if (d !== c.lastSent) { c.lastSent = d; c.pending = { signals: { ...s.desired }, sentAt: now }; this.audit('COMMAND_SENT', null, d); }
    if (!c.pending) return;
    if (c.status === 'ONLINE' && now - c.pending.sentAt >= c.delayMs) {
      s.actual = c.pending.signals; c.pending = null; c.delayMs = AUTO_ACK_MS; this.audit('CONTROLLER_ACK', null, JSON.stringify(s.actual));
    } else if (now - c.pending.sentAt >= ACK_TIMEOUT_MS && s.mode !== 'DEGRADED') {
      c.pending = null;
      enterDegraded(s, now); this.audit('COMMAND_TIMEOUT', null, 'No ACK from controller -> FAIL_SAFE all-red');
    }
  }

  step() { return this.run(() => { const l = tick(this.state, Date.now()); if (l) this.audit('TRANSITION', null, l); }); }

  telemetry(e: { eventId: string; type: 'VEHICLE_ARRIVED' | 'VEHICLE_CLEARED'; vehicleId: string; vehicleType: VehicleType; direction: Direction; seq: number }) {
    return this.run(() => {
      const j = this.state.id;
      if (store.hasEvent(e.eventId)) return 'DUPLICATE';                       // idempotency
      store.markEvent(e.eventId, j);
      const last = store.getSeq(j, e.vehicleId);
      if (last !== undefined && e.seq < last) { this.audit('STALE_EVENT_IGNORED', e.direction, `${e.type} seq ${e.seq} < ${last}`); return 'STALE'; }
      store.setSeq(j, e.vehicleId, e.seq);
      const now = Date.now();
      const changed = e.type === 'VEHICLE_ARRIVED'
        ? addVehicle(this.state, { vehicleId: e.vehicleId, type: e.vehicleType, direction: e.direction, at: now }, now)
        : clearVehicle(this.state, e.vehicleId, e.direction);
      this.audit(e.type, e.direction, `${e.vehicleType} ${e.vehicleId}${changed ? '' : ' (no change)'}`);
      return changed ? 'ACCEPTED' : 'NO_CHANGE';
    });
  }

  command(type: string, direction?: Direction) {
    return this.run(() => {
      const r = type === 'MANUAL_GREEN_REQUEST' ? manualGreen(this.state, direction!, Date.now()) : returnToAutomatic(this.state);
      this.audit('COMMAND_' + type, direction ?? null, r.ok ? 'accepted' : 'rejected: ' + r.reason);
      return r;
    });
  }

  ack(result: string, delayMs?: number) {
    return this.run(() => {
      const s = this.state, c = this.ctrl, now = Date.now();
      if (result === 'ACK' && c.pending) { s.actual = c.pending.signals; c.pending = null; }
      if (result === 'NACK') { c.pending = null; if (s.mode !== 'DEGRADED') enterDegraded(s, now); }
      if (result === 'OFFLINE') c.status = 'OFFLINE';
      if (result === 'DELAYED_ACK') c.delayMs = delayMs ?? 2000;
      if (result === 'ONLINE') { c.status = 'ONLINE'; c.delayMs = AUTO_ACK_MS; recoverFromDegraded(s, now); }
      this.audit('CONTROLLER_' + result, null, 'simulated');
    });
  }

  view() {
    const now = Date.now(), s = this.state;
    return { ...s, controller: { status: this.ctrl.status, pending: !!this.ctrl.pending },
      scores: { NS: +scorePhase(s, 'NS', now).toFixed(1), EW: +scorePhase(s, 'EW', now).toFixed(1) }, now };
  }
}

export const registry = new Map<string, JunctionRuntime>();
export function register(state: JunctionState, ctrl: Ctrl) { const rt = new JunctionRuntime(state, ctrl); registry.set(state.id, rt); return rt; }

/** CRASH RECOVERY: whatever we were doing mid-transition, restart from ALL_RED (always safe). */
export function recoverAll() {
  for (const { state, ctrl } of store.loadJunctions()) {
    const rt = register(state, ctrl), now = Date.now(), s = rt.state;
    rt.run(() => {
      s.stage = 'ALL_RED'; s.activePhase = null; s.desired = allRed(); s.stageStartedAt = now;
      s.stageEndsAt = now + s.timing.allRedMs; s.nextPhase = chooseNextPhase(s, now);
      rt.ctrl.pending = null; rt.ctrl.lastSent = '';   // re-send desired; actual is unknown until ACK
      rt.audit('RECOVERED', null, 'Restarted: forced ALL_RED before resuming');
    });
  }
}
const timer = setInterval(() => registry.forEach(rt => rt.step().catch(e => console.error('tick error', e.message))), 200);
timer.unref();
void phaseOf;
