// Unit tests for the Send Email hook: staging's settings (hosted-auth-config.mjs), the readiness check
// (check-functions-ready.mjs), and the e-mail, notify and rollback parts of the workflows, whose real `run:`
// scripts are executed with bash against stubs. No network, nothing is deployed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { run as ready } from "./check-functions-ready.mjs";
import {
  FORBIDDEN,
  NEVER_STAGINGS,
  REQUIRED_SECRETS,
  REQUIRED_VARS,
  VERCEL_VS_STAGING,
} from "./check-release-settings.mjs";
import { EMAIL_RATE_LIMIT_BEHIND_HOOK, run as applyStaging } from "./hosted-auth-config.mjs";

const REF = "abcdefghijklmnopqrst";
const TOKEN = "fake-access-token-for-unit-tests";
const KEY = "E".repeat(43);
const SECRET = `v1,whsec_${KEY}=`;
const URI = `https://${REF}.supabase.co/functions/v1/send-email`;
const CLIENT = "123-abc.apps.googleusercontent.com";

const collect = () => {
  const lines = [];
  return { print: (line) => lines.push(line), text: () => lines.join("\n") };
};

describe("staging: hosted-auth-config.mjs and sign-in by e-mail", () => {
  async function staging(env, auth = {}) {
    const state = { ...auth };
    const patches = [];
    const fetchImpl = async (url, init) => {
      if (!url.endsWith("/config/auth")) return Response.json({ name: "mahol-staging" });
      if (init.body) {
        patches.push(JSON.parse(init.body));
        Object.assign(state, patches.at(-1));
      }
      return Response.json(state);
    };
    const log = collect();
    const code = await applyStaging({
      argv: ["--env", "staging"],
      env: {
        SUPABASE_ACCESS_TOKEN: TOKEN,
        SUPABASE_PROJECT_REF: REF,
        STAGING_URL: "https://mahol-staging.vercel.app",
        ...env,
      },
      fetchImpl,
      stdout: log.print,
      stderr: log.print,
      sleep: async () => {},
    });
    assert.ok(!log.text().includes(KEY), "no secret is printed");
    return { code, out: log.text(), state, patches };
  }

  it("leaves every e-mail and Google setting alone while the switch is not set, and says so", async () => {
    const { code, out, patches } = await staging({ SEND_EMAIL_HOOK_SECRET: SECRET });
    assert.equal(code, 0, out);
    assert.match(out, /Send Email hook: SEND_EMAIL_HOOK is not set, left as it is/);
    assert.doesNotMatch(JSON.stringify(patches), /email|google|mailer/);
  });

  it("on: the hook, e-mail sign-in and the limit in one change; the test numbers stay", async () => {
    const env = { SEND_EMAIL_HOOK: "on", SEND_EMAIL_HOOK_SECRET: SECRET, GOOGLE_CLIENT_ID: CLIENT };
    const { code, out, state, patches } = await staging(env);
    assert.equal(code, 0, out);
    assert.equal(patches.filter((patch) => "hook_send_email_enabled" in patch).length, 1);
    const change = patches.find((patch) => patch.hook_send_email_enabled);
    assert.equal(change.external_email_enabled, true);
    assert.equal(change.rate_limit_email_sent, EMAIL_RATE_LIMIT_BEHIND_HOOK);
    assert.equal(state.hook_send_email_uri, URI);
    assert.equal(state.mailer_autoconfirm, false);
    assert.equal(state.external_google_client_id, CLIENT);
    assert.equal(state.external_phone_enabled, true);
    assert.equal(state.sms_test_otp.split(",").length, 8);
    const again = await staging(env, state);
    assert.match(again.out, /already up to date/);
  });

  it("on turns automatic confirmation of addresses off; without the switch staging keeps what it has", async () => {
    const before = { mailer_autoconfirm: true, external_email_enabled: true };
    const on = await staging({ SEND_EMAIL_HOOK: "on", SEND_EMAIL_HOOK_SECRET: SECRET }, before);
    assert.equal(on.state.mailer_autoconfirm, false);
    assert.equal((await staging({}, before)).state.mailer_autoconfirm, true);
  });

  it("on makes e-mail codes 8 digits that live 10 minutes, and leaves phone codes alone; without the switch staging keeps what it has", async () => {
    const before = { mailer_otp_exp: 3600, mailer_otp_length: 6 };
    const { state, patches } = await staging({ SEND_EMAIL_HOOK: "on", SEND_EMAIL_HOOK_SECRET: SECRET }, before);
    assert.ok(patches.every((patch) => !("sms_otp_length" in patch) && !("sms_otp_exp" in patch)));
    assert.deepEqual([state.mailer_otp_exp, state.mailer_otp_length], [600, 8]);
    const { state: kept } = await staging({}, before);
    assert.deepEqual([kept.mailer_otp_exp, kept.mailer_otp_length], [3600, 6]);
  });

  it("off switches the hook and e-mail sign-in off together, never the hook alone", async () => {
    const on = { hook_send_email_enabled: true, external_email_enabled: true };
    const { state } = await staging({ SEND_EMAIL_HOOK: "off" }, on);
    assert.equal(state.hook_send_email_enabled, false);
    assert.equal(state.external_email_enabled, false);
  });

  it("refuses a bad switch, secret or client id before any change", async () => {
    for (const env of [
      { SEND_EMAIL_HOOK: "yes" },
      { SEND_EMAIL_HOOK: "on" },
      { SEND_EMAIL_HOOK: "on", SEND_EMAIL_HOOK_SECRET: "v1,whsec_x" },
      { GOOGLE_CLIENT_ID: "not-a-client" },
    ]) {
      const { code, patches } = await staging(env);
      assert.equal(code, 2);
      assert.equal(patches.length, 0);
    }
  });
});

