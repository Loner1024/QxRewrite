const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const template = fs.readFileSync(path.join(__dirname, "../QuantumultX.conf"), "utf8");
const token = "0123456789abcdef".repeat(4);
const privateValues = {
  SERVER_REMOTE: "https://nodes.example/secret, tag=Primary, opt-parser=true, enabled=true\nhttps://backup.example/secret, tag=Backup, enabled=false",
  DOH_SERVER: "https://dns.example/private/dns-query",
  MITM_PASSPHRASE: "test-$&-password",
  MITM_P12: "TEST-CERTIFICATE-NOT-A-REAL-KEY",
};
const env = { SUBSCRIPTION_TOKEN: token, PRIVATE_CONFIG: JSON.stringify(privateValues) };

async function get(url = `https://subscription.example/profile.conf?token=${token}`, settings = env, method = "GET") {
  const { default: worker } = await import("../worker/subscription.mjs");
  return worker.fetch(new Request(url, { method }), settings);
}

function checkPrivateResponse(res) {
  assert.match(res.headers.get("cache-control"), /no-store/);
  assert.equal(res.headers.get("cdn-cache-control"), "no-store");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
}

test("subscription: rejects missing, wrong, repeated tokens and wrong routes before reading GitHub", async (t) => {
  t.mock.method(globalThis, "fetch", () => { throw new Error("Must not request GitHub"); });
  for (const suffix of ["", "?token=", `?token=${"a".repeat(64)}`, `?token=${token}&token=${token}`]) {
    const res = await get(`https://subscription.example/profile.conf${suffix}`);
    assert.equal(res.status, 404);
    checkPrivateResponse(res);
    assert.equal(await res.text(), "Not found\n");
  }
  assert.equal((await get(`https://subscription.example/other?token=${token}`)).status, 404);
  assert.equal((await get(undefined, env, "POST")).status, 404);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
});

test("subscription: renders current GitHub policies with private settings, never forwards caller credentials", async (t) => {
  let latest = template;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://raw.githubusercontent.com/Loner1024/QxRewrite/master/QuantumultX.conf");
    assert.equal(options.cache, "no-store");
    assert.equal(options.redirect, "manual");
    assert.deepEqual(options.headers, { Accept: "text/plain" });
    return new Response(latest);
  });
  const res = await get(`https://subscription.example/profile.conf?token=${token}&url=https://attacker.example`);
  assert.equal(res.status, 200);
  checkPrivateResponse(res);
  const body = await res.text();
  for (const value of Object.values(privateValues)) assert.ok(body.includes(value));
  assert.ok(body.includes("url-latency-benchmark=🇺🇲 美国节点, server-tag-regex=^US-"));
  assert.ok(!body.includes("{{"));
  assert.ok(!body.includes(token));
  latest = template.replace("server-tag-regex=^JP-", "server-tag-regex=^JP-Fixed-");
  const updated = await get();
  assert.equal(updated.status, 200);
  assert.ok((await updated.text()).includes("server-tag-regex=^JP-Fixed-"));
});

test("subscription: bad secrets fail closed without exposing credentials or reading GitHub", async (t) => {
  t.mock.method(globalThis, "fetch", () => { throw new Error("Must not request GitHub"); });
  for (const settings of [
    {}, { ...env, SUBSCRIPTION_TOKEN: "" }, { ...env, PRIVATE_CONFIG: "{" },
    { ...env, PRIVATE_CONFIG: "null" },
    { ...env, PRIVATE_CONFIG: JSON.stringify({ ...privateValues, MITM_P12: "" }) },
    { ...env, PRIVATE_CONFIG: JSON.stringify({ ...privateValues, DOH_SERVER: "http://dns.example" }) },
    { ...env, PRIVATE_CONFIG: JSON.stringify({ ...privateValues, MITM_PASSPHRASE: "x\n[policy]" }) },
    { ...env, PRIVATE_CONFIG: JSON.stringify({ ...privateValues, SERVER_REMOTE: "[policy]\nstatic=bad,direct" }) },
  ]) {
    const res = await get(undefined, settings);
    assert.equal(res.status, 503);
    checkPrivateResponse(res);
    assert.equal(await res.text(), "Subscription unavailable\n");
  }
  assert.equal(globalThis.fetch.mock.callCount(), 0);
});

test("subscription: upstream failures and invalid templates never become a successful empty profile", async (t) => {
  for (const invalid of [
    "", "<html>GitHub unavailable</html>", template.replace("{{SERVER_REMOTE}}", ""),
    template.replace("{{DOH_SERVER}}", "{{UNKNOWN}}"),
    template + "\n[policy]\nstatic=bad,direct\n",
    template.replace("[server_remote]", "[wrong_section]"),
    template.replace("{{SERVER_REMOTE}}", "{{SERVER_REMOTE}}\n{{SERVER_REMOTE}}"),
  ]) {
    t.mock.method(globalThis, "fetch", async () => new Response(invalid));
    const res = await get();
    assert.equal(res.status, 502);
    checkPrivateResponse(res);
    assert.equal(await res.text(), "Template unavailable\n");
    t.mock.restoreAll();
  }
  for (const status of [302, 404, 500]) {
    t.mock.method(globalThis, "fetch", async () => new Response(template, { status }));
    assert.equal((await get()).status, 502);
    t.mock.restoreAll();
  }
  t.mock.method(globalThis, "fetch", async () => { throw new Error(privateValues.SERVER_REMOTE); });
  const res = await get();
  assert.equal(res.status, 502);
  assert.equal(await res.text(), "Template unavailable\n");
});

test("subscription: template keeps private fields as slots, policy references resolve, fallback is hosted", () => {
  const parts = template.split(/^\[([a-z_]+)\]\r?\n/m);
  const sections = {};
  for (let i = 1; i < parts.length; i += 2) sections[parts[i]] = parts[i + 1];
  assert.equal(sections.server_remote.trim(), "{{SERVER_REMOTE}}");
  assert.match(sections.mitm, /^passphrase = \{\{MITM_PASSPHRASE\}\}$/m);
  assert.match(sections.mitm, /^p12 = \{\{MITM_P12\}\}$/m);
  assert.match(sections.dns, /^doh-server=\{\{DOH_SERVER\}\}$/m);
  const policies = new Set(["direct", "proxy", "reject"]);
  const definitions = sections.policy.trim().split("\n").map((line) => line.slice(line.indexOf("=") + 1).split(",").map((x) => x.trim()));
  for (const [name] of definitions) {
    assert.ok(!policies.has(name));
    policies.add(name);
  }
  for (const [, ...fields] of definitions) {
    for (const value of fields.filter((x) => !x.includes("="))) {
      assert.ok(policies.has(value) || policies.has(value.toLowerCase()), value);
    }
  }
  for (const [, name] of sections.filter_remote.matchAll(/force-policy=([^,\n]+)/g)) {
    assert.ok(policies.has(name) || policies.has(name.toLowerCase()), name);
  }
  assert.ok(sections.filter_remote.trim().split("\n").at(-1).startsWith("https://raw.githubusercontent.com/Loner1024/QxRewrite/master/QxRegion.list,"));
  assert.equal(fs.readFileSync(path.join(__dirname, "../QxRegion.list"), "utf8").trim(), "geoip, cn, direct");
});
