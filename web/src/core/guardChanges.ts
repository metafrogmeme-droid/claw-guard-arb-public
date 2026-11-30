// SPDX-License-Identifier: MIT
// Plain before -> after summaries for the Guard page's writes, shown before the owner signs.
export type PauseAction = "pause" | "unpause";

const stateText = (paused: boolean) => (paused ? "paused" : "running");

export function pauseSummary(action: PauseAction, pausedNow: boolean): string {
  const after = action === "pause";
  const change = `Now: ${stateText(pausedNow)}. After: ${stateText(after)}.`;
  return action === "pause"
    ? `Pause the guard. ${change} While paused, every proposal from the agent gets "Blocked by your rule: agent is paused". Only the owner can unpause.`
    : `Unpause the guard. ${change} The agent's proposals are checked against your rules again.`;
}
