import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import toast from 'react-hot-toast';
import { socketUrl } from '../api.js';
import { syncClock } from './clock.js';

export function useRoom(code, token) {
  const socketRef = useRef(null);
  const [room, setRoom] = useState(null);
  const [connection, setConnection] = useState('Connecting');
  const [clock, setClock] = useState(null);
  const [messages, setMessages] = useState([]);
  const [typers, setTypers] = useState({});
  const [reactions, setReactions] = useState([]);
  const [devices, setDevices] = useState({});
  const [error, setError] = useState('');
  const [evicted, setEvicted] = useState('');
  const accept = useCallback((snapshot) => {
    if (snapshot?.code === code && Number.isFinite(snapshot.revision)) {
      setRoom((current) => current && current.code === code && current.revision > snapshot.revision ? current : snapshot);
    }
  }, [code]);

  useEffect(() => {
    if (!token) return;
    const socket = io(socketUrl, { auth: { token }, autoConnect: false });
    socketRef.current = socket;
    const timers = new Set();
    let disposed = false;
    let joined = false;
    let syncGeneration = 0;
    let syncing = false;
    setRoom(null);
    setMessages([]);
    setClock(null);
    setError('');
    setEvicted('');
    setDevices({});
    const delay = (fn, ms) => {
      const timer = setTimeout(() => { timers.delete(timer); fn(); }, ms);
      timers.add(timer);
    };
    async function refreshClock() {
      if (!socket.connected || syncing) return;
      syncing = true;
      const generation = ++syncGeneration;
      try {
        const result = await syncClock(socket);
        if (!disposed && socket.connected && generation === syncGeneration) setClock(result);
      } catch {
        if (!disposed && socket.connected) delay(() => void refreshClock(), 2500);
      } finally {
        if (generation === syncGeneration) syncing = false;
      }
    }
    socket.on('connect', async () => {
      joined = false;
      setError('');
      setConnection('Connecting');
      void refreshClock();
      try {
        const result = await socket.timeout(8000).emitWithAck('room:join', { code });
        if (disposed || !socket.connected) return;
        if (!result.success) throw new Error(result.error.message);
        accept(result.data);
        setMessages((current) => [...new Map([...result.data.messages, ...current].map((item) => [item._id, item])).values()].slice(-100));
        joined = true;
        setConnection('Connected');
      } catch (failure) {
        if (!disposed) { setConnection('Unavailable'); setError(failure.message); }
      }
    });
    socket.on('disconnect', () => {
      joined = false;
      syncGeneration += 1;
      syncing = false;
      setConnection('Offline');
      setClock(null);
    });
    socket.on('connect_error', (failure) => {
      setConnection('Offline');
      setError(failure.data?.message || 'Could not connect. Retrying…');
    });
    socket.on('room:snapshot', accept);
    socket.on('room:closed', () => setEvicted('This room has ended.'));
    socket.on('room:evicted', (event) => setEvicted(event.message));
    socket.on('chat:message', (message) => setMessages((current) => current.some((item) => item._id === message._id) ? current : [...current, message].slice(-100)));
    socket.on('chat:typing', ({ userId, name, typing }) => {
      const until = Date.now() + 3000;
      setTypers((current) => ({ ...current, [userId]: typing ? { name, until } : undefined }));
      delay(() => setTypers((current) => current[userId]?.until === until ? { ...current, [userId]: undefined } : current), 3000);
    });
    socket.on('reaction', ({ emoji }) => {
      const id = crypto.randomUUID();
      setReactions((current) => [...current, { emoji, id }].slice(-15));
      delay(() => setReactions((current) => current.filter((item) => item.id !== id)), 2000);
    });
    socket.on('client:drift', (device) => {
      setDevices((current) => ({ ...current, [device.socketId]: device }));
      delay(() => setDevices((current) => {
        if (current[device.socketId]?.at !== device.at) return current;
        const next = { ...current };
        delete next[device.socketId];
        return next;
      }), 15_000);
    });
    const periodic = setInterval(() => void refreshClock(), 30_000);
    const visible = () => {
      if (document.visibilityState !== 'visible') return;
      if (socket.connected && joined) void refreshClock();
      if (!socket.connected && !socket.active) socket.connect();
    };
    document.addEventListener('visibilitychange', visible);
    socket.connect();
    return () => {
      disposed = true;
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
      clearInterval(periodic);
      for (const timer of timers) clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [code, token, accept]);

  const send = useCallback(async (event, payload = {}, quiet = false) => {
    try {
      if (!socketRef.current?.connected) throw new Error('Room connection unavailable');
      const result = await socketRef.current.timeout(6500).emitWithAck(event, payload);
      if (!result.success) throw new Error(result.error.message);
      accept(result.data);
      return result.data;
    } catch (failure) {
      if (!quiet) toast.error(failure.message);
      throw failure;
    }
  }, [accept]);

  return { room, connection, clock, messages, typers, reactions, devices, error, evicted, send, accept };
}
