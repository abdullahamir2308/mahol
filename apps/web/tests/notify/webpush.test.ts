import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import {
  base64UrlDecode,
  base64UrlEncode,
  concatBytes,
  utf8,
  type Bytes,
} from "../../../../supabase/functions/_shared/encoding.ts";
import {
  classifyStatus,
  isCredentialRejection,
  encryptPayload,
  MAX_PLAINTEXT_BYTES,
  sendWebPush,
  vapidAuthorization,
  vapidConfigProblem,
  type VapidKeys,
} from "../../../../supabase/functions/_shared/webpush.ts";
import { generateVapidKeys } from "../../../../supabase/functions/_scripts/vapid-generate.mjs";

/** RFC 8291 appendix A: the one authoritative test vector for aes128gcm Web Push encryption. */
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  asPublic:
    "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  uaPublic:
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  uaSharedValue: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

/** Builds a Web Crypto ECDH key pair from the raw private scalar and uncompressed public point. */
async function ecdhPair(privateB64: string, publicB64: string): Promise<CryptoKeyPair> {
  const pub = base64UrlDecode(publicB64);
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: base64UrlEncode(pub.slice(1, 33)),
    y: base64UrlEncode(pub.slice(33, 65)),
  };
  const algorithm = { name: "ECDH", namedCurve: "P-256" } as const;
  return {
    publicKey: await crypto.subtle.importKey("jwk", jwk, algorithm, true, []),
    privateKey: await crypto.subtle.importKey("jwk", { ...jwk, d: privateB64 }, algorithm, true, [
      "deriveBits",
    ]),
  };
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8),
  );
}

/**
 * What a browser does on receipt (RFC 8291 section 3.4), written independently of the code under
 * test so a round trip proves the two ends agree.
 */
async function decryptAsBrowser(
  body: Bytes,
  uaPrivate: string,
  uaPublic: string,
  uaSharedValue: string,
): Promise<string> {
  const salt = body.slice(0, 16);
  const recordSize = new DataView(body.buffer, body.byteOffset).getUint32(16);
  const idLength = body[20] as number;
  const asPublic = body.slice(21, 21 + idLength);
  const ciphertext = body.slice(21 + idLength);
  expect(recordSize).toBe(4096);

  const ua = await ecdhPair(uaPrivate, uaPublic);
  const asKey = await crypto.subtle.importKey(
    "raw",
    asPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const secret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, ua.privateKey, 256),
  );
  const ikm = await hkdf(
    base64UrlDecode(uaSharedValue),
    secret,
    concatBytes(utf8("WebPush: info\0"), base64UrlDecode(uaPublic), asPublic),
    32,
  );
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const record = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aes, ciphertext),
  );
  const end = record.lastIndexOf(2);
  return new TextDecoder().decode(record.slice(0, end));
}

async function newSubscriber() {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const publicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const auth = base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));
  return { private: jwk.d as string, p256dh: base64UrlEncode(publicRaw), auth };
}

describe("encryptPayload (RFC 8291)", () => {
  it("reproduces the RFC 8291 appendix A example byte for byte", async () => {
    const body = await encryptPayload(
      utf8(RFC.plaintext),
      { p256dh: RFC.uaPublic, auth: RFC.uaSharedValue },
      { salt: base64UrlDecode(RFC.salt), senderKeys: await ecdhPair(RFC.asPrivate, RFC.asPublic) },
    );
    expect(base64UrlEncode(body)).toBe(RFC.body);
  });

  it("decrypts the RFC example the way a browser does", async () => {
    const text = await decryptAsBrowser(
      base64UrlDecode(RFC.body),
      RFC.uaPrivate,
      RFC.uaPublic,
      RFC.uaSharedValue,
    );
    expect(text).toBe(RFC.plaintext);
  });

  it("round-trips Urdu text with a fresh salt and sender key each time", async () => {
    const subscriber = await newSubscriber();
    const message = JSON.stringify({
      title: "آپ جا رہے ہیں",
      body: "{plan} میں آپ کی جگہ پکی ہو گئی ہے۔",
    });
    const a = await encryptPayload(utf8(message), subscriber);
    const b = await encryptPayload(utf8(message), subscriber);
    expect(base64UrlEncode(a)).not.toBe(base64UrlEncode(b));
    for (const body of [a, b]) {
      expect(
        await decryptAsBrowser(body, subscriber.private, subscriber.p256dh, subscriber.auth),
      ).toBe(message);
    }
  });

  it("accepts the largest payload the push services must carry and refuses one byte more", async () => {
    const subscriber = await newSubscriber();
    const body = await encryptPayload(new Uint8Array(MAX_PLAINTEXT_BYTES).fill(97), subscriber);
    expect(body.length).toBeLessThanOrEqual(4096);
    await expect(
      encryptPayload(new Uint8Array(MAX_PLAINTEXT_BYTES + 1), subscriber),
    ).rejects.toThrow("payload_too_large");
  });

  it("rejects malformed subscription keys", async () => {
    const subscriber = await newSubscriber();
    await expect(encryptPayload(utf8("x"), { ...subscriber, p256dh: "AAAA" })).rejects.toThrow(
      "invalid_p256dh",
    );
    await expect(encryptPayload(utf8("x"), { ...subscriber, auth: "AAAA" })).rejects.toThrow(
      "invalid_auth",
    );
  });
});

