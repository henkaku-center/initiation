// ABOUTME: 急なスクロールでも文字の拡大過程が飛ばないよう表示の進み幅を制限する。
// ABOUTME: ゆっくりしたスクロールでは目標位置へそのまま追従する。
function advanceZoom(current, target, elapsedMs, durationMs) {
  const distance = target - current;
  const step = Math.max(0, elapsedMs) / durationMs;
  if (Math.abs(distance) <= step) return target;
  return current + Math.sign(distance) * step;
}

function zoomAmountForProgress(progress, fastPreview = false) {
  if (progress <= 0) return 0;
  const original = (progress - .18) / .8;
  const blackoutStart = .55;
  if (progress >= blackoutStart) return Math.min(1, original);

  // Cancel the old offset at zero. The cubic makes the correction and
  // its first two derivatives vanish at blackout. (1 + t) lifts the initial slope.
  const t = progress / blackoutStart;
  // The preview raises the initial slope while keeping the same cubic join.
  const weight = fastPreview ? 1 + 6 * t + 6 * t * t : 1 + t;
  return original + (.18 / .8) * (1 - t) ** 3 * weight;
}

if (typeof module !== 'undefined') module.exports = { advanceZoom, zoomAmountForProgress };
