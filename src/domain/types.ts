// All the "vocabulary" of the system. No HTTP, no database here.
export type Direction = 'N' | 'S' | 'E' | 'W';
export type Phase = 'NS' | 'EW';               // which pair of directions may be green
export type Light = 'GREEN' | 'YELLOW' | 'RED';
export type Stage = 'GREEN' | 'YELLOW' | 'ALL_RED'; // the clearance cycle
export type Mode = 'AUTOMATIC' | 'MANUAL' | 'EMERGENCY' | 'DEGRADED';
export type VehicleType = 'EMERGENCY' | 'TRUCK' | 'FORKLIFT' | 'EMPLOYEE_VEHICLE';

export const DIRECTIONS: Direction[] = ['N', 'S', 'E', 'W'];
export const PHASE_DIRS: Record<Phase, Direction[]> = { NS: ['N', 'S'], EW: ['E', 'W'] };
export const phaseOf = (d: Direction): Phase => (d === 'N' || d === 'S' ? 'NS' : 'EW');
export const otherPhase = (p: Phase): Phase => (p === 'NS' ? 'EW' : 'NS');

export const PRIORITY: Record<VehicleType, number> = {
  EMERGENCY: 4, TRUCK: 3, FORKLIFT: 2, EMPLOYEE_VEHICLE: 1,
};

// Timings are in the config so tests (and Junction B) can change them.
export interface Timing { yellowMs: number; allRedMs: number; minGreenMs: number; manualTtlMs: number }
export const DEFAULT_TIMING: Timing = { yellowMs: 5000, allRedMs: 2000, minGreenMs: 10000, manualTtlMs: 60000 };

export type Signals = Record<Direction, Light>;
export interface Vehicle { vehicleId: string; type: VehicleType; arrivedAt: number }

export interface JunctionState {
  id: string;
  name: string;
  timing: Timing;
  mode: Mode;
  stage: Stage;
  activePhase: Phase | null;   // phase that is green/yellow now (null = all red)
  nextPhase: Phase | null;     // phase that gets green after ALL_RED
  stageStartedAt: number;
  stageEndsAt: number;
  manualExpiresAt: number | null;
  desired: Signals;            // what WE asked the controller to show
  actual: Signals;             // what the controller CONFIRMED (updated by ACK)
  queues: Record<Direction, Vehicle[]>;
}