describe("VAPID (RFC 8292)", () => {
  async function verifyJwt(token: string, publicKey: string) {
    const [header, claims, signature] = token.split(".") as [string, string, string];
    const pub = base64UrlDecode(publicKey);
    const key = await crypto.subtle.importKey(
      "jwk",
      {
        kty: "EC",
        crv: "P-256",
        x: base64UrlEncode(pub.slice(1, 33)),
        y: base64UrlEncode(pub.slice(33, 65)),
      },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      base64UrlDecode(signature),
      utf8(`${header}.${claims}`),
    );
    const json = (part: string) => JSON.parse(new TextDecoder().decode(base64UrlDecode(part)));
    return {
      valid,
      header: json(header),
      claims: json(claims),
      signatureLength: base64UrlDecode(signature).length,
    };
  }

  it("signs an ES256 JWT for the push service origin that the public key verifies", async () => {
    const keys = await generateVapidKeys();
    const vapid: VapidKeys = { ...keys, subject: "mailto:ops@example.test" };
    const now = Date.UTC(2027, 0, 1, 12, 0, 0);
    const header = await vapidAuthorization(
      "https://fcm.googleapis.com/fcm/send/abc123",
      vapid,
      now,
    );

    const match = /^vapid t=([\w-]+\.[\w-]+\.[\w-]+), k=([\w-]+)$/.exec(header);
    expect(match).not.toBeNull();
    expect(match?.[2]).toBe(keys.publicKey);
    const jwt = await verifyJwt(match?.[1] as string, keys.publicKey);
    expect(jwt.valid).toBe(true);
    expect(jwt.signatureLength).toBe(64); // raw r||s, not DER
    expect(jwt.header).toEqual({ typ: "JWT", alg: "ES256" });
    expect(jwt.claims).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: now / 1000 + 12 * 3600,
      sub: "mailto:ops@example.test",
    });
  });

  it("flags unusable configuration without echoing key material", async () => {
    const good = { subject: "https://mahol-staging.vercel.app", publicKey: "", privateKey: "" };
    expect(await vapidConfigProblem({ ...good, subject: "" })).toMatch(/VAPID_SUBJECT/);
    expect(await vapidConfigProblem({ ...good, subject: "ops@example.test" })).toMatch(
      /VAPID_SUBJECT/,
    );
    expect(await vapidConfigProblem({ ...good, publicKey: "AAAA", privateKey: "x" })).toMatch(
      /VAPID_PUBLIC_KEY/,
    );
    const keys = await generateVapidKeys();
    expect(await vapidConfigProblem({ ...good, ...keys })).toBeNull();
    const problem = await vapidConfigProblem({
      ...good,
      publicKey: keys.publicKey,
      privateKey: "AAAA",
    });
    expect(problem).toMatch(/VAPID_PRIVATE_KEY/);
    expect(problem).not.toContain(keys.publicKey);
  });

  it("catches a private key that belongs to a different public key", async () => {
    const good = { subject: "https://mahol-staging.vercel.app" };
    const first = await generateVapidKeys();
    const second = await generateVapidKeys();
    // Each value is well formed on its own (32 and 65 bytes), only the pair is wrong.
    const problem = await vapidConfigProblem({
      ...good,
      publicKey: first.publicKey,
      privateKey: second.privateKey,
    });
    expect(problem).toMatch(/does not belong|not a usable/);
    expect(problem).not.toContain(first.publicKey);
    expect(problem).not.toContain(second.privateKey);
    // The pair check is symmetric: the matching halves still pass.
    expect(await vapidConfigProblem({ ...good, ...second })).toBeNull();
  });

  it("rejects a public key that is not a point on the curve", async () => {
    const keys = await generateVapidKeys();
    const offCurve = base64UrlEncode(new Uint8Array([4, ...new Uint8Array(64).fill(1)]));
    expect(
      await vapidConfigProblem({
        subject: "mailto:ops@example.test",
        publicKey: offCurve,
        privateKey: keys.privateKey,
      }),
    ).toMatch(/not a usable P-256 key pair/);
  });
});

describe("classifyStatus", () => {
  it.each([
    [201, "ok"],
    [202, "ok"],
    [404, "gone"],
    [410, "gone"],
    [400, "rejected"],
    [413, "rejected"],
    [302, "rejected"],
    [401, "retry"],
    [403, "retry"],
    [408, "retry"],
    [429, "retry"],
    [500, "retry"],
    [503, "retry"],
  ])("HTTP %i is %s", (status, kind) => {
    expect(classifyStatus(status).kind).toBe(kind);
  });

  it("treats only 404 and 410 as a dead subscription", () => {
    const gone = [200, 201, 400, 401, 403, 404, 405, 408, 410, 413, 429, 500, 502, 503].filter(
      (status) => classifyStatus(status).kind === "gone",
    );
    expect(gone).toEqual([404, 410]);
  });

  it("recognises a refusal of our VAPID credentials, and nothing else", () => {
    expect(isCredentialRejection(classifyStatus(401))).toBe(true);
    expect(isCredentialRejection(classifyStatus(403))).toBe(true);
    for (const status of [201, 400, 404, 410, 413, 429, 503]) {
      expect(isCredentialRejection(classifyStatus(status)), String(status)).toBe(false);
    }
    expect(isCredentialRejection({ kind: "retry", status: null, reason: "timeout" })).toBe(false);
  });
});

