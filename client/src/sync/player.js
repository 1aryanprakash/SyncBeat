import { useCallback, useEffect, useRef, useState } from 'react';
import { trackTicket } from '../api.js';
import { correction, expectedPosition, seekable } from './driftLoop.js';

export function usePlayer({ playback, clock, connected, activeTrack, nextTrack, send }) {
  const audioRef = useRef(null);
  const preload = useRef(null);
  const latency = useRef(0);
  const pendingPlay = useRef(false);
  const output = useRef(null);
  const [volume, setVolume] = useState(() => {
    const stored = Number(localStorage.getItem('syncbeat-volume') ?? 0.8);
    return Number.isFinite(stored) ? Math.min(1, Math.max(0, stored)) : 0.8;
  });
  const [armed, setArmed] = useState(false);
  const [ticket, setTicket] = useState(null);
  const [renewals, setRenewals] = useState(0);
  const [status, setStatus] = useState('Waiting for audio');
  const [metrics, setMetrics] = useState({ driftMs: null, rate: 1, position: 0 });
  const trackId = activeTrack?._id;
  const duration = activeTrack?.durationMs || 0;
  const nextId = nextTrack?._id;
  const report = useRef(null);
  const scheduled = useRef();
  const needsSeek = useRef(true);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0.8;
    audio.muted = volume === 0;
    if (output.current) {
      audio.volume = 1;
      output.current.gain.gain.value = volume;
    }
    localStorage.setItem('syncbeat-volume', String(volume));
  }, [volume]);

  useEffect(() => () => {
    const graph = output.current;
    output.current = null;
    if (graph) void graph.context.close().catch(() => {});
  }, []);

  useEffect(() => {
    if (!trackId) { setTicket(null); setStatus('Waiting for audio'); return; }
    let cancelled = false;
    const cached = preload.current;
    if (cached?.trackId === trackId && cached.ticket?.expiresAt > performance.now() + 10_000) {
      setTicket({ ...cached.ticket, trackId });
      return;
    }
    setTicket(null);
    setStatus('Loading audio');
    trackTicket(trackId).then((result) => {
      if (!cancelled) setTicket({ ...result, trackId });
    }).catch((error) => { if (!cancelled) setStatus(error.message); });
    return () => { cancelled = true; };
  }, [trackId, renewals]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !ticket || ticket.trackId !== trackId) return;
    audio.src = ticket.url;
    audio.load();
    needsSeek.current = true;
    const expiryTimer = setTimeout(() => setRenewals((count) => count + 1), Math.max(1000, ticket.expiresAt - performance.now() - 5000));
    return () => {
      clearTimeout(expiryTimer);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    };
  }, [ticket, trackId]);

  const start = useCallback(async (audio) => {
    if (pendingPlay.current) return;
    pendingPlay.current = true;
    const started = performance.now();
    try {
      await audio.play();
      latency.current = Math.min(250, latency.current * 0.7 + (performance.now() - started) * 0.3);
      setStatus('Synchronized');
    } catch (error) {
      if (error.name === 'NotAllowedError') { setArmed(false); setStatus('Tap to start listening'); }
      else if (error.name !== 'AbortError') setStatus('Audio unavailable');
    } finally { pendingPlay.current = false; }
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    clearTimeout(scheduled.current);
    report.current = null;
    needsSeek.current = true;
    if (!(playback && clock && connected && trackId && ticket?.trackId === trackId)) {
      audio.pause();
      return;
    }
    function tick(force = false) {
      const now = clock.now();
      const position = expectedPosition(playback, duration, now);
      if (!playback.isPlaying || now < playback.updatedAtServer) {
        audio.pause();
        audio.playbackRate = 1;
        if (seekable(audio, position / 1000) && Math.abs(audio.currentTime * 1000 - position) > 30) audio.currentTime = position / 1000;
        setMetrics({ position, driftMs: null, rate: 1 });
        setStatus(playback.isPlaying ? 'Scheduled' : 'Paused');
        if (playback.isPlaying) {
          clearTimeout(scheduled.current);
          scheduled.current = setTimeout(() => tick(true), Math.max(8, playback.updatedAtServer - now));
        }
        return;
      }
      if (!armed) { setMetrics({ position, driftMs: null, rate: 1 }); setStatus('Tap to start listening'); return; }
      const driftMs = audio.currentTime * 1000 - position;
      const { seek, rate } = correction(driftMs);
      if (!audio.seeking && seekable(audio, position / 1000)) {
        if ((force || needsSeek.current || seek) && Math.abs(driftMs) > 30) {
          const compensated = Math.min(duration, position + (audio.paused ? latency.current : 0)) / 1000;
          audio.currentTime = seekable(audio, compensated) ? compensated : position / 1000;
          audio.playbackRate = 1;
        } else audio.playbackRate = rate;
        needsSeek.current = false;
        if (audio.paused && !audio.ended) void start(audio);
      }
      if (audio.readyState >= 3 && !audio.paused && !audio.seeking) {
        report.current = { driftMs, rate: audio.playbackRate, rttMs: clock.rttMs, offsetMs: clock.offsetMs, playId: playback.playId };
        setStatus('Synchronized');
        setMetrics({ position, driftMs, rate: audio.playbackRate });
      } else {
        report.current = null;
        setStatus('Buffering');
        setMetrics({ position, driftMs: null, rate: 1 });
      }
    }
    const recover = () => tick(true);
    const visible = () => {
      if (document.visibilityState !== 'visible') return;
      if (output.current?.context.state === 'suspended') void output.current.context.resume().catch(() => setArmed(false));
      recover();
    };
    const waiting = () => { needsSeek.current = true; report.current = null; setStatus('Buffering'); };
    audio.addEventListener('canplay', recover);
    audio.addEventListener('loadedmetadata', recover);
    audio.addEventListener('waiting', waiting);
    document.addEventListener('visibilitychange', visible);
    tick(true);
    const interval = setInterval(tick, 1000, false);
    const reporting = setInterval(() => {
      if (report.current) void send('client:drift', report.current, true).catch(() => {});
    }, 5000);
    return () => {
      clearTimeout(scheduled.current);
      clearInterval(interval);
      clearInterval(reporting);
      audio.removeEventListener('canplay', recover);
      audio.removeEventListener('loadedmetadata', recover);
      audio.removeEventListener('waiting', waiting);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [playback?.version, clock, connected, duration, trackId, ticket, armed, send, start]);

  useEffect(() => {
    if (!nextId || !playback?.isPlaying || !clock) return;
    let cancelled = false;
    const audio = new Audio();
    const previous = preload.current;
    if (previous?.trackId === nextId) return;
    const handle = setTimeout(async () => {
      try {
        const next = await trackTicket(nextId);
        if (cancelled) return;
        preload.current = { trackId: nextId, ticket: next };
        audio.preload = 'auto';
        audio.src = next.url;
        audio.load();
      } catch { /* Main playback gets its own ticket on advance. */ }
    }, Math.max(0, duration - expectedPosition(playback, duration, clock.now()) - 15_000));
    return () => {
      cancelled = true;
      clearTimeout(handle);
      audio.removeAttribute('src');
      audio.load();
    };
  }, [nextId, playback?.version, clock, duration]);

  async function unlock() {
    const audio = audioRef.current;
    if (!audio || !ticket) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (Context && !output.current) {
      try {
        const context = new Context();
        const gain = context.createGain();
        gain.gain.value = volume;
        context.createMediaElementSource(audio).connect(gain).connect(context.destination);
        output.current = { context, gain };
        audio.volume = 1;
      } catch { /* Keep normal HTML audio output if Web Audio is unavailable. */ }
    }
    const muted = audio.muted;
    audio.muted = true;
    try {
      await Promise.all([audio.play(), output.current?.context.resume()]);
      audio.pause();
      needsSeek.current = true;
      setArmed(true);
    } catch {
      setArmed(false);
    } finally { audio.muted = muted; }
  }

  return {
    audioRef, volume, setVolume, metrics, status, unlock,
    canUnlock: Boolean(ticket && !armed),
    reload: () => setRenewals((current) => current + 1),
    onError: () => { setStatus('Audio failed to load'); report.current = null; },
  };
}
