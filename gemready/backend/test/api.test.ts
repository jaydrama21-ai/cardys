import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";
import { FileStore } from "../src/store.js";
import { accuracyStats } from "../src/accuracy.js";
import { compsFromPriceCharting } from "../src/prices.js";
import { hintsFromText, matchCatalog } from "../src/catalog/match.js";

const dir = mkdtempSync(join(tmpdir(), "gemready-"));
process.env.TRAINING_DIR = join(dir, "training");
const storePath = join(dir, "store.json");
const store = new FileStore(storePath);
let base = "";
let server: any;

before(async () => {
  await store.init();
  server = createApp(store).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(() => server.close());

const jpegOf = (body: Buffer) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), body, Buffer.from([0xff, 0xd9])]);
const j = async (path: string, init: RequestInit = {}) => {
  const r = await fetch(base + path, { ...init, headers: { "content-type": "application/json", ...(init.headers || {}) } });
  return { status: r.status, body: await r.json() };
};

test("health and config", async () => {
  const h = await j("/health");
  assert.equal(h.body.ok, true);
  const c = await j("/config");
  assert.equal(c.body.modelEnabled, false); // odds stay off until the gate passes
  assert.equal(c.body.sampleData, true);
});

test("match reads name and number from OCR text", async () => {
  const hints = hintsFromText("Umbreon ex\nHP 280\n161/131 SIR");
  assert.equal(hints.number, "161/131");
  assert.equal(hints.name, "Umbreon ex");
  assert.equal(matchCatalog(hints).id, "pre-umbreon-ex-sir");
  const r = await j("/match", { method: "POST", body: JSON.stringify({ text: "Charizard ex\n199/165" }) });
  assert.equal(r.body.id, "mew-charizard-ex-sir");
});

test("outcomes: real fee math, tier choice and the 3-sale rule", async () => {
  const r = await j("/outcomes/pre-umbreon-ex-sir?grader=PSA");
  assert.equal(r.status, 200);
  const o = r.body;
  assert.equal(o.raw, 1350);
  // Top PSA comp = 1350 × 3.2 = 4320 → cheapest open PSA tier covering $4,320.
  assert.equal(o.tier.id, "psa-super-express");
  const ten = o.rows.find((x: any) => x.grade === "10");
  // (4320 − fee(4320)) − 349 − (1350 − fee(1350))
  const fee = (v: number) => Math.round((v * 0.1325 + 0.4) * 100) / 100;
  const expected = Math.round(((4320 - fee(4320) - 349) - (1350 - fee(1350))) * 100) / 100;
  assert.equal(ten.net, expected);
  const seven = o.rows.find((x: any) => x.grade === "≤7");
  assert.equal(seven.reason, "TOO_FEW_SALES");
  assert.ok(o.feesAsOf);
});

test("compare covers all four graders", async () => {
  const r = await j("/compare/ssp-milotic-ex-sir");
  assert.deepEqual(r.body.graders.map((g: any) => g.grader), ["PSA", "BGS", "CGC", "TAG"]);
});

test("anonymous sign-in, alerts, and Delete My Data", async () => {
  const a = await j("/anon", { method: "POST", body: JSON.stringify({ under13: false }) });
  const auth = { authorization: `Bearer ${a.body.token}` };
  const put = await j("/alerts/pre-espeon-ex-sir", { method: "PUT", headers: auth });
  assert.equal(put.body.below, 168);
  assert.equal(put.body.above, 252);
  assert.equal((await j("/alerts", { headers: auth })).body.length, 1);
  assert.equal((await j("/me", { method: "DELETE", headers: auth })).body.ok, true);
  assert.equal((await j("/me", { headers: auth })).status, 401);
  const saved = JSON.parse(readFileSync(storePath, "utf8"));
  assert.equal(saved.alerts.length, 0);
  // The raw token is never stored.
  assert.ok(!readFileSync(storePath, "utf8").includes(a.body.token));
});

test("under-13 accounts can't set alerts or upload photos", async () => {
  const a = await j("/anon", { method: "POST", body: JSON.stringify({ under13: true }) });
  const auth = { authorization: `Bearer ${a.body.token}` };
  assert.equal((await j("/alerts/pre-espeon-ex-sir", { method: "PUT", headers: auth })).status, 403);
  const jpeg = jpegOf(Buffer.alloc(2000, 1)).toString("base64");
  assert.equal((await j("/training", { method: "POST", headers: auth, body: JSON.stringify({ image: jpeg, grader: "PSA", grade: "9" }) })).status, 403);
});