describe("sendWebPush over real HTTP", () => {
  async function pushService(respond: (req: IncomingMessage, body: Buffer) => number) {
    const received: {
      headers: IncomingMessage["headers"];
      body: Buffer;
      url: string | undefined;
    }[] = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        received.push({ headers: req.headers, body, url: req.url });
        res.statusCode = respond(req, body);
        res.end();
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    return {
      endpoint: `http://127.0.0.1:${port}/push/abc`,
      received,
      close: () => new Promise<void>((done) => server.close(() => done())),
    };
  }

  it("delivers an encrypted, VAPID-signed message that the browser can read", async () => {
    const subscriber = await newSubscriber();
    const keys = await generateVapidKeys();
    const vapid: VapidKeys = { ...keys, subject: "mailto:ops@example.test" };
    const service = await pushService(() => 201);
    try {
      const payload = JSON.stringify({ v: 1, title: "Plan updated", url: "/p/123" });
      const outcome = await sendWebPush(
        { endpoint: service.endpoint, p256dh: subscriber.p256dh, auth: subscriber.auth },
        payload,
        vapid,
        { ttl: 3600, urgency: "high" },
      );
      expect(outcome).toEqual({ kind: "ok", status: 201 });

      const [request] = service.received;
      expect(request?.url).toBe("/push/abc");
      expect(request?.headers["content-encoding"]).toBe("aes128gcm");
      expect(request?.headers["content-type"]).toBe("application/octet-stream");
      expect(request?.headers.ttl).toBe("3600");
      expect(request?.headers.urgency).toBe("high");
      expect(request?.headers.authorization).toMatch(/^vapid t=.+, k=/);
      const text = await decryptAsBrowser(
        new Uint8Array(request?.body as Buffer),
        subscriber.private,
        subscriber.p256dh,
        subscriber.auth,
      );
      expect(text).toBe(payload);
    } finally {
      await service.close();
    }
  });

  it("maps push-service answers to outcomes", async () => {
    const subscriber = await newSubscriber();
    const keys = await generateVapidKeys();
    const vapid: VapidKeys = { ...keys, subject: "mailto:ops@example.test" };
    for (const [status, kind] of [
      [410, "gone"],
      [400, "rejected"],
      [403, "retry"],
      [503, "retry"],
    ] as const) {
      const service = await pushService(() => status);
      try {
        const outcome = await sendWebPush(
          { endpoint: service.endpoint, p256dh: subscriber.p256dh, auth: subscriber.auth },
          "{}",
          vapid,
        );
        expect(outcome).toMatchObject({ kind, status });
      } finally {
        await service.close();
      }
    }
  });

  it("treats a network failure as retryable and never leaks the endpoint into the reason", async () => {
    const subscriber = await newSubscriber();
    const keys = await generateVapidKeys();
    const vapid: VapidKeys = { ...keys, subject: "mailto:ops@example.test" };
    const outcome = await sendWebPush(
      {
        endpoint: "https://fcm.googleapis.com/fcm/send/SECRET-TOKEN",
        p256dh: subscriber.p256dh,
        auth: subscriber.auth,
      },
      "{}",
      vapid,
      {},
      {
        fetch: () =>
          Promise.reject(
            new TypeError("fetch failed: https://fcm.googleapis.com/fcm/send/SECRET-TOKEN"),
          ),
      },
    );
    expect(outcome.kind).toBe("retry");
    expect(JSON.stringify(outcome)).not.toContain("SECRET-TOKEN");
  });

  it("calls a subscription with unusable keys gone, and an oversized payload rejected", async () => {
    const subscriber = await newSubscriber();
    const keys = await generateVapidKeys();
    const vapid: VapidKeys = { ...keys, subject: "mailto:ops@example.test" };
    const fetchNever = () => Promise.reject(new Error("must not be called"));
    const target = {
      endpoint: "https://fcm.googleapis.com/fcm/send/x",
      p256dh: subscriber.p256dh,
      auth: subscriber.auth,
    };

    expect(
      await sendWebPush({ ...target, p256dh: "not-a-key" }, "{}", vapid, {}, { fetch: fetchNever }),
    ).toMatchObject({ kind: "gone" });
    expect(
      await sendWebPush(
        target,
        "x".repeat(MAX_PLAINTEXT_BYTES + 1),
        vapid,
        {},
        { fetch: fetchNever },
      ),
    ).toMatchObject({ kind: "rejected", status: 413 });
  });
});
