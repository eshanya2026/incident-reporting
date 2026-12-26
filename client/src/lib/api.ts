import axios from 'axios';

export const api = axios.create({
  baseURL: '/api/v1',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('accessToken');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response.data,
  async (error) => {
    // A 401 from the login / refresh calls themselves means bad credentials or an expired session:
    // show the server's message instead of trying to refresh and reloading the page.
    const isAuthCall = /\/auth\/(login|refresh)/.test(error.config?.url || '');
    if (error.response?.status === 401 && !error.config._retry && !isAuthCall) {
      error.config._retry = true;
      let refreshed = false;
      try {
        const res = await axios.post('/api/v1/auth/refresh', {}, { withCredentials: true });
        if (res.data?.data?.accessToken) {
          localStorage.setItem('accessToken', res.data.data.accessToken);
          error.config.headers.Authorization = `Bearer ${res.data.data.accessToken}`;
          refreshed = true;
        }
      } catch (refreshErr) {
        localStorage.removeItem('accessToken');
        localStorage.removeItem('user');
        window.location.href = '/login';
      }
      // Outside the try: if the repeated request fails for its own reasons, that is not a lost session
      if (refreshed) return api(error.config);
    }
    // An account that still has to complete its first-login details can only use that screen
    if (error.response?.data?.error?.code === 'PROFILE_INCOMPLETE' && window.location.pathname !== '/complete-profile') {
      window.location.href = '/complete-profile';
    }
    // Prefer the server's own message; fall back to a readable one rather than axios's
    // "Request failed with status code ..."
    const serverError = error.response?.data?.error;
    if (serverError?.message) return Promise.reject(serverError);
    const status = error.response?.status;
    const fallback =
      status === 401 && isAuthCall
        ? 'Invalid username or password'
        : status === 429
          ? 'Too many attempts. Please wait a few minutes and try again.'
          : error.response?.data?.message || error.message;
    return Promise.reject({ ...(serverError || {}), message: fallback, status });
  }
);
