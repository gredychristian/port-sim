// System: reputation 0-100, its warnings, and the Career lose rules
// (GDD 2.3 and 2.4, docs/architecture.md section 8, Task 23).
//
// The reputation moves with what was closed or happened in this step
// (this system runs last, before the clock moves on):
// - contracts (systems/contracts.ts, the records with closedAt = now):
//   served within the SLA (met) goes up; served late (late: slow service)
//   goes down; a ship that left tired of waiting at the anchorage
//   (missed, after rules.json ships.maxAnchorWaitH) goes down a lot;
// - incidents (systems/maintenance.ts, the records with at = now): a
//   breakdown goes down a little, a work accident more.
// The fines of those (SLA penalty, accident fine) come with the same
// records, so they are not counted again. The points are in rules.json
// reputation. The value stays within 0..100. It moves the same in both
// modes; the offers come more often at a high reputation (contracts.ts).
//
// Career only (Sandbox cannot be lost, GDD 2.4):
// - bankrupt: the money is below 0 (no loans in the MVP, GDD 5.2.7);
// - low reputation: the first step below warnBelow sends a
//   reputationWarning, and every whole game month (calendar month) after
//   that a reminder; after loseAfterMonths months in a row the operating
//   license is revoked. Going back to warnBelow or more ends the streak.
// A lost game sends gameOver, pauses, and refuses every command
// (commands.ts). No random numbers here.
import type { GameOverReason, ReputationRules, RulesData } from '../../shared/types';
import { addGameMonths } from '../../shared/time';
import rulesJson from '../../data/rules.json';
import type { World } from '../world';

const rules: RulesData = rulesJson;
const R: ReputationRules = rules.reputation;

/** Keeps a reputation within 0..100. */
export function clampReputation(value: number): number {
  return Math.min(100, Math.max(0, value));
}

/** Reputation points of what was closed or happened in this step (gameTime now). */
export function reputationChange(w: World): number {
  let points = 0;
  const history = w.contracts.history;
  for (let i = history.length - 1; i >= 0 && history[i]!.closedAt === w.gameTime; i--) {
    const outcome = history[i]!.outcome;
    points +=
      outcome === 'met' ? R.contractMet : outcome === 'late' ? R.contractLate : R.contractMissed;
  }
  const incidents = w.incidents;
  for (let i = incidents.length - 1; i >= 0 && incidents[i]!.at === w.gameTime; i--) {
    points += incidents[i]!.kind === 'accident' ? R.accident : R.breakdown;
  }
  return points;
}

/** Career: gameTime the license is revoked if the reputation stays low; null while it is not low. */
export function licenseRevokeAt(w: World): number | null {
  if (w.mode !== 'career' || w.reputationLowSince === null) return null;
  return addGameMonths(w.reputationLowSince, R.loseAfterMonths, rules.startDate);
}

/** The Career game is lost: it stops here. */
export function loseGame(w: World, reason: GameOverReason): void {
  if (w.gameOver) return;
  w.gameOver = reason;
  w.speed = 0;
  w.events.push({ type: 'gameOver', reason });
}

/** One step: move the reputation, then (Career) the warnings and the lose rules. */
export function reputation(w: World): void {
  if (w.gameOver) return;
  const points = reputationChange(w);
  if (points !== 0) w.reputation = clampReputation(w.reputation + points);
  if (w.mode !== 'career') return;

  if (w.money < 0) {
    loseGame(w, 'bankrupt');
    return;
  }
  if (w.reputation >= R.warnBelow) {
    w.reputationLowSince = null;
    w.reputationWarnedMonths = 0;
    return;
  }
  if (w.reputationLowSince === null) {
    w.reputationLowSince = w.gameTime;
    w.reputationWarnedMonths = 0;
    w.events.push({ type: 'reputationWarning', value: w.reputation, monthsLow: 0 });
    return;
  }
  const months = w.reputationWarnedMonths + 1;
  if (w.gameTime < addGameMonths(w.reputationLowSince, months, rules.startDate)) return;
  w.reputationWarnedMonths = months;
  if (months >= R.loseAfterMonths) loseGame(w, 'reputation');
  else w.events.push({ type: 'reputationWarning', value: w.reputation, monthsLow: months });
}
