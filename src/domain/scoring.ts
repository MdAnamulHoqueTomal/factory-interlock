import { JunctionState, Phase, PHASE_DIRS, PRIORITY, otherPhase } from './types.js';

// score = queue*1 + highestPriority*10 + oldestWaitSeconds*0.5 + starvationBonus(100 if waited >= 60s)
export const W = { queue: 1, priority: 10, wait: 0.5, starveAfterSec: 60, starveBonus: 100 };

export function scorePhase(s: JunctionState, phase: Phase, now: number): number {
  const waiting = PHASE_DIRS[phase].flatMap(d => s.queues[d]);
  if (waiting.length === 0) return 0;
  const maxPriority = Math.max(...waiting.map(v => PRIORITY[v.type]));
  const oldestSec = Math.max(...waiting.map(v => (now - v.arrivedAt) / 1000));
  const starve = oldestSec >= W.starveAfterSec ? W.starveBonus : 0;
  return waiting.length * W.queue + maxPriority * W.priority + oldestSec * W.wait + starve;
}

// Deterministic: same input -> same output. Tie keeps the current phase (avoids pointless switching).
export function chooseNextPhase(s: JunctionState, now: number): Phase {
  const cur: Phase = s.activePhase ?? 'NS';
  const other = otherPhase(cur);
  return scorePhase(s, other, now) > scorePhase(s, cur, now) ? other : cur;
}
