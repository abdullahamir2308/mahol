import { execFileSync } from "node:child_process";
import { createSign, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Google as Supabase Auth sees it, with a signing key of the test. Auth asks accounts.google.com for the public
 * keys that every proof is checked with, and that address can't be configured. So the test Auth server gets a
 * proxy (HTTPS_PROXY) that answers for Google's two hosts with its own certificate, which that one container
 * trusts (SSL_CERT_FILE). Nothing reaches Google, and nothing on this machine trusts the certificate.
 */
const HOSTS = ["accounts.google.com", "www.googleapis.com"];
const KEY_ID = "mahol-test-key";
export const GOOGLE_CLIENT_ID = "mahol-local-test.apps.googleusercontent.com";

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

export interface FakeGoogle {
  /** For startAuthServer. */
  env: Record<string, string>;
  dockerArgs: string[];
  /** A proof as Google signs it. `claims` replaces single values. */
  proof(claims: Record<string, unknown>): string;
  close(): Promise<void>;
}

export async function startFakeGoogle(): Promise<FakeGoogle> {
  const dir = mkdtempSync(join(tmpdir(), "mahol-google-"));
  const at = (name: string) => join(dir, name);
  execFileSync(
    "openssl",
    [
      ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2"],
      ...["-keyout", at("key.pem"), "-out", at("cert.pem"), "-subj", "/CN=mahol-test"],
      ...["-addext", `subjectAltName=${HOSTS.map((host) => `DNS:${host}`).join(",")}`],
    ],
    // Git Bash would turn "/CN=..." into a Windows path.
    { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1", MSYS2_ARG_CONV_EXCL: "*" } },
  );
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const answers: Record<string, unknown> = {
    "/.well-known/openid-configuration": {
      issuer: "https://accounts.google.com",
      authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
      token_endpoint: "https://oauth2.googleapis.com/token",
      jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
      id_token_signing_alg_values_supported: ["RS256"],
    },
    "/oauth2/v3/certs": {
      keys: [{ ...publicKey.export({ format: "jwk" }), kid: KEY_ID, alg: "RS256", use: "sig" }],
    },
  };
  const google = createHttpsServer(
    { key: readFileSync(at("key.pem")), cert: readFileSync(at("cert.pem")) },
    (request, response) => {
      const answer = answers[request.url ?? ""];
      response.writeHead(answer ? 200 : 404, { "content-type": "application/json" });
      response.end(JSON.stringify(answer ?? {}));
    },
  );
  await new Promise<void>((resolve) => google.listen(0, "127.0.0.1", resolve));
  const proxy = createHttpServer();
  proxy.on("connect", (request, socket) => {
    socket.on("error", () => {});
    if (!HOSTS.includes((request.url ?? "").split(":")[0]!)) return void socket.destroy();
    const upstream = connect((google.address() as AddressInfo).port, "127.0.0.1", () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.pipe(socket).pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
  });
  await new Promise<void>((resolve) => proxy.listen(0, "0.0.0.0", resolve));

  return {
    env: {
      HTTPS_PROXY: `http://host.docker.internal:${(proxy.address() as AddressInfo).port}`,
      SSL_CERT_FILE: "/mahol-test-ca.pem",
    },
    dockerArgs: ["--volume", `${at("cert.pem")}:/mahol-test-ca.pem:ro`],
    proof(claims) {
      const now = Math.floor(Date.now() / 1000);
      const head = base64url({ alg: "RS256", kid: KEY_ID, typ: "JWT" });
      const body = base64url({
        iss: "https://accounts.google.com",
        aud: GOOGLE_CLIENT_ID,
        azp: GOOGLE_CLIENT_ID,
        iat: now,
        exp: now + 3600,
        email_verified: true,
        ...claims,
      });
      const signature = createSign("RSA-SHA256").update(`${head}.${body}`).sign(privateKey);
      return `${head}.${body}.${signature.toString("base64url")}`;
    },
    async close() {
      proxy.closeAllConnections();
      google.closeAllConnections();
      await Promise.all([
        new Promise((resolve) => proxy.close(resolve)),
        new Promise((resolve) => google.close(resolve)),
      ]);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
