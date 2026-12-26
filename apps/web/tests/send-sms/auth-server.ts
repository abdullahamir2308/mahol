import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A second Supabase Auth server for the Send SMS hook and Google tests: the image, network, database and settings
 * of the LOCAL stack's own Auth container, with the HTTP hook switched on. The stack itself keeps the
 * Postgres hook (config.jsonc), so nothing else on it changes, and hosted Auth is what this resembles.
 */
const docker = (...args: string[]): string =>
  execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** The CLI project of the stack behind `apiUrl`: the one whose gateway publishes that port. */
function stackProject(apiUrl: string): string {
  const port = new URL(apiUrl).port;
  const project = docker(
    "ps",
    "--filter",
    `publish=${port}`,
    "--format",
    '{{.Label "com.supabase.cli.project"}}',
  ).split("\n")[0];
  if (!project) throw new Error(`no local Supabase stack publishes port ${port}`);
  return project;
}

/** Runs SQL as postgres in that stack's database: for the private schema, which the API doesn't expose. */
export function stackSql(apiUrl: string, sql: string): string {
  const db = `supabase_db_${stackProject(apiUrl)}`;
  return docker("exec", db, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-qAtc", sql);
}

export interface AuthServer {
  url: string;
  logs(): string;
  stop(): void;
}

export async function startAuthServer(
  apiUrl: string,
  overrides: Record<string, string>,
  /** Extra arguments for `docker run`, such as a mounted file. */
  dockerArgs: readonly string[] = [],
): Promise<AuthServer> {
  const source = `supabase_auth_${stackProject(apiUrl)}`;
  const [inspected] = JSON.parse(docker("inspect", source)) as [
    {
      Config: { Env: string[]; Image: string };
      NetworkSettings: { Networks: Record<string, unknown> };
    },
  ];
  const env = Object.fromEntries(
    inspected.Config.Env.map((line) => {
      const at = line.indexOf("=");
      return [line.slice(0, at), line.slice(at + 1)];
    }),
  );
  delete env.PATH;
  Object.assign(env, overrides);
  const id = docker(
    "run",
    "--detach",
    "--rm",
    "--label",
    "mahol.test=send-sms",
    "--network",
    Object.keys(inspected.NetworkSettings.Networks)[0]!,
    // Docker Desktop has this name already; on Linux (CI) it must be added.
    "--add-host",
    "host.docker.internal:host-gateway",
    "--publish",
    "127.0.0.1::9999",
    ...Object.entries(env).flatMap(([name, value]) => ["--env", `${name}=${value}`]),
    ...dockerArgs,
    inspected.Config.Image,
    "auth",
  );
  const server: AuthServer = {
    url: `http://127.0.0.1:${docker("port", id, "9999/tcp").split("\n")[0]!.split(":").pop()}`,
    logs: () => {
      // Auth logs to stderr.
      return execFileSync("docker", ["logs", id], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    },
    stop: () => void docker("rm", "--force", id),
  };
  for (let attempt = 0; attempt < 60; attempt++) {
    const up = await fetch(`${server.url}/health`).then(
      (response) => response.ok,
      () => false,
    );
    if (up) return server;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  server.stop();
  throw new Error("the test Auth server did not become healthy");
}

export interface HookServer {
  /** How the Auth container reaches it. Auth accepts plain http for this host only. */
  uri: string;
  /** Every request Auth made, as received. */
  requests: Request[];
  close(): Promise<void>;
}

/** Serves an Edge Function handler on a free port, recording a copy of every request. */
export async function serveHook(
  handler: (request: Request) => Promise<Response>,
): Promise<HookServer> {
  const requests: Request[] = [];
  const server: Server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => {
      const request = new Request("http://hook.test/send-sms", {
        method: incoming.method,
        headers: Object.entries(incoming.headers).map(([k, v]): [string, string] => [k, String(v)]),
        ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
      });
      requests.push(request.clone());
      void handler(request).then(async (response) => {
        outgoing.writeHead(response.status, Object.fromEntries(response.headers));
        outgoing.end(await response.text());
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  return {
    uri: `http://host.docker.internal:${(server.address() as AddressInfo).port}/send-sms`,
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
