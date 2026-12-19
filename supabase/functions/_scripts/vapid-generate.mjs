// Generates a VAPID key pair (RFC 8292) for Web Push. Nothing here is ever committed.
//
//   pnpm --filter @mahol/web vapid:generate                    prints both keys (for a person to paste into secret prompts)
//   pnpm --filter @mahol/web vapid:generate --out supabase/functions/.env
//                                                              writes them to a gitignored file and prints only the public key
//
// Where the keys go (docs/runbooks/notifications.md):
//   VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY   Supabase function secrets (staging.yml sets them from GitHub secrets)
//   NEXT_PUBLIC_VAPID_PUBLIC_KEY           the web app's environment (same value as the public key)
//
// Equivalent without this repo: `npx web-push generate-vapid-keys`.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** @returns {Promise<{ publicKey: string; privateKey: string }>} base64url, 65 and 32 bytes */
export async function generateVapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x, "base64url"),
    Buffer.from(jwk.y, "base64url"),
  ]);
  return { publicKey: point.toString("base64url"), privateKey: jwk.d };
}

/** Sets or appends KEY=value lines in dotenv text, leaving every other line alone. */
export function upsertEnv(text, entries) {
  const lines = text === "" ? [] : text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  for (const [key, value] of Object.entries(entries)) {
    const at = lines.findIndex((line) => line.startsWith(`${key}=`));
    if (at === -1) lines.push(`${key}=${value}`);
    else lines[at] = `${key}=${value}`;
  }
  return `${lines.join("\n")}\n`;
}

function isGitIgnored(path) {
  // Exit 0 = ignored, 1 = not ignored, 128 = not a repository or no such directory (treated as not ignored).
  const result = spawnSync("git", ["check-ignore", "-q", path], {
    cwd: dirname(path),
    stdio: "ignore",
  });
  return result.status === 0;
}

export async function main(argv) {
  const args = argv.filter((arg) => arg !== "--");
  const outIndex = args.indexOf("--out");
  const keys = await generateVapidKeys();

  if (outIndex === -1) {
    process.stderr.write(
      "Paste these into the secret prompts yourself (supabase secrets set / gh secret set). The private key must stay secret; do not commit or share it.\n",
    );
    process.stdout.write(
      [
        `VAPID_PUBLIC_KEY=${keys.publicKey}`,
        `VAPID_PRIVATE_KEY=${keys.privateKey}`,
        `NEXT_PUBLIC_VAPID_PUBLIC_KEY=${keys.publicKey}`,
        "",
      ].join("\n"),
    );
    return 0;
  }

  const target = args[outIndex + 1];
  if (!target) {
    console.error("--out needs a file path, for example supabase/functions/.env");
    return 2;
  }
  const file = resolve(process.env.INIT_CWD ?? process.cwd(), target);
  if (!isGitIgnored(file)) {
    console.error(
      `Refusing to write secrets to ${target}: git does not ignore it. Use supabase/functions/.env.`,
    );
    return 1;
  }
  const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (/^VAPID_PRIVATE_KEY=.+/m.test(existing) && !args.includes("--force")) {
    console.error(
      `${target} already has a VAPID_PRIVATE_KEY. Existing subscriptions only work with the old key; pass --force to replace it.`,
    );
    return 1;
  }
  writeFileSync(
    file,
    upsertEnv(existing, { VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey }),
  );
  try {
    chmodSync(file, 0o600);
  } catch {
    // Not supported on every filesystem (Windows).
  }
  process.stdout.write(
    `Wrote VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to ${target}.\nPublic key (also NEXT_PUBLIC_VAPID_PUBLIC_KEY): ${keys.publicKey}\n`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
