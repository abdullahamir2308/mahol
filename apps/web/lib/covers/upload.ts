import { COVER_BUCKET, coverBasePath, coverObjectName, newCoverKey } from "@mahol/core";
import { supabasePublicEnv } from "@/lib/supabase/env";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { EncodedCover } from "./process";

/**
 * Uploads both cover variants to `plan-covers/<planId>/<key>-{800,1600}.webp` with the signed-in
 * host's own session (storage RLS decides; never the service role). Uses XHR for real upload
 * progress, which supabase-js doesn't expose.
 */
export type UploadProgress = (percent: number) => void;

export class CoverUploadError extends Error {
  constructor(public readonly status: number) {
    super(`cover upload failed (${status})`);
    this.name = "CoverUploadError";
  }
}

function put(
  url: string,
  blob: Blob,
  headers: Record<string, string>,
  onProgress: (loaded: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(blob.size);
        resolve();
      } else reject(new CoverUploadError(xhr.status));
    };
    xhr.onerror = () => reject(new CoverUploadError(0));
    xhr.send(blob);
  });
}

function randomKey(): string {
  return newCoverKey((bytes) => crypto.getRandomValues(bytes));
}

/** Returns the random key of the new upload (the server action stores `<planId>/<key>`). */
export async function uploadCover(
  planId: string,
  encoded: EncodedCover,
  onProgress: UploadProgress,
): Promise<string> {
  const client = createSupabaseBrowserClient();
  const { data } = await client.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new CoverUploadError(401);
  const { url, key: apiKey } = supabasePublicEnv();
  const key = randomKey();
  const base = coverBasePath(planId, key);
  const total = encoded[800].size + encoded[1600].size;
  let done = 0;
  for (const width of [800, 1600] as const) {
    const blob = encoded[width];
    const name = coverObjectName(base, width)
      .split("/")
      .map((s) => encodeURIComponent(s))
      .join("/");
    const start = done;
    await put(
      `${url.replace(/\/+$/, "")}/storage/v1/object/${COVER_BUCKET}/${name}`,
      blob,
      {
        authorization: `Bearer ${token}`,
        apikey: apiKey,
        "content-type": "image/webp",
        "cache-control": "max-age=31536000",
        "x-upsert": "false",
      },
      (loaded) => onProgress(Math.min(99, Math.round(((start + loaded) / total) * 100))),
    );
    done += blob.size;
  }
  onProgress(100);
  return key;
}