test("training upload accepts a clean JPEG crop and rejects EXIF", async () => {
  const a = await j("/anon", { method: "POST", body: JSON.stringify({ under13: false }) });
  const auth = { authorization: `Bearer ${a.body.token}` };
  const clean = jpegOf(Buffer.alloc(2000, 1)).toString("base64");
  assert.equal((await j("/training", { method: "POST", headers: auth, body: JSON.stringify({ image: clean, grader: "PSA", grade: "9", side: "front", slot: "full" }) })).status, 200);
  const exif = jpegOf(Buffer.concat([Buffer.from("Exif"), Buffer.alloc(2000, 1)])).toString("base64");
  assert.equal((await j("/training", { method: "POST", headers: auth, body: JSON.stringify({ image: exif, grader: "PSA", grade: "9" }) })).status, 400);
});

test("slab results store no user link and validate grades", async () => {
  const bad = await j("/slab-results", { method: "POST", body: JSON.stringify({ grader: "XYZ", grade: "11" }) });
  assert.equal(bad.status, 400);
  const ok = await j("/slab-results", {
    method: "POST",
    body: JSON.stringify({ grader: "PSA", grade: "9", estimate: { mostLikely: "9", centeringCap: "10" }, sentOn: "2026-10-01", returnedOn: "2026-10-30", email: "me@x.com" }),
  });
  assert.equal(ok.status, 200);
  const saved = JSON.parse(readFileSync(storePath, "utf8")).slabResults.at(-1);
  assert.equal(saved.email, undefined);
  assert.deepEqual(Object.keys(saved).sort(), ["cardId", "day", "estimate", "features", "grade", "grader", "holo", "modelVersion", "returnedOn", "sentOn", "soldFor", "tier", "certVerified", "attested"].sort());
});

test("accuracy waits for 30 results, then reports within-one and misses", async () => {
  const mk = (est: string, act: string, grader = "PSA") => ({ day: "2026-11-01", grader, grade: act, tier: null, cardId: null, holo: false, estimate: { mostLikely: est, probs: null, centeringCap: null }, features: null, sentOn: null, returnedOn: null, soldFor: null, modelVersion: "t" });
  assert.equal(accuracyStats([mk("9", "9")]).enough, false);
  const rows = [...Array(20)].map(() => mk("9", "9")).concat([...Array(8)].map(() => mk("10", "9")), [mk("9", "7"), mk("8", "9")]);
  const s: any = accuracyStats(rows);
  assert.equal(s.enough, true);
  assert.equal(s.count, 30);
  assert.equal(Math.round(s.exact * 100), 67);
  assert.equal(Math.round(s.within1 * 100), 97);
  assert.equal(Math.round(s.tooHigh * 100), 90);
  assert.equal(s.byGrader.PSA.n, 30);
  assert.equal(s.byGrader.BGS.within1, null);
});

test("PriceCharting cents map onto each grader's ladder", () => {
  const c = compsFromPriceCharting({ "manual-only-price": 123456, "graded-price": 50000, "new-price": 30000, "bgs-10-price": 400000, "condition-17-price": 99900 });
  assert.equal(c.PSA["10"].value, 1234.56);
  assert.equal(c.PSA["9"].value, 500);
  assert.equal(c.PSA["8"].value, 300);
  assert.equal(c.BGS["10"].value, 4000);
  assert.equal(c.CGC["10"].value, 999);
  assert.equal(c.PSA["10"].sales, null);
});

// ---------------------------------------------------------------- security
test("security headers: CSP, no framing, no inline scripts", async () => {
  const r = await fetch(base + "/health");
  const csp = r.headers.get("content-security-policy") ?? "";
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.equal(r.headers.get("x-powered-by"), null);
});

test("CORS: the app's native shell is allowed, other websites are not", async () => {
  const evil = await fetch(base + "/health", { headers: { origin: "https://evil.example" } });
  assert.equal(evil.headers.get("access-control-allow-origin"), null);
  const app = await fetch(base + "/health", { headers: { origin: "capacitor://localhost" } });
  assert.equal(app.headers.get("access-control-allow-origin"), "capacitor://localhost");
});

test("admin export: wrong or missing token looks like a missing page", async () => {
  process.env.ADMIN_TOKEN = "a".repeat(40);
  assert.equal((await j("/admin/slab-results")).status, 404);
  assert.equal((await j("/admin/slab-results", { headers: { authorization: "Bearer " + "b".repeat(40) } })).status, 404);
  assert.equal((await j("/admin/slab-results", { headers: { authorization: "Bearer " + "a".repeat(40) } })).status, 200);
  delete process.env.ADMIN_TOKEN;
});

