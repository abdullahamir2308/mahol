import type {
  CoverUploadTarget,
  CreateCoverUploadResult,
} from "@/app/(shell)/create/cover-actions";
import type { CoverFormat } from "@mahol/core";
import type { EncodedCover } from "./process";

/**
 * Uploads both cover variants to `plan-covers/<planId>/<key>-{800,1600}.webp` (or `.jpg`) through signed
 * upload URLs the server creates with the host's own session (storage RLS decides; never the
 * service role). XHR for real upload progress; no Supabase client in the browser bundle.
 */
export type UploadProgress = (percent: number) => void;

export class CoverUploadError extends Error {
  constructor(public readonly status: number) {
    super(`cover upload failed (${status})`);
    this.name = "CoverUploadError";
  }
}

/** PUT to a Supabase signed upload URL (the same multipart body supabase-js sends). */
function put(url: string, blob: Blob, onProgress: (loaded: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const body = new FormData();
    body.append("cacheControl", "31536000");
    body.append("", blob);
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.min(e.loaded, blob.size));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(blob.size);
        resolve();
      } else reject(new CoverUploadError(xhr.status));
    };
    xhr.onerror = () => reject(new CoverUploadError(0));
    xhr.send(body);
  });
}

/**
 * Returns the random key of the new upload (the server action stores `<planId>/<key>`).
 * `createUpload` is the server action (passed in so this module stays testable).
 */
export async function uploadCover(
  planId: string,
  encoded: EncodedCover,
  onProgress: UploadProgress,
  createUpload: (input: {
    planId: string;
    format: CoverFormat;
  }) => Promise<CreateCoverUploadResult>,
): Promise<string> {
  const result = await createUpload({ planId, format: encoded.format });
  if (result.status !== "ok") {
    throw new CoverUploadError(result.code === "not_authenticated" ? 401 : 403);
  }
  const total = encoded[800].size + encoded[1600].size;
  let done = 0;
  const ordered: CoverUploadTarget[] = [...result.targets].sort((a, b) => a.width - b.width);
  for (const target of ordered) {
    const blob = encoded[target.width];
    const start = done;
    await put(target.url, blob, (loaded) =>
      onProgress(Math.min(99, Math.round(((start + loaded) / total) * 100))),
    );
    done += blob.size;
  }
  onProgress(100);
  return result.key;
}
