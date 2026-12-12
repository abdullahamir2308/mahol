"use client";

import { coverSource, COVER_SIZES } from "@/lib/covers/image";
import {
  CoverError,
  decodeCover,
  encodeCover,
  releaseCover,
  type DecodedCover,
} from "@/lib/covers/process";
import { autoLibraryPhoto, libraryFor, libraryPhoto, uploadVariantUrl } from "@/lib/covers/resolve";
import { uploadCover } from "@/lib/covers/upload";
import type { CoverChoice } from "@mahol/core";
import type {
  CoverLibraryItem,
  CoverPickerValue,
  CoverSource,
  CoverUploadError,
  CoverUploadStatus,
} from "@mahol/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createCoverUploadAction, setPlanCoverAction } from "../cover-actions";

/** What the plan has stored, for edit mode. */
export interface StoredCover {
  path: string | null;
  preset: string | null;
  color: string | null;
}

function initialValue(stored: StoredCover | null): CoverPickerValue {
  if (stored?.path) {
    return {
      kind: "upload",
      previewUrl: uploadVariantUrl(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", stored.path, 800),
      focus: { x: 50, y: 50 },
    };
  }
  if (stored?.preset && libraryPhoto(stored.preset)) return { kind: "preset", id: stored.preset };
  return { kind: "auto" };
}

/**
 * Cover state for S6: the picker's value, the decoded photo waiting to be uploaded, and the
 * upload itself (processing → ready → uploading → uploaded, or error with retry). Saving happens
 * after the plan row exists (`save(planId)`), so new plans upload into their own folder.
 */
export function useCover({
  planId,
  categorySlug,
  stored,
}: {
  planId: string | null;
  categorySlug: string | null;
  stored: StoredCover | null;
}) {
  const [chosen, setValue] = useState<CoverPickerValue>(() => initialValue(stored));
  const [decoded, setDecoded] = useState<DecodedCover | null>(null);
  const [status, setStatus] = useState<CoverUploadStatus>(stored?.path ? "uploaded" : "idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<CoverUploadError | null>(null);
  const [changed, setDirty] = useState(false);
  const decodedRef = useRef<DecodedCover | null>(null);
  useEffect(() => {
    decodedRef.current = decoded;
  }, [decoded]);
  // A preset from another category no longer fits once the category changes: back to automatic.
  const stale =
    chosen.kind === "preset" && categorySlug !== null && !chosen.id.startsWith(`${categorySlug}/`);
  const value: CoverPickerValue = useMemo(
    () => (stale ? { kind: "auto" } : chosen),
    [stale, chosen],
  );
  const dirty = changed || stale;

  useEffect(() => () => releaseCover(decodedRef.current), []);

  const library: CoverLibraryItem[] = useMemo(
    () =>
      categorySlug
        ? libraryFor(categorySlug).map((photo) => ({
            id: `${categorySlug}/${photo.n}`,
            image: coverSource(
              {
                kind: "library",
                slug: categorySlug,
                n: photo.n,
                color: photo.color,
                alt: photo.alt,
                auto: false,
              },
              COVER_SIZES.tile,
            )!,
            color: photo.color,
            alt: photo.alt,
          }))
        : [],
    [categorySlug],
  );

  const autoPreview = useMemo(() => {
    if (!planId || !categorySlug) return null;
    const photo = autoLibraryPhoto(planId, categorySlug);
    return photo ? (library.find((item) => item.id === `${photo.slug}/${photo.n}`) ?? null) : null;
  }, [planId, categorySlug, library]);

  const change = useCallback((next: CoverPickerValue) => {
    setValue((current) => {
      if (next.kind !== "upload" && current.kind === "upload") {
        releaseCover(decodedRef.current);
        setDecoded(null);
        setStatus("idle");
        setError(null);
      }
      return next;
    });
    setDirty(true);
  }, []);

  const pick = useCallback(async (file: File) => {
    setError(null);
    setStatus("processing");
    try {
      const next = await decodeCover(file);
      releaseCover(decodedRef.current);
      setDecoded(next);
      setValue({ kind: "upload", previewUrl: next.previewUrl, focus: { x: 50, y: 50 } });
      setStatus("ready");
      setDirty(true);
    } catch (e) {
      setStatus("error");
      setError(e instanceof CoverError ? e.code : "failed");
    }
  }, []);

  /** The cover as the card preview shows it (crop position included for a pending upload). */
  const preview: { image: CoverSource | null; color: string | null } = useMemo(() => {
    if (value.kind === "upload") {
      return {
        image: {
          src: value.previewUrl,
          width: decoded?.width ?? 1600,
          height: decoded?.height ?? 1200,
          position: decoded ? value.focus : undefined,
        },
        color: decoded?.color ?? stored?.color ?? null,
      };
    }
    const item =
      value.kind === "preset"
        ? library.find((i) => i.id === value.id)
        : (autoPreview ?? library[0] ?? null);
    return item ? { image: item.image, color: item.color } : { image: null, color: null };
  }, [value, decoded, library, autoPreview, stored]);

  /**
   * Stores the choice for a saved plan: uploads a pending photo first, then records it with the
   * server action (which removes the plan's older cover objects). Resolves true when done.
   */
  const save = useCallback(
    async (savedPlanId: string): Promise<boolean> => {
      if (!dirty) return true;
      setError(null);
      try {
        let choice: CoverChoice;
        if (value.kind === "upload") {
          if (!decoded) {
            // The stored upload is unchanged.
            setDirty(false);
            return true;
          }
          setStatus("uploading");
          setProgress(0);
          const encoded = await encodeCover(decoded, value.focus);
          const key = await uploadCover(savedPlanId, encoded, setProgress, createCoverUploadAction);
          choice = { kind: "upload", key, color: decoded.color, format: encoded.format };
        } else {
          choice = value.kind === "preset" ? { kind: "preset", id: value.id } : { kind: "auto" };
        }
        const result = await setPlanCoverAction({ planId: savedPlanId, cover: choice });
        if (result.status !== "ok") throw new Error(result.code);
        if (value.kind === "upload") setStatus("uploaded");
        setValue(value);
        setDirty(false);
        return true;
      } catch (e) {
        setStatus("error");
        setError(e instanceof CoverError ? e.code : "failed");
        return false;
      }
    },
    [dirty, value, decoded],
  );

  return {
    value,
    change,
    pick,
    library,
    autoPreview,
    status,
    progress,
    error,
    preview,
    save,
    dirty,
  };
}
