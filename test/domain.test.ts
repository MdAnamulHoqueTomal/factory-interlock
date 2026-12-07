import { describe, it, expect } from 'vitest';
import { createJunction, tick, addVehicle, clearVehicle, manualGreen, triggerEmergency, enterDegraded, recoverFromDegraded } from '../src/domain/engine.js';
import { assertSafe } from '../src/domain/safety.js';
import { scorePhase } from '../src/domain/scoring.js';

const run = (s: any, from: number, to: number) => { const seen: string[] = []; for (let t = from; t <= to; t += 100) { const r = tick(s, t); if (r) seen.push(r); assertSafe(s.desired); } return seen; };

describe('safety', () => {
  it('rejects conflicting greens', () => {
    expect(() => assertSafe({ N: 'GREEN', S: 'RED', E: 'GREEN', W: 'RED' })).toThrow();
  });
  it('boots ALL_RED then NS green', () => {
    const s = createJunction('A', 'A', 0); run(s, 0, 2500);
    expect(s.desired.N).toBe('GREEN'); expect(s.desired.E).toBe('RED');
  });
  it('emergency uses YELLOW(5s) -> ALL_RED(2s) -> GREEN, never green->green', () => {
    const s = createJunction('A', 'A', 0); run(s, 0, 2500);
    addVehicle(s, { vehicleId: 'amb', type: 'EMERGENCY', direction: 'E', at: 2500 }, 2500);
    expect(s.mode).toBe('EMERGENCY'); expect(s.stage).toBe('YELLOW');
    expect(run(s, 2600, 10000)).toEqual(['YELLOW->ALL_RED', 'ALL_RED->GREEN(EW)']);
    expect(s.desired.E).toBe('GREEN');
  });
});

describe('queues', () => {
  it('never goes below zero and ignores duplicates', () => {
    const s = createJunction('A', 'A', 0);
    expect(clearVehicle(s, 'ghost', 'N')).toBe(false);
    addVehicle(s, { vehicleId: 'v1', type: 'TRUCK', direction: 'N', at: 0 }, 0);
    expect(addVehicle(s, { vehicleId: 'v1', type: 'TRUCK', direction: 'N', at: 0 }, 0)).toBe(false);
    clearVehicle(s, 'v1', 'N'); clearVehicle(s, 'v1', 'N');
    expect(s.queues.N.length).toBe(0);
  });
});

describe('policy', () => {
  it('manual is rejected during emergency', () => {
    const s = createJunction('A', 'A', 0); triggerEmergency(s, 'E', 0);
    expect(manualGreen(s, 'N', 10).ok).toBe(false);
  });
  it('starvation bonus lifts an old low-priority wait', () => {
    const s = createJunction('A', 'A', 0);
    addVehicle(s, { vehicleId: 'e1', type: 'EMPLOYEE_VEHICLE', direction: 'E', at: 0 }, 0);
    expect(scorePhase(s, 'EW', 70000)).toBeGreaterThan(scorePhase(s, 'EW', 1000) + 100);
  });
  it('manual mode expires and returns to automatic', () => {
    const s = createJunction('A', 'A', 0);
    expect(manualGreen(s, 'E', 0).ok).toBe(true);
    tick(s, s.manualExpiresAt!);
    expect(s.mode).toBe('AUTOMATIC');
  });
  it('degradation forces all-red and recovery resumes automatic', () => {
    const s = createJunction('A', 'A', 0);
    enterDegraded(s, 100);
    expect(s.mode).toBe('DEGRADED');
    expect(s.desired).toEqual({ N: 'RED', S: 'RED', E: 'RED', W: 'RED' });
    recoverFromDegraded(s, 300);
    expect(s.mode).toBe('AUTOMATIC');
  });
});
