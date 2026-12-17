import axios from 'axios';

const API_BASE_URL = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
});

let accessToken = localStorage.getItem('fk_access_token') || null;
let refreshPromise = null;

export const setAccessToken = (token) => {
  accessToken = token;
  if (token) {
    localStorage.setItem('fk_access_token', token);
  } else {
    localStorage.removeItem('fk_access_token');
  }
};

export const getAccessToken = () => accessToken;

// Request interceptor to inject Bearer token
api.interceptors.request.use(
  (config) => {
    if (accessToken) {
      config.headers.Authorization = `Bearer ${accessToken}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor to handle single-flight token refresh on 401 and transient GET retry
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    if (!originalRequest) return Promise.reject(error);

    const isIdempotentGet = (originalRequest.method || '').toLowerCase() === 'get';
    const isTransient = !error.response || [502, 503, 504].includes(error.response.status);
    if (isIdempotentGet && isTransient && !originalRequest._transientRetried) {
      originalRequest._transientRetried = true;
      await new Promise((r) => setTimeout(r, 350));
      return api(originalRequest);
    }

    if (
      error.response &&
      error.response.status === 401 &&
      !originalRequest._retry &&
      Boolean(getAccessToken()) &&
      !originalRequest.url?.includes('/auth/login') &&
      !originalRequest.url?.includes('/auth/refresh-token')
    ) {
      originalRequest._retry = true;

      try {
        if (!refreshPromise) {
          refreshPromise = axios
            .post(`${API_BASE_URL}/auth/refresh-token`, {}, { withCredentials: true, timeout: 15000 })
            .then((res) => {
              const newAccessToken = res.data?.data?.accessToken || res.data?.accessToken;
              if (newAccessToken) {
                setAccessToken(newAccessToken);
                return newAccessToken;
              }
              return null;
            })
            .finally(() => {
              refreshPromise = null;
            });
        }

        const newAccessToken = await refreshPromise;
        if (newAccessToken) {
          originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
          return api(originalRequest);
        }
      } catch (refreshErr) {
        setAccessToken(null);
        window.dispatchEvent(new Event('fk_auth_logout'));
        return Promise.reject(refreshErr);
      }
    }

    return Promise.reject(error);
  }
);

export const downloadAuthorizedFile = async (endpoint, filename = 'document.pdf', mimeType = 'application/pdf') => {
  const res = await api.get(endpoint, { responseType: 'blob' });
  const blob = new Blob([res.data], { type: mimeType });
  const fileUrl = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = fileUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    window.URL.revokeObjectURL(fileUrl);
    a.remove();
  }, 150);
};

export default api;
