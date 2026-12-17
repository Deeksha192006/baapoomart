import { io } from 'socket.io-client';
import { getAccessToken } from '../services/api';

let socket = null;
let lastToken = null;

function resolveSocketBaseUrl() {
  const apiUrl = import.meta.env.VITE_API_URL || '';
  if (apiUrl && /^https?:\/\//i.test(apiUrl)) {
    return apiUrl.replace(/\/api\/?$/, '');
  }
  return window.location.origin;
}

/**
 * Returns a shared authenticated Socket.IO client instance for the active session.
 * Automatically reconnects if the access token rotates across logins.
 */
export function getSocketClient() {
  const token = getAccessToken();
  if (!token) {
    disconnectSocketClient();
    return null;
  }

  if (socket && lastToken === token) {
    return socket;
  }

  if (socket) {
    socket.disconnect();
    socket = null;
  }

  lastToken = token;
  socket = io(resolveSocketBaseUrl(), {
    path: '/socket.io',
    auth: { token },
    withCredentials: true,
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1500,
    reconnectionDelayMax: 15000,
  });

  return socket;
}

export function disconnectSocketClient() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
  lastToken = null;
}

export function subscribeSocketEvent(eventName, handler) {
  const client = getSocketClient();
  if (!client || typeof handler !== 'function') return () => {};
  client.on(eventName, handler);
  return () => {
    client.off(eventName, handler);
  };
}
