// Talks to the GemReady backend. Same origin on the web; Capacitor builds set
// window.GEMREADY_API (see capacitor.config.json / index.html).

import { settings, saveSettings } from "./state.js";
import { ensureAttested, signBody } from "./attest.js";

const BASE = (window.GEMREADY_API || "") + "/api";
export const VERSION = "1.0.0";

export class Offline extends Error {}

async function call(path, { method = "GET", body, auth = false, sign = false, renew = false, retried = false } = {}) {
  const headers = { "content-type": "application/json" };
  const payload = body ? JSON.stringify(body) : undefined;
  if (auth) {
    const token = await ensureToken();
    if (token) headers.authorization = `Bearer ${token}`;
    // iPhone app: sign the exact body so the server knows it's a genuine copy.
    if (token && sign && payload) {
      const keyId = await ensureAttested({ base: BASE, token, enabled: !!(await config()).appAttest });
      const assertion = await signBody(keyId, payload);
      if (assertion) headers["x-app-assertion"] = assertion;
    }
  }
  let r;
  try {
    r = await fetch(BASE + path, { method, headers, body: payload });
  } catch {
    throw new Offline("offline");
  }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && auth && renew && !retried) {
    // Stored sign-in no longer exists (data deleted or server reset): get a new one once.
    saveSettings({ token: null });
    saveSettings({ attestKeyId: null, attestFor: null });
    return call(path, { method, body, auth, sign, renew, retried: true });
  }
  if (!r.ok) {
    const e = new Error(data.error || `Request failed (${r.status})`);
    e.status = r.status;
    throw e;
  }
  return data;
}

/** Anonymous sign-in: a random token, nothing else. */
export async function ensureToken() {
  const s = settings();
  if (s.token) return s.token;
  if (s.under13) return null; // COPPA: never create a persistent identifier
  try {
    const r = await fetch(BASE + "/anon", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ under13: !!s.under13 }) });
    if (!r.ok) return null;
    const { token } = await r.json();
    saveSettings({ token });
    return token;
  } catch {
    return null;
  }
}

let configCache = null;
export async function config() {
  if (configCache) return configCache;
  try { configCache = await call("/config"); } catch { configCache = { modelEnabled: false, offline: true }; }
  return configCache;
}
let manifestCache = null;
export async function manifest() {
  if (manifestCache) return manifestCache;
  try { manifestCache = await call("/model/manifest"); } catch { manifestCache = { enabled: false }; }
  return manifestCache;
}

export const api = {
  search: (q) => call(`/search?q=${encodeURIComponent(q)}`),
  card: (id) => call(`/card/${encodeURIComponent(id)}`),
  match: (payload) => call("/match", { method: "POST", body: payload }),
  outcomes: (id, grader, { shippingIn = 0, minNet = 0 } = {}) =>
    call(`/outcomes/${encodeURIComponent(id)}?grader=${grader}&shippingIn=${shippingIn}&minNet=${minNet}`),
  compare: (id, { shippingIn = 0, minNet = 0 } = {}) => call(`/compare/${encodeURIComponent(id)}?shippingIn=${shippingIn}&minNet=${minNet}`),
  fees: () => call("/fees"),
  accuracy: () => call("/accuracy"),
  turnaround: () => call("/turnaround"),
  psaCert: (cert) => call(`/psa-cert/${encodeURIComponent(cert)}`),
  slabResult: (r) => call("/slab-results", { method: "POST", body: r, auth: true, sign: true, renew: true }),
  feedback: (f) => call("/feedback", { method: "POST", body: { ...f, version: VERSION } }),
  helpful: (screen, yes) => call("/helpful", { method: "POST", body: { screen, yes } }),
  training: (t) => call("/training", { method: "POST", body: t, auth: true }),
  setAlert: (cardId) => call(`/alerts/${encodeURIComponent(cardId)}`, { method: "PUT", auth: true }),
  clearAlert: (cardId) => call(`/alerts/${encodeURIComponent(cardId)}`, { method: "DELETE", auth: true }),
  setPush: (subscription) => call("/push", { method: "POST", body: { subscription }, auth: true }),
  setUnder13: (under13) => call("/me", { method: "PATCH", body: { under13 }, auth: true }),
  deleteMe: () => call("/me", { method: "DELETE", auth: true }),
};
