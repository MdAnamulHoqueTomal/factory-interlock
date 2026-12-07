import { Signals, Stage, Phase, PHASE_DIRS, DIRECTIONS } from './types.js';

// INVARIANT 1: NS and EW must never be GREEN together. Single place, called on every change.
export function assertSafe(s: Signals): void {
  const nsGreen = PHASE_DIRS.NS.some(d => s[d] === 'GREEN');
  const ewGreen = PHASE_DIRS.EW.some(d => s[d] === 'GREEN');
  if (nsGreen && ewGreen) throw new Error('SAFETY VIOLATION: conflicting greens');
}

export function signalsFor(phase: Phase | null, stage: Stage): Signals {
  const out = { N: 'RED', S: 'RED', E: 'RED', W: 'RED' } as Signals;
  if (!phase || stage === 'ALL_RED') return out;
  for (const d of PHASE_DIRS[phase]) out[d] = stage === 'GREEN' ? 'GREEN' : 'YELLOW';
  return out;
}

export const allRed = (): Signals => signalsFor(null, 'ALL_RED');

// INVARIANT 2: only these stage changes are legal. GREEN -> GREEN does not exist.
const LEGAL: Record<Stage, Stage[]> = { GREEN: ['YELLOW'], YELLOW: ['ALL_RED'], ALL_RED: ['GREEN'] };
export function assertLegalTransition(from: Stage, to: Stage): void {
  if (!LEGAL[from].includes(to)) throw new Error(`ILLEGAL TRANSITION ${from} -> ${to}`);
}
export { DIRECTIONS };
