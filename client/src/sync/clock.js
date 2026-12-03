export function selectClock(samples) {
  const fastest = [...samples].sort((a, b) => a.rtt - b.rtt).slice(0, 3);
  if (fastest.length < 3) throw new Error('Too few valid clock samples');
  const offsetMs = [...fastest].sort((a, b) => a.offset - b.offset)[1].offset;
  return { offsetMs, rttMs: fastest[1].rtt };
}

export async function syncClock(socket) {
  const samples = [];
  for (let index = 0; index < 6; index += 1) {
    if (!socket.connected) throw new Error('Disconnected');
    const t0 = Date.now();
    const start = performance.now();
    const result = await socket.timeout(1800).emitWithAck('time:ping', { t0 }).catch(() => null);
    const rtt = performance.now() - start;
    if (result?.success && result.data.t0 === t0) {
      samples.push({ rtt, offset: result.data.serverNow - (t0 + rtt / 2) });
    }
  }
  const clock = selectClock(samples);
  const serverAtSample = Date.now() + clock.offsetMs;
  const monotonicAtSample = performance.now();
  return { ...clock, now: () => serverAtSample + performance.now() - monotonicAtSample };
}
