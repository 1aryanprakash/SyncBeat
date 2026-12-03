export function expectedPosition(state, durationMs, serverNow) {
  const elapsed = state.isPlaying ? Math.max(0, serverNow - state.updatedAtServer) : 0;
  return Math.min(durationMs, Math.max(0, state.positionMs + elapsed));
}

export function correction(driftMs) {
  const magnitude = Math.abs(driftMs);
  if (magnitude > 500) return { seek: true, rate: 1 };
  if (magnitude > 60) return { seek: false, rate: driftMs > 0 ? 0.97 : 1.03 };
  return { seek: false, rate: 1 };
}

export function seekable(audio, time) {
  if (audio.readyState < 1) return false;
  for (let index = 0; index < audio.seekable.length; index += 1) {
    if (audio.seekable.start(index) <= time && time <= audio.seekable.end(index)) return true;
  }
  return false;
}
