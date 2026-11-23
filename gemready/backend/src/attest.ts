// Apple App Attest: proves a request came from a genuine copy of the GemReady
// iPhone app on a real device (not a script, emulator or modified app).
//
// Flow (see ios/plugins/AppAttestPlugin.swift):
//   1. app: GET /api/attest/challenge
//   2. app: DCAppAttestService generates a key and attests it with the challenge
//   3. app: POST /api/attest/register {keyId, attestation, challenge}  (signed in)
//   4. later requests carry X-App-Assertion: a signature over the exact request
//      body, checked here against the registered key. Apple's counter only goes
//      up, so an old signature can't be replayed.
//
// Off unless APPLE_TEAM_ID and APP_BUNDLE_ID are set.
import { randomBytes } from "node:crypto";
import { verifyAttestation, verifyAssertion } from "node-app-attest";

export type AttestKey = { keyId: string; publicKey: string; signCount: number };

export const attestConfig = () => {
  const teamIdentifier = process.env.APPLE_TEAM_ID || "";
  const bundleIdentifier = process.env.APP_BUNDLE_ID || "";
  return teamIdentifier && bundleIdentifier
    ? { teamIdentifier, bundleIdentifier, allowDevelopmentEnvironment: process.env.APP_ATTEST_DEV === "1" }
    : null;
};

// One-time challenges, 5 minutes. In memory: fine for one server instance.
const challenges = new Map<string, number>();
export function newChallenge() {
  const now = Date.now();
  if (challenges.size > 20_000) for (const [k, t] of challenges) if (t < now) challenges.delete(k);
  const c = randomBytes(24).toString("base64url");
  challenges.set(c, now + 5 * 60 * 1000);
  return c;
}
export function useChallenge(c: unknown) {
  if (typeof c !== "string") return false;
  const t = challenges.get(c);
  challenges.delete(c);
  return !!t && t > Date.now();
}

export function verifyKey(keyId: string, attestationB64: string, challenge: string): AttestKey | null {
  const cfg = attestConfig();
  if (!cfg) return null;
  try {
    const { publicKey } = verifyAttestation({ ...cfg, attestation: Buffer.from(attestationB64, "base64"), challenge, keyId });
    return { keyId, publicKey, signCount: 0 };
  } catch {
    return null;
  }
}

/** Returns the new sign count if the assertion signs `payload` with `key`, else null. */
export function checkAssertion(key: AttestKey | null | undefined, assertionB64: unknown, payload: Buffer | string): number | null {
  const cfg = attestConfig();
  if (!cfg || !key || typeof assertionB64 !== "string" || assertionB64.length > 4000) return null;
  try {
    const { signCount } = verifyAssertion({
      assertion: Buffer.from(assertionB64, "base64"), payload,
      publicKey: key.publicKey, bundleIdentifier: cfg.bundleIdentifier, teamIdentifier: cfg.teamIdentifier, signCount: key.signCount,
    });
    return signCount;
  } catch {
    return null;
  }
}
