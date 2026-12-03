import axios from 'axios';
import { create } from 'zustand';

const url = (import.meta.env.VITE_API_URL || '/api/v1').replace(/\/$/, '');
export const api = axios.create({ baseURL: url });
export const mediaUrl = (path) => url + path;
export const socketUrl = import.meta.env.VITE_SOCKET_URL || window.location.origin;
const storageKey = 'syncbeat-session';

export const useSession = create((set) => ({
  token: localStorage.getItem(storageKey),
  user: null,
  checking: Boolean(localStorage.getItem(storageKey)),
  save: ({ token, user }) => {
    localStorage.setItem(storageKey, token);
    set({ token, user, checking: false });
  },
  clear: () => {
    localStorage.removeItem(storageKey);
    set({ token: null, user: null, checking: false });
  },
}));

api.interceptors.request.use((request) => {
  const token = useSession.getState().token;
  if (token) request.headers.Authorization = 'Bearer ' + token;
  return request;
});
api.interceptors.response.use((response) => response.data.data, (error) => {
  if (error.response?.data?.error?.code === 'UNAUTHENTICATED' && useSession.getState().token) useSession.getState().clear();
  return Promise.reject(new Error(error.response?.data?.error?.message || error.message || 'Connection failed'));
});

export async function restoreSession(signal) {
  if (!useSession.getState().token) return;
  try {
    const user = await api.get('/auth/me', { signal });
    useSession.setState({ user, checking: false });
  } catch {
    if (!signal?.aborted) useSession.setState({ checking: false });
  }
}

export async function trackTicket(trackId) {
  const data = await api.get('/tracks/' + trackId + '/ticket');
  return { url: mediaUrl(data.path), expiresAt: performance.now() + data.expiresInMs };
}
