// App Attest in the iPhone app (ios/plugins/AppAttestPlugin.swift). On the web
// and on devices without App Attest these all quietly do nothing, and the
// server treats the request as unverified.
import { settings, saveSettings } from "./state.js";

const plugin = () => window.Capacitor?.Plugins?.AppAttest ?? null;

/** Register this install's key once (needs a sign-in token). Returns the keyId or null. */
export async function ensureAttested({ base, token, enabled }) {
  const p = plugin();
  if (!p || !enabled || !token) return null;
  const s = settings();
  if (s.attestKeyId && s.attestFor === token) return s.attestKeyId;
  try {
    if (!(await p.isSupported()).supported) return null;
    const { challenge } = await (await fetch(base + "/attest/challenge")).json();
    const { keyId, attestation } = await p.attest({ challenge });
    const r = await fetch(base + "/attest/register", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ keyId, attestation, challenge }),
    });
    if (!r.ok) return null;
    saveSettings({ attestKeyId: keyId, attestFor: token });
    return keyId;
  } catch {
    return null;
  }
}

/** Signature over the exact body string, for the X-App-Assertion header. */
export async function signBody(keyId, body) {
  const p = plugin();
  if (!p || !keyId) return null;
  try { return (await p.sign({ keyId, payload: body })).assertion; } catch { return null; }
}