describe("check-functions-ready.mjs", () => {
  const HOOK = { hook_send_email_enabled: true, hook_send_email_uri: URI };
  const refusal = () => Response.json({ error: "unauthorized" }, { status: 401 });
  async function check(argv, { auth = HOOK, answer = refusal, signed, env = {} } = {}) {
    const calls = [];
    const bodies = [];
    const log = collect();
    const fetchImpl = async (url, init) => {
      calls.push(`${init.method} ${new URL(url).pathname}`);
      if (url.endsWith("/config/auth")) return Response.json(auth);
      if (init.headers["webhook-signature"]) {
        bodies.push(init);
        return signed();
      }
      return answer(calls.length);
    };
    const code = await ready({
      argv,
      env: { SUPABASE_PROJECT_REF: REF, SUPABASE_ACCESS_TOKEN: TOKEN, ...env },
      fetchImpl,
      stdout: log.print,
      stderr: log.print,
      sleep: async () => {},
    });
    assert.ok(!log.text().includes(KEY), "no secret is printed");
    return { code, calls, bodies, out: log.text() };
  }

  it("passes when each function refuses a stranger and Auth asks send-email", async () => {
    const { code, calls } = await check(["notify", "purge-verifications", "send-email"]);
    assert.equal(code, 0);
    assert.deepEqual(calls, [
      "POST /functions/v1/notify",
      "POST /functions/v1/purge-verifications",
      "POST /functions/v1/send-email",
      `GET /v1/projects/${REF}/config/auth`,
    ]);
  });

  it("fails on not_configured, the gateway's answer and silence, after waiting for a new secret", async () => {
    for (const answer of [
      () => Response.json({ error: "not_configured" }, { status: 503 }),
      () => Response.json({ code: 401, message: "Missing authorization header" }, { status: 401 }),
      () => Promise.reject(new Error("no network")),
    ]) {
      const { code, calls } = await check(["notify"], { answer });
      assert.equal(code, 1);
      assert.ok(calls.length > 3);
    }
    const late = (n) => (n < 3 ? Response.json({ error: "not_configured" }, { status: 503 }) : refusal());
    assert.equal((await check(["notify"], { answer: late })).code, 0);
  });

  it("fails when Auth's Send Email hook is off or points elsewhere", async () => {
    for (const auth of [{}, { ...HOOK, hook_send_email_enabled: false }, { ...HOOK, hook_send_email_uri: "https://x" }]) {
      const { code, out } = await check(["send-email"], { auth });
      assert.equal(code, 1);
      assert.match(out, /hook is off, points elsewhere/);
    }
  });

  it("proves the function's secret with a signed call that it must refuse for its content", async () => {
    const env = { SEND_EMAIL_HOOK_SECRET: SECRET };
    const reply = (body, status = 200) => () => Response.json(body, { status });
    const noAllowance = { error: { http_code: 403, message: "email_refused: no_allowance" } };
    const good = await check(["send-email"], { env, signed: reply(noAllowance) });
    assert.equal(good.code, 0, good.out);
    const { body, headers } = good.bodies[0];
    const key = Buffer.from(`${KEY}=`, "base64");
    const content = `${headers["webhook-id"]}.${headers["webhook-timestamp"]}.${body}`;
    const signature = createHmac("sha256", key).update(content).digest("base64");
    assert.equal(headers["webhook-signature"], `v1,${signature}`);
    assert.match(JSON.parse(body).user.email, /^gate-[0-9a-f-]{36}@mahol\.invalid$/);

    // Another secret, a refusal for another reason, and a function that would send.
    for (const signed of [
      reply({ error: "unauthorized" }, 401),
      reply({ error: { http_code: 500, message: "email_refused: database" } }),
      reply({}),
    ]) {
      assert.equal((await check(["send-email"], { env, signed })).code, 1);
    }
    assert.equal((await check(["send-email"], { env, signed: reply({}) })).bodies.length, 1);
  });

  it("--hook-only asks Auth and no function; --warn never stops anything", async () => {
    const only = await check(["--hook-only"]);
    assert.equal(only.code, 0);
    assert.deepEqual(only.calls, [`GET /v1/projects/${REF}/config/auth`]);
    assert.equal((await check(["--hook-only"], { auth: {} })).code, 1);
    const silent = await check(["--warn", "send-sms"], { answer: () => Promise.reject(new Error("x")) });
    assert.equal(silent.code, 0);
    assert.match(silent.out, /::warning title=Not ready::send-sms/);
    const unset = () => Response.json({ error: "not_configured" }, { status: 500 });
    assert.match((await check(["--warn", "send-sms"], { answer: unset })).out, /PASS/);
  });

  it("needs names it knows, a project and, for send-email, a token", async () => {
    assert.equal((await check([])).code, 2);
    assert.equal((await check(["other"])).code, 2);
    assert.equal((await check(["notify"], { env: { SUPABASE_PROJECT_REF: "" } })).code, 2);
    assert.equal((await check(["send-email"], { env: { SUPABASE_ACCESS_TOKEN: "" } })).code, 2);
  });
});

