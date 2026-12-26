// Unit tests for check-release-settings.mjs. fetch is mocked: no network. Every value is made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { REQUIRED_IN_VERCEL, REQUIRED_SECRETS, REQUIRED_VARS, run } from "./check-release-settings.mjs";

const REF = "abcdefghijklmnopqrst";
const SITE = "https://mahol.example.test";
const VARS = {
  SUPABASE_PROJECT_REF: REF,
  SUPABASE_PLAN: "free",
  VERCEL_ORG_ID: "team_x",
  VERCEL_PROJECT_ID: "prj_production",
  PRODUCTION_URL: SITE,
  SEND_EMAIL_HOOK: "on",
  EMAIL_PROVIDER: "resend",
  EMAIL_FROM: "codes@example.test",
};
const SECRETS = {
  ...Object.fromEntries(REQUIRED_SECRETS.map((name) => [name, `production-value-of-${name}`])),
  SEND_EMAIL_HOOK_SECRET: `v1,whsec_${"P".repeat(40)}`,
  NOTIFY_SECRET: "a1".repeat(32),
};
const STAGING_VARS = {
  SUPABASE_PROJECT_REF: "s".repeat(20),
  VERCEL_PROJECT_ID: "prj_staging",
  STAGING_URL: "https://mahol-staging.example.test",
  VERCEL_ORG_ID: "team_x",
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: "0x4AAAstaging",
  GOOGLE_CLIENT_ID: "staging.apps.googleusercontent.com",
};
const STAGING_SECRETS = {
  ...Object.fromEntries(REQUIRED_SECRETS.map((name) => [name, `staging-value-of-${name}`])),
  SEND_EMAIL_HOOK_SECRET: `v1,whsec_${"S".repeat(40)}`,
  NOTIFY_SECRET: "b2".repeat(32),
  PURGE_SECRET: "c3".repeat(32),
  RATE_LIMIT_PEPPER: "the name of my first cat and its birthday 2019",
};
const VERCEL_VALUES = {
  NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co`,
  NEXT_PUBLIC_SITE_URL: SITE,
  APP_ENV: "production",
  NEXT_PUBLIC_APP_ENV: "production",
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: "0x4AAAproduction",
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: "production.apps.googleusercontent.com",
};

async function invoke(argv, env, fetchImpl = async () => assert.fail("no network call expected")) {
  const lines = [];
  let output = "";
  const print = (line) => lines.push(line);
  const code = await run({
    argv,
    env,
    fetchImpl,
    stdout: print,
    stderr: print,
    writeOutput: (line) => (output += line),
  });
  const out = lines.join("\n");
  assert.doesNotMatch(out, /(production|staging)-value-of|whsec_[A-Z]|(a1|b2|c3){9}|first cat/, "no value is printed");
  return { code, out, output };
}

async function fingerprints(vars = STAGING_VARS, secrets = STAGING_SECRETS) {
  const result = await invoke(["--fingerprints"], { ...vars, ...secrets });
  return { ...result, value: result.output.replace(/^fingerprints=/, "").trim() };
}

function vercel({ names = REQUIRED_IN_VERCEL, values = {}, project = { name: "mahol" }, type = "encrypted", status = 200 } = {}) {
  return async (url, init = {}) => {
    assert.equal(init.method ?? "GET", "GET", "it only reads");
    const { pathname } = new URL(url);
    if (status !== 200) return new Response("", { status });
    if (pathname.endsWith("/env")) {
      const target = ["production"];
      return Response.json({ envs: names.map((key) => ({ id: key, key, type, target })) });
    }
    const name = /\/env\/(\w+)$/.exec(pathname)?.[1];
    return Response.json(name ? { value: { ...VERCEL_VALUES, ...values }[name] } : project);
  };
}

async function production({ vars = {}, secrets = {}, env = {}, web, staging } = {}) {
  return invoke(
    ["--production"],
    {
      ...VARS,
      ...vars,
      ...SECRETS,
      STAGING_FINGERPRINTS: staging ?? (await fingerprints()).value,
      ...secrets,
      ...env,
    },
    vercel(web),
  );
}

describe("check-release-settings.mjs --fingerprints", () => {
  it("gives salted fingerprints, different in every run, and never a value", async () => {
    const [first, second] = [await fingerprints(), await fingerprints()];
    assert.equal(first.code, 0, first.out);
    for (const value of Object.values({ ...STAGING_VARS, ...STAGING_SECRETS })) {
      assert.ok(!first.output.includes(value));
    }
    const prints = JSON.parse(first.value).prints;
    assert.match(prints.NOTIFY_SECRET, /^[0-9a-f]{10}$/);
    assert.notEqual(prints.NOTIFY_SECRET, JSON.parse(second.value).prints.NOTIFY_SECRET);
    assert.ok(!("SUPABASE_ACCESS_TOKEN" in prints), "account tokens are not compared");
    // The salt is public: what a person may have chosen never gets a fingerprint.
    assert.ok(!("SUPABASE_DB_PASSWORD" in prints));
    assert.ok(!("RATE_LIMIT_PEPPER" in prints));
    assert.match(first.out, /Not compared with staging::RATE_LIMIT_PEPPER:/);
  });

  it("fails when staging's settings aren't there: nothing could be compared", async () => {
    assert.equal((await fingerprints({}, {})).code, 2);
  });
});

describe("check-release-settings.mjs --production", () => {
  it("passes with every setting, none of them staging's", async () => {
    const { code, out } = await production();
    assert.equal(code, 0, out);
    assert.match(out, /PASS/);
  });

  it("names a missing NOTIFY_SECRET, and every other required setting", async () => {
    const { code, out } = await production({ secrets: { NOTIFY_SECRET: "" } });
    assert.equal(code, 1);
    assert.match(out, /::error .*missing: secret NOTIFY_SECRET/);
    const nothing = await invoke(["--production"], {
      STAGING_FINGERPRINTS: (await fingerprints()).value,
    });
    assert.equal(nothing.code, 1);
    for (const name of [...REQUIRED_VARS, ...REQUIRED_SECRETS]) {
      assert.match(nothing.out, new RegExp(`missing: (variable|secret) ${name}\n`));
    }
  });

  it("refuses staging's value, whichever setting it is in", async () => {
    for (const name of ["NOTIFY_SECRET", "SUPABASE_SECRET_KEY", "VAPID_PRIVATE_KEY", "SEND_EMAIL_HOOK_SECRET", "RESEND_API_KEY"]) {
      const { code, out } = await production({ secrets: { [name]: STAGING_SECRETS[name] } });
      assert.equal(code, 1, name);
      assert.match(out, new RegExp(`the same as staging's ${name}: ${name}`));
    }
    const url = await production({ vars: { PRODUCTION_URL: STAGING_VARS.STAGING_URL } });
    assert.match(url.out, /the same as staging's STAGING_URL: PRODUCTION_URL/);
  });

  it("wants the fallback sender's key only when that sender is chosen, and not staging's", async () => {
    const vars = { EMAIL_PROVIDER: "brevo" };
    const without = await production({ vars });
    assert.equal(without.code, 1);
    assert.match(without.out, /missing: secret BREVO_API_KEY/);
    const own = { BREVO_API_KEY: "production-value-of-BREVO_API_KEY" };
    assert.equal((await production({ vars, secrets: own })).code, 0);
    const shared = "staging-value-of-BREVO_API_KEY";
    const staging = (await fingerprints(STAGING_VARS, { ...STAGING_SECRETS, BREVO_API_KEY: shared })).value;
    const { out } = await production({ vars, secrets: { BREVO_API_KEY: shared }, staging });
    assert.match(out, /the same as staging's BREVO_API_KEY/);
  });

  it("allows the account's own tokens to be the same", async () => {
    const { SUPABASE_ACCESS_TOKEN, VERCEL_TOKEN } = STAGING_SECRETS;
    assert.equal((await production({ secrets: { SUPABASE_ACCESS_TOKEN, VERCEL_TOKEN } })).code, 0);
  });

  it("refuses what must never be in production, in GitHub and in Vercel", async () => {
    const smoke = await production({ env: { SMOKE_BYPASS_SECRET_SET: "true" } });
    assert.match(smoke.out, /forbidden in production: SMOKE_BYPASS_SECRET/);
    const flags = await production({ env: { FLAG_OVERRIDES_SET: "true" } });
    assert.match(flags.out, /forbidden in production: FLAG_OVERRIDES/);
    const web = await production({ web: { names: [...REQUIRED_IN_VERCEL, "ENABLE_DEBUG_ROUTES"] } });
    assert.match(web.out, /forbidden in Vercel: ENABLE_DEBUG_ROUTES/);
    for (const { code } of [smoke, flags, web]) assert.equal(code, 1);
  });

  it("never lets a release pass with the e-mail hook off or an adapter that sends nothing", async () => {
    for (const vars of [{ SEND_EMAIL_HOOK: "off" }, { SEND_EMAIL_HOOK: "ON" }, { SEND_EMAIL_HOOK: "" }, { EMAIL_PROVIDER: "disabled" }, { EMAIL_PROVIDER: "test" }]) {
      assert.equal((await production({ vars })).code, 1, JSON.stringify(vars));
    }
  });

  it("takes exactly resend or brevo as the sender, so a typo stops the release here", async () => {
    for (const EMAIL_PROVIDER of ["resnd", "Resend", "BREVO", "resend ", "sendgrid"]) {
      const { code, out } = await production({ vars: { EMAIL_PROVIDER } });
      assert.equal(code, 1, EMAIL_PROVIDER);
      assert.match(out, /EMAIL_PROVIDER must be exactly resend or brevo/);
    }
  });

  it("the workflow always fingerprints staging's key of the fallback sender, whichever sender staging uses", () => {
    const workflow = readFileSync(new URL("../../.github/workflows/release.yml", import.meta.url), "utf8");
    const step = workflow.split("- name: Fingerprint staging's settings")[1].split("--fingerprints")[0];
    assert.match(step, /^ +BREVO_API_KEY: \$\{\{ secrets\.BREVO_API_KEY \}\}\r?$/m);
  });

  it("checks Vercel: missing names, staging's address, a staging project, protected deployments", async () => {
    for (const [web, expected] of [
      [{ names: REQUIRED_IN_VERCEL.filter((name) => name !== "LOG_HASH_SALT") }, /missing in Vercel: LOG_HASH_SALT/],
      [{ values: { NEXT_PUBLIC_SUPABASE_URL: "https://staging.supabase.co" } }, /not production's value in Vercel: NEXT_PUBLIC_SUPABASE_URL/],
      [{ type: "sensitive" }, /can't be read back: APP_ENV/],
      [{ project: { name: "mahol-staging" } }, /is a staging project/],
      [{ project: { name: "mahol", ssoProtection: {} } }, /missing: secret VERCEL_AUTOMATION_BYPASS_SECRET/],
    ]) {
      const { code, out } = await production({ web });
      assert.equal(code, 1);
      assert.match(out, expected);
    }
    const env = { VERCEL_AUTOMATION_BYPASS_SECRET: "bypass" };
    assert.equal((await production({ env, web: { project: { name: "mahol", ssoProtection: {} } } })).code, 0);
  });

  it("refuses staging's Turnstile site key and Cloudflare's test keys; staging's Google client is a warning", async () => {
    for (const [key, expected] of [
      [STAGING_VARS.NEXT_PUBLIC_TURNSTILE_SITE_KEY, /the same as staging's in Vercel: NEXT_PUBLIC_TURNSTILE/],
      ["1x00000000000000000000AA", /public test keys/],
      ["2x00000000000000000000AB", /public test keys/],
      ["3x00000000000000000000FF", /public test keys/],
      ["", /empty in Vercel/],
    ]) {
      const { code, out } = await production({ web: { values: { NEXT_PUBLIC_TURNSTILE_SITE_KEY: key } } });
      assert.equal(code, 1, key);
      assert.match(out, expected);
    }
    const values = { NEXT_PUBLIC_GOOGLE_CLIENT_ID: STAGING_VARS.GOOGLE_CLIENT_ID };
    const google = await production({ web: { values } });
    assert.equal(google.code, 0);
    assert.match(google.out, /::warning .*NEXT_PUBLIC_GOOGLE_CLIENT_ID is staging's client/);
  });

  it("can't be fooled into a pass: no fingerprints, no answer from Vercel, no variables", async () => {
    for (const staging of ["", "{}", '{"salt":"x","prints":{}}']) {
      const { code, out } = await production({ staging: staging || " " });
      assert.equal(code, 2);
      assert.match(out, /nothing could be compared/);
    }
    assert.equal((await production({ web: { status: 503 } })).code, 2);
    assert.equal((await invoke([], {})).code, 2);
  });
});
