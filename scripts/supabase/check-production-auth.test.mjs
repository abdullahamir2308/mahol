// Unit tests for check-production-auth.mjs. fetch is mocked: no network.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { run } from "./check-production-auth.mjs";
import { BEFORE_USER_CREATED_URI } from "./hosted-auth-config.mjs";

const REF = "abcdefghijklmnopqrst";
const TOKEN = "fake-access-token-for-unit-tests";
const KEY = "fake-server-key-for-unit-tests";
const HOOK = {
  hook_before_user_created_enabled: true,
  hook_before_user_created_uri: BEFORE_USER_CREATED_URI,
};

async function check({ auth = {}, name = "mahol-prod", env = {}, keyStatus = 200, authStatus = 200 }) {
  const calls = [];
  const lines = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(`${init.method ?? "GET"} ${new URL(url).pathname}`);
    if (url.includes("/rest/v1/")) return new Response("", { status: keyStatus });
    if (url.endsWith("/config/auth")) return Response.json(auth, { status: authStatus });
    return Response.json({ id: REF, name });
  };
  const print = (line) => lines.push(line);
  const code = await run({
    env: { SUPABASE_ACCESS_TOKEN: TOKEN, SUPABASE_PROJECT_REF: REF, ...env },
    fetchImpl,
    stdout: print,
    stderr: print,
    sleep: async () => {},
  });
  const out = lines.join("\n");
  assert.ok(!out.includes(TOKEN) && !out.includes(KEY), "no secret is printed");
  assert.ok(calls.every((call) => call.startsWith("GET ")), "it only reads");
  return { code, out, calls };
}

describe("check-production-auth.mjs", () => {
  it("passes with sign-ups off, or with our hook on", async () => {
    assert.equal((await check({ auth: { disable_signup: true, sms_autoconfirm: false } })).code, 0);
    const hooked = { ...HOOK, disable_signup: false, sms_autoconfirm: false };
    assert.equal((await check({ auth: hooked })).code, 0);
  });

  it("fails when sign-ups are open and the hook is off, elsewhere or unknown", async () => {
    for (const hook of [
      {},
      { ...HOOK, hook_before_user_created_enabled: false },
      { ...HOOK, hook_before_user_created_uri: "pg-functions://postgres/public/other" },
      { hook_before_user_created_enabled: true },
    ]) {
      for (const signup of [{ disable_signup: false }, {}]) {
        const { code, out } = await check({ auth: { sms_autoconfirm: false, ...signup, ...hook } });
        assert.equal(code, 1);
        assert.match(out, /::error .*Anyone could create an account/);
      }
    }
  });

  it("fails when a phone could be confirmed without a code, also when the setting is missing", async () => {
    for (const setting of [{ sms_autoconfirm: true }, {}]) {
      const { code, out } = await check({ auth: { ...HOOK, ...setting } });
      assert.equal(code, 1);
      assert.match(out, /confirmed without a code/);
    }
  });

  it("checks the server key only when there is one; a refused key fails, no answer is not a pass", async () => {
    const auth = { ...HOOK, sms_autoconfirm: false };
    const without = await check({ auth });
    assert.ok(!without.calls.some((call) => call.includes("/rest/")));
    assert.match(without.out, /::notice title=Server key not checked/);
    const env = { SUPABASE_SECRET_KEY: KEY };
    for (const [keyStatus, code] of [[200, 0], [404, 0], [401, 1], [403, 1], [503, 2]]) {
      assert.equal((await check({ auth, env, keyStatus })).code, code, String(keyStatus));
    }
  });

  it("can't be fooled into a pass: staging project, no answer, missing settings", async () => {
    const auth = { ...HOOK, sms_autoconfirm: false };
    assert.equal((await check({ auth, name: "mahol-staging" })).code, 2);
    assert.equal((await check({ auth, authStatus: 503 })).code, 2);
    assert.equal((await check({ auth, env: { SUPABASE_ACCESS_TOKEN: "" } })).code, 2);
    assert.equal((await check({ auth, env: { SUPABASE_PROJECT_REF: "x" } })).code, 2);
  });
});