const read = (file) =>
  readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const staging = read("deploy-staging.yml");
const release = read("release.yml");
const rollbackAt = release.indexOf("\n  rollback:\n");
const deployJob = release.slice(release.indexOf("\n  deploy:\n"), rollbackAt);
const rollbackJob = release.slice(rollbackAt);
const names = (source) => [...source.matchAll(/^ {6}- name: (.+)$/gm)].map((match) => match[1]);
function step(source, name) {
  const found = source.split(/^ {6}- /m).find((part) => part.startsWith(`name: ${name}\n`));
  assert.ok(found, `step "${name}" exists`);
  return found;
}
function script(source, name) {
  const lines = step(source, name).split(/^ {8}run: \|\n/m)[1].split("\n");
  const end = lines.findIndex((line) => line !== "" && !line.startsWith("          "));
  return lines.slice(0, end === -1 ? undefined : end).map((line) => line.slice(10)).join("\n");
}

/** Runs a step as GitHub does (`bash -e`), in a scratch folder, with stubs that record what they were asked. */
function bash(source, env = {}, files = []) {
  const dir = mkdtempSync(join(tmpdir(), "mahol-email-"));
  try {
    mkdirSync(join(dir, ".github/scripts"), { recursive: true });
    mkdirSync(join(dir, "runner"));
    for (const file of files) {
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), "");
    }
    writeFileSync(
      join(dir, ".github/scripts/supabase.sh"),
      '#!/usr/bin/env bash\necho "supabase $*" >> log.txt\n[ "$1" = secrets ] && cp "$4" captured.env\n' +
        'case " $* " in *" --file "*) cp "${!#}" captured.sql ;; *" --read-only "*) echo 2 ;; esac\nexit 0\n',
      { mode: 0o755 },
    );
    const stubs = 'node() { echo "node $*" >> log.txt; }\njq() { cat; }\n';
    const result = spawnSync("bash", ["-e", "-c", stubs + source], {
      cwd: dir,
      env: {
        PATH: process.env.PATH,
        SYSTEMROOT: process.env.SYSTEMROOT ?? "",
        SUPABASE_PROJECT_REF: REF,
        RUNNER_TEMP: "runner",
        GITHUB_STEP_SUMMARY: "summary.md",
        GITHUB_OUTPUT: "output.txt",
        ...env,
      },
      encoding: "utf8",
    });
    const file = (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : "");
    const texts = ["log.txt", "captured.env", "captured.sql", "output.txt", "summary.md", "runner/send-email.env", "runner/notify.env"];
    const kept = Object.fromEntries(texts.map((name) => [name, file(name)]));
    return { code: result.status, out: `${result.stdout}${result.stderr}`, ...kept };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("deploy-staging.yml: the switch for the Send Email hook", () => {
  const plan = (env, files = ["supabase/config.jsonc", "supabase/functions/send-email/index.ts"]) =>
    bash(
      script(staging, "Decide what can run"),
      { SUPABASE_ACCESS_TOKEN: "t", SUPABASE_DB_PASSWORD: "p", ...env },
      files,
    );

  it("not set: the deploy passes, with or without the function, and the log says why", () => {
    for (const files of [undefined, ["supabase/config.jsonc", "supabase/functions/notify/index.ts"]]) {
      const result = plan({}, files);
      assert.equal(result.code, 0, result.out);
      assert.match(result["output.txt"], /^email_hook=false$/m);
      assert.match(result.out, /::notice title=Send Email hook skipped::variable SEND_EMAIL_HOOK is not set/);
    }
  });

  it("on: needs the function and its secret, and fails instead of skipping", () => {
    const on = { SEND_EMAIL_HOOK: "on", SEND_EMAIL_SECRET_SET: "true" };
    assert.match(plan(on)["output.txt"], /^email_hook=true$/m);
    assert.equal(plan({ ...on, SEND_EMAIL_SECRET_SET: "false" }).code, 1);
    assert.equal(plan(on, ["supabase/config.jsonc"]).code, 1);
    assert.equal(plan({ SEND_EMAIL_HOOK: "ON" }).code, 1);
    assert.equal(plan({ SEND_EMAIL_HOOK: "off" }).code, 0);
  });
});

