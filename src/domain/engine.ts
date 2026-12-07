import { Direction, JunctionState, Phase, Timing, DEFAULT_TIMING, DIRECTIONS, Stage, Vehicle, VehicleType, phaseOf } from './types.js';
import { allRed, assertLegalTransition, assertSafe, signalsFor } from './safety.js';
import { chooseNextPhase, scorePhase } from './scoring.js';

/** Pure logic: it never reads the clock, never sleeps. The caller passes `now`. */
export function createJunction(id: string, name: string, now: number, timing: Partial<Timing> = {}): JunctionState {
  const t = { ...DEFAULT_TIMING, ...timing };
  const q = () => ({ N: [], S: [], E: [], W: [] } as JunctionState['queues']);
  // Safe boot: start ALL_RED, then go green for NS.
  return { id, name, timing: t, mode: 'AUTOMATIC', stage: 'ALL_RED', activePhase: null, nextPhase: 'NS',
    stageStartedAt: now, stageEndsAt: now + t.allRedMs, manualExpiresAt: null,
    desired: allRed(), actual: allRed(), queues: q() };
}

function setStage(s: JunctionState, stage: Stage, phase: Phase | null, now: number, ms: number) {
  assertLegalTransition(s.stage, stage);
  const sig = signalsFor(phase, stage);
  assertSafe(sig);                         // checked BEFORE we accept the change
  s.stage = stage; s.activePhase = phase;
  s.stageStartedAt = now; s.stageEndsAt = now + ms; s.desired = sig;
}

/** Ask for green on `target`. Always goes through YELLOW -> ALL_RED. Returns true if something changed. */
export function requestPhase(s: JunctionState, target: Phase, now: number): boolean {
  if (s.stage === 'GREEN') {
    if (s.activePhase === target) return false;
    s.nextPhase = target;
    setStage(s, 'YELLOW', s.activePhase, now, s.timing.yellowMs);
    return true;
  }
  if (s.nextPhase === target && s.activePhase !== target) return false;
  if (s.stage === 'YELLOW' && s.activePhase === target) return false;
  s.nextPhase = target;                    // retarget while already clearing: still safe
  return true;
}

export function addVehicle(s: JunctionState, v: { vehicleId: string; type: VehicleType; direction: Direction; at: number }, now: number): boolean {
  if (s.queues[v.direction].some(x => x.vehicleId === v.vehicleId)) return false; // already queued
  s.queues[v.direction].push({ vehicleId: v.vehicleId, type: v.type, arrivedAt: v.at });
  if (v.type === 'EMERGENCY' && s.mode !== 'DEGRADED') triggerEmergency(s, v.direction, now);
  return true;
}

/** Idempotent: removing a vehicle that is not there does nothing, so a queue can never go below 0. */
export function clearVehicle(s: JunctionState, vehicleId: string, direction: Direction): boolean {
  const q = s.queues[direction];
  const i = q.findIndex(x => x.vehicleId === vehicleId);
  if (i < 0) return false;
  q.splice(i, 1);
  return true;
}

// POLICY: EMERGENCY beats MANUAL and AUTOMATIC.
export function triggerEmergency(s: JunctionState, dir: Direction, now: number) {
  s.mode = 'EMERGENCY'; s.manualExpiresAt = null;
  requestPhase(s, phaseOf(dir), now);
}

// POLICY: last valid manual command wins (commands are serialized); rejected during EMERGENCY/DEGRADED.
export function manualGreen(s: JunctionState, dir: Direction, now: number): { ok: boolean; reason?: string } {
  if (s.mode === 'EMERGENCY') return { ok: false, reason: 'Emergency in progress' };
  if (s.mode === 'DEGRADED') return { ok: false, reason: 'Junction is DEGRADED' };
  s.mode = 'MANUAL'; s.manualExpiresAt = now + s.timing.manualTtlMs;
  requestPhase(s, phaseOf(dir), now);
  return { ok: true };
}

export function returnToAutomatic(s: JunctionState): { ok: boolean; reason?: string } {
  if (s.mode === 'EMERGENCY') return { ok: false, reason: 'Emergency in progress' };
  if (s.mode === 'DEGRADED') return { ok: false, reason: 'Junction is DEGRADED' };
  s.mode = 'AUTOMATIC'; s.manualExpiresAt = null;
  return { ok: true };
}

/** FAIL-SAFE: desired goes to ALL_RED. All-red is always a safe state, so we may jump to it. */
export function enterDegraded(s: JunctionState, now: number) {
  s.mode = 'DEGRADED'; s.stage = 'ALL_RED'; s.activePhase = null; s.nextPhase = null;
  s.stageStartedAt = now; s.stageEndsAt = now + s.timing.allRedMs; s.desired = allRed();
}

export function recoverFromDegraded(s: JunctionState, now: number) {
  if (s.mode !== 'DEGRADED') return;
  s.mode = 'AUTOMATIC'; s.nextPhase = chooseNextPhase(s, now);
  s.stageEndsAt = now + s.timing.allRedMs;
}

/** Called by a timer. Moves the clock forward one step if a stage has finished. Returns a label for the audit log. */
export function tick(s: JunctionState, now: number): string | null {
  if (s.mode === 'MANUAL' && s.manualExpiresAt !== null && now >= s.manualExpiresAt) {
    s.mode = 'AUTOMATIC'; s.manualExpiresAt = null;
  }
  if (s.mode === 'DEGRADED' || now < s.stageEndsAt) return null;

  if (s.stage === 'YELLOW') { setStage(s, 'ALL_RED', null, now, s.timing.allRedMs); return 'YELLOW->ALL_RED'; }
  if (s.stage === 'ALL_RED') {
    const phase = s.nextPhase ?? chooseNextPhase(s, now);
    s.nextPhase = null;
    setStage(s, 'GREEN', phase, now, s.timing.minGreenMs);
    return `ALL_RED->GREEN(${phase})`;
  }
  // GREEN and min-green time is over
  const hasEmergency = DIRECTIONS.some(d => s.queues[d].some(v => v.type === 'EMERGENCY'));
  if (s.mode === 'EMERGENCY' && !hasEmergency) { s.mode = 'AUTOMATIC'; return 'EMERGENCY_ENDED'; }
  if (s.mode === 'AUTOMATIC' && s.activePhase) {
    const best = chooseNextPhase(s, now);
    if (best !== s.activePhase && scorePhase(s, best, now) > scorePhase(s, s.activePhase, now)) {
      requestPhase(s, best, now); return `GREEN->YELLOW(${s.activePhase})`;
    }
  }
  return null;
}
export type { Vehicle };
