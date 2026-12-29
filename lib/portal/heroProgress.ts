// Measure the sticky panel itself so mobile browser chrome does not change the denominator.
export function heroProgress(top: number, height: number, panelHeight: number) {
  const travel = height - panelHeight;
  return travel > 0 ? Math.max(0, Math.min(1, -top / travel)) : 0;
}

// Only the artwork waits. Never delay a jump to the content below the hero.
export function heroDisplayProgress(progress: number, sinceAssemblyMs: number, displayed: number) {
  if (progress >= 1) return 1;
  const holdUntil = 420;
  // Cover at most one full zoom per second until the display catches up.
  return Math.min(progress, displayed + .05, Math.max(0, sinceAssemblyMs - holdUntil) / 1000);
}