for (const [file, source, name] of [
  ["deploy-staging.yml", staging, "Configure send-email on staging (function secrets)"],
  ["release.yml", deployJob, "Configure send-email in production (function secrets)"],
]) {
  describe(`${file}: secrets of send-email`, () => {
    const good = {
      SEND_EMAIL_HOOK_SECRET: SECRET,
      EMAIL_PROVIDER: "resend",
      EMAIL_FROM: "codes@example.test",
      RESEND_API_KEY: "re_fake_key",
      BREVO_API_KEY: "", // what the workflow's expression gives for any other sender
    };
    it("sets them through a file it removes, and prints none", () => {
      const result = bash(script(source, name), good);
      assert.equal(result.code, 0, result.out);
      assert.equal(
        result["captured.env"],
        `SEND_EMAIL_HOOK_SECRET=${SECRET}\nEMAIL_PROVIDER=resend\nEMAIL_FROM=codes@example.test\nRESEND_API_KEY=re_fake_key\n`,
      );
      assert.equal(result["runner/send-email.env"], "");
      for (const text of [result.out, result["log.txt"], result["summary.md"]]) {
        assert.ok(!text.includes(KEY) && !text.includes("re_fake_key"));
      }
    });
    it("passes the fallback sender's key only when that sender is chosen", () => {
      const expression = "BREVO_API_KEY: ${{ vars.EMAIL_PROVIDER == 'brevo' && secrets.BREVO_API_KEY || '' }}";
      assert.ok(source.includes(expression));
      const brevo = { ...good, EMAIL_PROVIDER: "brevo", RESEND_API_KEY: "", BREVO_API_KEY: "xkeysib-fake" };
      const result = bash(script(source, name), brevo);
      assert.equal(result.code, 0, result.out);
      assert.equal(
        result["captured.env"],
        `SEND_EMAIL_HOOK_SECRET=${SECRET}\nEMAIL_PROVIDER=brevo\nEMAIL_FROM=codes@example.test\nBREVO_API_KEY=xkeysib-fake\n`,
      );
      for (const text of [result.out, result["log.txt"], result["summary.md"]]) assert.ok(!text.includes("xkeysib"));
      for (const bad of [{ BREVO_API_KEY: "" }, { EMAIL_FROM: "" }, { BREVO_API_KEY: "x\nEVIL=1" }]) {
        const refused = bash(script(source, name), { ...brevo, ...bad });
        assert.equal(refused.code, 1);
        assert.doesNotMatch(refused["log.txt"], /secrets set/);
      }
    });
    it("sets nothing when a value is missing or malformed", () => {
      for (const bad of [
        { SEND_EMAIL_HOOK_SECRET: "" },
        { SEND_EMAIL_HOOK_SECRET: `${SECRET}\nEVIL=1` },
        { EMAIL_PROVIDER: "test" },
        { EMAIL_PROVIDER: "" },
        { RESEND_API_KEY: "" },
        { RESEND_API_KEY: "re_x\nEVIL=1" },
        { EMAIL_FROM: "" },
      ]) {
        const result = bash(script(source, name), { ...good, ...bad });
        assert.equal(result.code, 1, JSON.stringify(Object.keys(bad)));
        assert.doesNotMatch(result["log.txt"], /secrets set/);
      }
    });
  });
}

