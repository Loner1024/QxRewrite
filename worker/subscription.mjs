const templateURL = "https://raw.githubusercontent.com/Loner1024/QxRewrite/master/QuantumultX.conf";
const slots = {
  DOH_SERVER: ["dns", "doh-server={{DOH_SERVER}}"],
  SERVER_REMOTE: ["server_remote", "{{SERVER_REMOTE}}"],
  MITM_PASSPHRASE: ["mitm", "passphrase = {{MITM_PASSPHRASE}}"],
  MITM_P12: ["mitm", "p12 = {{MITM_P12}}"],
};

function response(body, status = 200) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "private, no-store",
      "CDN-Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function tokenMatches(input, expected) {
  if (!/^[a-f0-9]{64}$/.test(input)) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all(
    [input, expected].map((value) => crypto.subtle.digest("SHA-256", encoder.encode(value))),
  );
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

function privateConfig(json) {
  const values = JSON.parse(json);
  for (const key of Object.keys(slots)) {
    const value = values[key];
    if (typeof value !== "string" || !value.trim() || /[\r\0]/.test(value)) {
      throw new Error("Invalid private setting");
    }
    if (key !== "SERVER_REMOTE" && value.includes("\n")) {
      throw new Error("Invalid private setting");
    }
  }
  if (new URL(values.DOH_SERVER).protocol !== "https:") throw new Error("Invalid DNS URL");
  for (const line of values.SERVER_REMOTE.split("\n")) {
    if (new URL(line.split(",")[0]).protocol !== "https:") throw new Error("Invalid subscription URL");
  }
  return values;
}

function render(template, values) {
  let section = "";
  const sections = new Set();
  const found = new Set();
  for (const line of template.split(/\r?\n/)) {
    const header = /^\[([a-z_]+)\]$/.exec(line.trim());
    if (header) {
      section = header[1];
      if (sections.has(section)) throw new Error("Duplicate section");
      sections.add(section);
    }
    for (const match of line.matchAll(/\{\{([^{}]+)\}\}/g)) {
      const key = match[1];
      const slot = Object.hasOwn(slots, key) ? slots[key] : undefined;
      if (!slot || slot[0] !== section || slot[1] !== line.trim() || found.has(key)) {
        throw new Error("Invalid private setting slot");
      }
      found.add(key);
    }
  }
  if (found.size !== Object.keys(slots).length || !sections.has("policy") ||
      !sections.has("filter_local") || !/^final\s*,\s*[^\r\n]+$/m.test(template)) {
    throw new Error("Incomplete template");
  }
  return template.replace(/\{\{([^{}]+)\}\}/g, (_, key) => values[key]);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.pathname !== "/profile.conf") {
      return response("Not found\n", 404);
    }
    if (typeof env.SUBSCRIPTION_TOKEN !== "string" || !/^[a-f0-9]{64}$/.test(env.SUBSCRIPTION_TOKEN)) {
      return response("Subscription unavailable\n", 503);
    }
    const tokens = url.searchParams.getAll("token");
    if (tokens.length !== 1 || !await tokenMatches(tokens[0], env.SUBSCRIPTION_TOKEN)) {
      return response("Not found\n", 404);
    }

    let values;
    try {
      values = privateConfig(env.PRIVATE_CONFIG);
    } catch {
      return response("Subscription unavailable\n", 503);
    }

    try {
      const upstream = await fetch(templateURL, {
        redirect: "manual",
        signal: AbortSignal.timeout(10000),
        cache: "no-store",
        headers: { Accept: "text/plain" },
      });
      if (upstream.status !== 200) return response("Template unavailable\n", 502);
      return response(render(await upstream.text(), values));
    } catch {
      return response("Template unavailable\n", 502);
    }
  },
};
