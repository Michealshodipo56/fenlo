// Guest output stays in this tab, not in the account database. Never persist
// account results in guest storage; a login/logout switches separate lists.
const GUEST_STORAGE = 'fenlo.guest.session.v1';
function guestSubmissions() {
  try {
    const list = JSON.parse(sessionStorage.getItem(GUEST_STORAGE) || '[]');
    return Array.isArray(list) ? list.filter(s=>s && typeof s.id==='string' && typeof s.output==='string').slice(0,20) : [];
  } catch { return []; }
}
function saveGuest() {
  if (state.user) return;
  try { sessionStorage.setItem(GUEST_STORAGE,JSON.stringify(state.submissions.slice(0,20))); } catch {}
}

export const state = {
  user: null,
  submissions: guestSubmissions(),
  usageCount: 0,
  usageLimit: 10,
  plan: 'free',
  usageLoaded: false,
};

export function setUser(user) {
  if (state.user?.id !== user?.id) {
    state.submissions = user ? [] : guestSubmissions();
    state.usageCount = 0;
    state.usageLimit = 10;
    state.plan = 'free';
    state.usageLoaded = false;
  }
  state.user = user;
  window.dispatchEvent(new CustomEvent('fenlo:state-changed'));
}

export function setUsage(usage) {
  const { count, limit, plan } = usage || {};
  state.usageCount = count ?? 0;
  state.usageLimit = limit ?? 10;
  state.plan = plan ?? 'free';
  state.usageLoaded = Boolean(usage);
  window.dispatchEvent(new CustomEvent('fenlo:state-changed'));
}

export function setSubmissions(list) {
  state.submissions = Array.isArray(list) ? list : [];
}

export function getSubmission(id) {
  return state.submissions.find((s) => s.id === id) || null;
}

export function upsertSubmission(sub) {
  const idx = state.submissions.findIndex((s) => s.id === sub.id);
  if (idx >= 0) state.submissions[idx] = sub;
  else state.submissions.unshift(sub);
  saveGuest();
}

export function canSubmit() {
  if (state.plan === 'pro') return true;
  if (!state.usageLoaded) return true;
  return state.usageCount < state.usageLimit;
}

export function remainingSubmissions() {
  if (state.plan === 'pro') return Infinity;
  return Math.max(0, state.usageLimit - state.usageCount);
}
