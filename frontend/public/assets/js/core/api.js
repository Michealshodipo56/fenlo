import { toast } from './toast.js';
import { API_BASE } from './config.js';
import { accountAccessToken } from './auth.js';
import { state } from './state.js';

function apiUrl(path) {
  const base = API_BASE || window.__FENLO_API_URL__ || '';
  return `${base}${path}`;
}

async function authHeaders(extra = {}) {
  return {
    ...extra,
    Authorization: `Bearer ${await accountAccessToken()}`,
  };
}

async function request(path, opts = {}, guest = false) {
  const res = await fetch(apiUrl(path), {
    ...opts,
    credentials: 'omit',
    headers: {
      ...(guest ? {} : await authHeaders()),
      ...(opts.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...opts.headers,
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const API = {
  async getUsage() {
    return state.user ? request('/api/usage') : request('/api/guest/usage', {}, true);
  },

  async getSubmissions() {
    return state.user ? request('/api/submissions') : { submissions: state.submissions };
  },

  async getSubmission(id) {
    return state.user ? request(`/api/submissions/${encodeURIComponent(id)}`) : { submission: state.submissions.find(s => s.id === id) || null };
  },

  async generate({ text, mode, fileText, fileName }) {
    const guest = !state.user;
    return request(guest ? '/api/guest/generate' : '/api/generate', {
      method: 'POST',
      body: JSON.stringify({ text, mode, fileText, fileName }),
    }, guest);
  },

  async regenerate(id) {
    if (!state.user) {
      const sub = state.submissions.find(s=>s.id===id);
      if (!sub) throw new Error('Guest result is no longer available.');
      const generated = await API.generate({text:sub.input,mode:sub.mode,fileName:sub.fileName});
      return {...generated,submission:{...generated.submission,id}};
    }
    return request(`/api/submissions/${encodeURIComponent(id)}/regenerate`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async setPlan(plan) {
    return request('/api/usage/plan', {
      method: 'POST',
      body: JSON.stringify({ plan }),
    });
  },

  async parseFile(file) {
    const fd = new FormData();
    fd.append('file', file);
    const guest = !state.user;
    return request(guest ? '/api/guest/parse' : '/api/parse', { method: 'POST', body: fd }, guest);
  },

  async exportResult({ content, title, format }) {
    const guest = !state.user;
    const res = await fetch(apiUrl(guest ? '/api/guest/export' : '/api/export'), {
      method: 'POST',
      credentials: 'omit',
      headers: guest ? { 'Content-Type': 'application/json' } : await authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ content, title, format }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Export failed');
    }
    return res.blob();
  },
};

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  toast('Download started.', 'ok');
}

export function applyUsage(usage) {
  if (!usage) return;
  window.dispatchEvent(new CustomEvent('fenlo:usage', { detail: usage }));
}