describe("the sender's daily limit is shared by staging and production", () => {
  const none = { RESEND_API_KEY: "", BREVO_API_KEY: "", EMAIL_FROM: "" };
  const env = { SEND_EMAIL_HOOK_SECRET: SECRET, EMAIL_PROVIDER: "disabled", ...none };
  it("staging takes 10 a day before the function gets a sender, but keeps a value somebody chose", () => {
    const log = bash(script(staging, "Configure send-email on staging (function secrets)"), env)["log.txt"];
    assert.match(
      log,
      /db query --remote .*set email_sends_per_day = 10, email_sends_kept_for_members = 3 where id and email_sends_per_day = 90 and email_sends_kept_for_members = 30\n.*secrets set/,
    );
  });
  it("a release never touches production's", () => assert.doesNotMatch(release, /email_sends_per_day/));
});

describe("release.yml: production without phone codes", () => {
  const inOrder = (source, wanted) =>
    assert.deepEqual(names(source).filter((name) => wanted.includes(name)), wanted);
  const settings = "Check the settings of this release";
  const still = "Check that the Send Email hook is still on";

  it("checks settings, project and Auth before the first change", () => {
    assert.equal(names(deployJob)[0], settings);
    inOrder(deployJob, [
      settings,
      "Check the production project and its backup",
      "Check that nobody can sign up past our rules",
      "Check that this release has the send-email function",
      "Create the tag",
      "Apply migrations and deploy Edge Functions",
      "Configure notifications in production (function secrets, Vault)",
      "Configure send-email in production (function secrets)",
      "Check that the functions have their secrets",
      "Build and stage the production deployment (no domain yet)",
    ]);
    assert.match(step(deployJob, "Build and stage the production deployment (no domain yet)"), /NEXT_PUBLIC_VAPID_PUBLIC_KEY: \$\{\{ secrets\.VAPID_PUBLIC_KEY \}\}/);
  });

  it("stops without the send-email function", () => {
    const text = script(deployJob, "Check that this release has the send-email function");
    assert.equal(bash(text).code, 1);
    assert.equal(bash(text, {}, ["supabase/functions/send-email/index.ts"]).code, 0);
  });

  it("notify gets its secrets, then both Vault entries at once; a bad value changes nothing", () => {
    const text = script(deployJob, "Configure notifications in production (function secrets, Vault)");
    const good = {
      NOTIFY_SECRET: "n".repeat(40),
      VAPID_PUBLIC_KEY: `B${"p".repeat(86)}`,
      VAPID_PRIVATE_KEY: "k".repeat(43),
      VAPID_SUBJECT: "https://mahol.example.test",
    };
    const result = bash(text, good);
    assert.equal(result.code, 0, result.out);
    assert.match(result["captured.env"], /^NOTIFY_SECRET=n{40}$/m);
    assert.equal(result["captured.sql"].match(/^do \$\$/gm).length, 1);
    for (const name of ["notify_url", "notify_secret"]) assert.ok(result["captured.sql"].includes(`'${name}'`));
    assert.ok(!`${result.out}${result["log.txt"]}`.includes(good.NOTIFY_SECRET));
    for (const name of Object.keys(good)) {
      const bad = bash(text, { ...good, [name]: "" });
      assert.equal(bad.code, 1);
      assert.equal(bad["log.txt"], "");
    }
  });

  it("never switches the Send Email hook off: not in a failed release, not in a rollback", () => {
    assert.doesNotMatch(release, /hook_send_email|SEND_EMAIL_HOOK=off|--email-off/);
    // The one script here that changes Auth knows the Send SMS hook only.
    const sms = readFileSync(new URL("./release-send-sms-hook.mjs", import.meta.url), "utf8");
    assert.doesNotMatch(sms, /send_email/);
    inOrder(deployJob, ["Roll production web back to the previous deployment", still, "Page the owner (P1 issue)"]);
    assert.match(step(deployJob, still), /if: failure\(\)\n {8}run: .*check-functions-ready\.mjs --hook-only\n/);
    inOrder(rollbackJob, ["Return production web to the deployment built for the tag", still]);
    assert.match(step(rollbackJob, still), /run: node main-scripts\/scripts\/supabase\/check-functions-ready\.mjs send-email/);
  });

  it("a rollback puts the web back unless phone sign-in is known to be on; send-sms can't stop it", () => {
    const web = step(rollbackJob, "Return production web to the deployment built for the tag");
    assert.ok(web.includes("if: ${{ !cancelled() && (success() || steps.sms_off.outputs.phone_codes != 'on') }}\n"));
    assert.match(step(rollbackJob, "Turn the Send SMS hook off"), /id: sms_off\n {8}env:\n {10}ROLLBACK: "true"\n/);
    const answers = "Check the send-sms function answers";
    assert.match(step(rollbackJob, answers), /&& steps\.sms_off\.outputs\.phone_codes == 'on'\n/);
    assert.match(step(deployJob, answers), /&& steps\.sms\.outputs\.hook == 'true'\n/);
    for (const job of [deployJob, rollbackJob]) {
      assert.match(step(job, "Look at the send-sms function (phone codes are off)"), /--warn send-sms\n/);
    }
  });

  it("gives the settings check names, never every variable", () => {
    assert.doesNotMatch(release, /toJSON\((vars|secrets)\)/);
    for (const name of [...REQUIRED_VARS, ...REQUIRED_SECRETS]) {
      const inJob = deployJob.slice(0, deployJob.indexOf("    steps:"));
      assert.ok(`${inJob}${step(deployJob, settings)}`.includes(` ${name}: \${{ `), name);
    }
    for (const name of FORBIDDEN) {
      assert.ok(step(deployJob, settings).includes(`${name}_SET: \${{ secrets.${name} != '' || vars.${name} != '' }}`));
    }
    const prints = step(release, "Fingerprint staging's settings").split("\n\n")[0];
    assert.doesNotMatch(prints, /secrets\.SUPABASE_DB_PASSWORD/);
    for (const name of [...Object.values(NEVER_STAGINGS), ...Object.values(VERCEL_VS_STAGING)]) {
      assert.ok(prints.includes(` ${name}: \${{ `), name);
    }
  });

  it("both deploys make the signed call, which also records the sender the sign-in page asks for", () => {
    for (const [job, name] of [
      [staging, "Check the Send Email hook on staging"],
      [deployJob, "Check that the functions have their secrets"],
    ]) {
      const check = step(job, name);
      assert.match(check, /check-functions-ready\.mjs .*send-email\n/, name);
      assert.ok(check.includes(" SEND_EMAIL_HOOK_SECRET: ${{ secrets.SEND_EMAIL_HOOK_SECRET }}\n"), name);
    }
  });

  it("deploys send-email without the gateway's JWT check everywhere", () => {
    const loops = `${staging}${release}`.match(/case "\$name" in send-email\|send-sms\|/g) ?? [];
    assert.equal(loops.length, 3);
  });
});
