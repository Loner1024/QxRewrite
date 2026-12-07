import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

test("subscription: renders and refreshes policies in the Workers runtime", async () => {
  const template = readFileSync(new URL("../QuantumultX.conf", import.meta.url), "utf8");
  const config = JSON.parse(readFileSync(new URL("./wrangler.jsonc", import.meta.url), "utf8"));
  let latest = template;
  const token = "3b".repeat(32);
  const values = {
    SERVER_REMOTE: "https://nodes.example/private, tag=Primary, enabled=true",
    DOH_SERVER: "https://dns.example/private/dns-query",
    MITM_PASSPHRASE: "runtime-$&-password",
    MITM_P12: "RUNTIME-FAKE-CERTIFICATE",
  };
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    scriptPath: fileURLToPath(new URL("./subscription.mjs", import.meta.url)),
    compatibilityDate: config.compatibility_date,
    bindings: { SUBSCRIPTION_TOKEN: token, PRIVATE_CONFIG: JSON.stringify(values) },
    outboundService: () => new Response(latest),
  }));
  try {
    const url = `https://subscription.example/profile.conf?token=${token}`;
    const first = await runtime.dispatchFetch(url);
    assert.equal(first.status, 200);
    const body = await first.text();
    for (const value of Object.values(values)) assert.ok(body.includes(value));
    latest = template.replace("server-tag-regex=^US-", "server-tag-regex=^US-Fixed-");
    const second = await runtime.dispatchFetch(url);
    assert.equal(second.status, 200);
    assert.ok((await second.text()).includes("server-tag-regex=^US-Fixed-"));
    assert.match(second.headers.get("cache-control"), /no-store/);
  } finally {
    await runtime.dispose();
  }
});