test("push: only real browser push services are accepted (no aiming the server at internal URLs)", async () => {
  const a = await j("/anon", { method: "POST", body: JSON.stringify({}) });
  const auth = { authorization: `Bearer ${a.body.token}` };
  const keys = { p256dh: "x", auth: "y" };
  for (const endpoint of ["https://169.254.169.254/latest/meta-data", "https://localhost/x", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.example/x", "https://fcm.googleapis.com:8443/x"]) {
    assert.equal((await j("/push", { method: "POST", headers: auth, body: JSON.stringify({ subscription: { endpoint, keys } }) })).status, 400, endpoint);
  }
  assert.equal((await j("/push", { method: "POST", headers: auth, body: JSON.stringify({ subscription: { endpoint: "https://web.push.apple.com/abc", keys } }) })).status, 200);
});

test("training upload rejects files that aren't complete JPEGs", async () => {
  const a = await j("/anon", { method: "POST", body: JSON.stringify({}) });
  const auth = { authorization: `Bearer ${a.body.token}` };
  const html = Buffer.from("<script>alert(1)</script>".padEnd(2000, " ")).toString("base64");
  const truncated = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(2000, 1)]).toString("base64");
  for (const image of [html, truncated]) assert.equal((await j("/training", { method: "POST", headers: auth, body: JSON.stringify({ image, grader: "PSA", grade: "9" }) })).status, 400);
});

test("slab results: one cert can't be added twice, and a sign-in is capped per day", async () => {
  const a = await j("/anon", { method: "POST", body: JSON.stringify({}) });
  const auth = { authorization: `Bearer ${a.body.token}` };
  const post = (body: object) => j("/slab-results", { method: "POST", headers: auth, body: JSON.stringify({ grader: "PSA", grade: "10", ...body }) });
  assert.equal((await post({ cert: "12345678" })).status, 200);
  assert.equal((await post({ cert: "12345678" })).status, 409);
  assert.equal((await post({ cert: "12' OR 1=1;--" })).status, 400);
  let last = 0;
  for (let i = 0; i < 30; i++) last = (await post({})).status;
  assert.equal(last, 429); // 30 per sign-in per day
  assert.equal((await j("/slab-results", { method: "POST", headers: { authorization: "Bearer made-up" }, body: JSON.stringify({ grader: "PSA", grade: "10" }) })).status, 401);
  const saved = JSON.parse(readFileSync(storePath, "utf8"));
  assert.ok(Object.keys(saved.certs).every((k) => /^[0-9a-f]{64}$/.test(k) && !k.includes("12345678")));
});

test("rate limits use the real IP: a faked X-Forwarded-For doesn't reset them", async () => {
  // Behind the host's load balancer the real IP is the LAST X-Forwarded-For entry;
  // anything a caller writes in front of it is ignored.
  let last = 0;
  for (let i = 0; i < 7; i++) {
    last = (await j("/slab-results", { method: "POST", headers: { "x-forwarded-for": `10.0.0.${i}, 203.0.113.7` }, body: JSON.stringify({ grader: "PSA", grade: "9" }) })).status;
  }
  assert.equal(last, 429); // 5 a day without a sign-in
});

test("App Attest: off by default; bad attestations and reused challenges are refused", async () => {
  assert.equal((await j("/attest/challenge")).status, 404);
  process.env.APPLE_TEAM_ID = "ABCDE12345"; process.env.APP_BUNDLE_ID = "app.gemready.ios";
  try {
    assert.equal((await j("/config")).body.appAttest, true);
    const a = await j("/anon", { method: "POST", body: JSON.stringify({}) });
    const auth = { authorization: `Bearer ${a.body.token}` };
    const { challenge } = (await j("/attest/challenge")).body;
    const fake = { keyId: "abc", attestation: Buffer.from("not an apple attestation").toString("base64"), challenge };
    assert.equal((await j("/attest/register", { method: "POST", headers: auth, body: JSON.stringify(fake) })).status, 400);
    assert.equal((await j("/attest/register", { method: "POST", headers: auth, body: JSON.stringify(fake) })).status, 400); // challenge is single-use
    process.env.SLAB_REQUIRE_ATTEST = "1";
    const r = await j("/slab-results", { method: "POST", headers: { ...auth, "x-app-assertion": "Zm9v" }, body: JSON.stringify({ grader: "PSA", grade: "9" }) });
    assert.equal(r.status, 403);
  } finally {
    delete process.env.APPLE_TEAM_ID; delete process.env.APP_BUNDLE_ID; delete process.env.SLAB_REQUIRE_ATTEST;
  }
});
