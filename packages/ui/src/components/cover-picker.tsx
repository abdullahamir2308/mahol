"use client";

import { Check, ImagePlus, Move, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { cn } from "../lib/cn";
import { buttonClassName } from "./button-styles";
import { CoverImage, type CoverSource } from "./cover-image";
import { Skeleton } from "./skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";

export interface CoverLibraryItem {
  /** Preset id stored in `plans.cover_preset`, e.g. "sports/2". */
  id: string;
  image: CoverSource;
  color: string;
  alt: string;
}

/** Where the 4:3 frame sits on the photo, as CSS object-position percentages (50/50 = centred). */
export interface CoverFocus {
  x: number;
  y: number;
}

export type CoverPickerValue =
  | { kind: "auto" }
  | { kind: "preset"; id: string }
  /** A photo chosen on this device (object URL) or already uploaded (its public URL). */
  | { kind: "upload"; previewUrl: string; focus: CoverFocus };

export type CoverUploadStatus =
  "idle" | "processing" | "ready" | "uploading" | "uploaded" | "error";
export type CoverUploadError = "unsupported" | "tooLarge" | "failed";

export interface CoverPickerProps {
  value: CoverPickerValue;
  onChange: (value: CoverPickerValue) => void;
  /** A file the host picked; the app decodes, resizes and later uploads it. */
  onFile: (file: File) => void;
  /** The category's curated photos (empty until a category is chosen). */
  library: readonly CoverLibraryItem[];
  /** What "Choose for me" resolves to for this plan, shown as its preview. */
  autoPreview?: CoverLibraryItem | null;
  categorySlug?: string | null;
  status?: CoverUploadStatus;
  /** 0-100 while uploading. */
  progress?: number;
  error?: CoverUploadError | null;
  onRetry?: () => void;
  disabled?: boolean;
  /** Id of the group, so a form can focus it. */
  id?: string;
  loading?: boolean;
  className?: string;
}

const clamp = (n: number) => Math.min(100, Math.max(0, n));

/**
 * The create flow's cover step (design.md 2.7.5): a Photos tab (the category's curated library, or "Choose for me") and
 * an Upload tab with a 4:3 frame the host drags to reposition (arrow keys work too), plus processing, progress, retry and
 * error states. Pure UI: resizing, EXIF stripping and the upload itself live in the app.
 */
export function CoverPicker({
  value,
  onChange,
  onFile,
  library,
  autoPreview,
  categorySlug,
  status = "idle",
  progress = 0,
  error = null,
  onRetry,
  disabled = false,
  id,
  loading = false,
  className,
}: CoverPickerProps) {
  const t = useTranslations("ui.coverPicker");
  const fileId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; focus: CoverFocus } | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [tab, setTab] = useState<"library" | "upload">(
    value.kind === "upload" ? "upload" : "library",
  );

  if (loading) {
    return (
      <div aria-hidden="true" className={cn("flex flex-col gap-3", className)}>
        <Skeleton className="h-11 w-48" />
        <div className="grid grid-cols-3 gap-2">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="aspect-[4/3] rounded-tile" />
          ))}
        </div>
      </div>
    );
  }

  const upload = value.kind === "upload" ? value : null;

  /** How far (px) the photo overflows the 4:3 frame on each axis, for drag-to-reposition. */
  function overflow(): { x: number; y: number } {
    const frame = frameRef.current;
    if (!frame || !natural) return { x: 0, y: 0 };
    const { width: fw, height: fh } = frame.getBoundingClientRect();
    const scale = Math.max(fw / natural.w, fh / natural.h);
    return { x: natural.w * scale - fw, y: natural.h * scale - fh };
  }

  function moveBy(dxPx: number, dyPx: number, from: CoverFocus) {
    if (!upload) return;
    const o = overflow();
    // Dragging the photo right shows more of its left side, so the focus moves the other way. object-position and
    // pointer deltas are both physical, so this is the same in RTL.
    const x = o.x > 0 ? clamp(from.x - (dxPx / o.x) * 100) : 50;
    const y = o.y > 0 ? clamp(from.y - (dyPx / o.y) * 100) : 50;
    onChange({ ...upload, focus: { x, y } });
  }

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!upload || disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, focus: upload.focus };
  }
  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start) return;
    moveBy(e.clientX - start.x, e.clientY - start.y, start.focus);
  }
  function onPointerUp() {
    drag.current = null;
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!upload || disabled) return;
    const step = e.shiftKey ? 10 : 2;
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const d = delta[e.key];
    if (!d) return;
    e.preventDefault();
    onChange({
      ...upload,
      focus: { x: clamp(upload.focus.x + d[0]), y: clamp(upload.focus.y + d[1]) },
    });
  }

  const busy = status === "processing" || status === "uploading";
  const libraryOption = (
    key: string,
    selected: boolean,
    onSelect: () => void,
    item: CoverLibraryItem | null | undefined,
    label: string,
    badge?: string,
  ) => (
    <button
      key={key}
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "press relative overflow-hidden rounded-tile outline-offset-2",
        selected ? "ring-2 ring-ink ring-offset-2 ring-offset-canvas" : "ring-1 ring-line",
        "disabled:cursor-not-allowed disabled:opacity-50",
      )}
    >
      <CoverImage
        image={item?.image ?? null}
        color={item?.color}
        categorySlug={categorySlug}
        sizes="(min-width: 640px) 180px, 33vw"
        fallbackSize="sm"
        className="aspect-[4/3] w-full"
      />
      {badge ? (
        <>
          {/* Icon in the corner and the label in a full-width strip, so "Choose for me" stays on
              one line in a third of a 390px screen. */}
          <span
            aria-hidden="true"
            className="absolute start-1.5 top-1.5 inline-flex size-6 items-center justify-center rounded-pill bg-canvas text-ink"
          >
            <Sparkles className="size-3.5" />
          </span>
          <span className="absolute inset-x-0 bottom-0 truncate bg-canvas px-1 py-0.5 text-center text-caption text-ink">
            {badge}
          </span>
        </>
      ) : null}
      {selected ? (
        <span
          aria-hidden="true"
          className="absolute end-1.5 top-1.5 inline-flex size-6 items-center justify-center rounded-pill bg-ink text-canvas"
        >
          <Check className="size-4" />
        </span>
      ) : null}
    </button>
  );

  return (
    <div
      id={id}
      tabIndex={id ? -1 : undefined}
      role="group"
      aria-label={t("label")}
      className={cn("flex flex-col outline-none", className)}
    >
      <Tabs value={tab} onValueChange={(v) => setTab(v === "upload" ? "upload" : "library")}>
        <TabsList label={t("label")}>
          <TabsTrigger value="library">{t("library")}</TabsTrigger>
          <TabsTrigger value="upload">{t("upload")}</TabsTrigger>
        </TabsList>

        <TabsContent value="library" className="flex flex-col gap-3">
          <p className="text-meta text-muted">{t("libraryHint")}</p>
          {library.length === 0 ? (
            <p className="rounded-tile bg-sand p-4 text-meta text-ink">{t("libraryEmpty")}</p>
          ) : (
            <div role="radiogroup" aria-label={t("library")} className="grid grid-cols-3 gap-2">
              {libraryOption(
                "auto",
                value.kind === "auto",
                () => onChange({ kind: "auto" }),
                autoPreview,
                `${t("auto")}: ${t("autoHint")}`,
                t("auto"),
              )}
              {library.map((item, index) =>
                libraryOption(
                  item.id,
                  value.kind === "preset" && value.id === item.id,
                  () => onChange({ kind: "preset", id: item.id }),
                  item,
                  `${t("photo", { n: index + 1 })}: ${item.alt}`,
                ),
              )}
            </div>
          )}
        </TabsContent>

        <TabsContent value="upload" className="flex flex-col gap-3">
          <input
            ref={fileRef}
            id={fileId}
            type="file"
            aria-label={t("choose")}
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
            className="sr-only"
            tabIndex={-1}
            disabled={disabled || busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) onFile(file);
            }}
          />
          {upload ? (
            <>
              <div
                ref={frameRef}
                role="img"
                aria-label={t("preview")}
                tabIndex={0}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onKeyDown={onKeyDown}
                aria-describedby={`${fileId}-hint`}
                className="relative aspect-[4/3] w-full cursor-grab touch-none overflow-hidden rounded-card bg-sand select-none active:cursor-grabbing"
              >
                <img
                  src={upload.previewUrl}
                  alt=""
                  draggable={false}
                  onLoad={(e) =>
                    setNatural({
                      w: e.currentTarget.naturalWidth,
                      h: e.currentTarget.naturalHeight,
                    })
                  }
                  className="pointer-events-none absolute inset-0 size-full object-cover"
                  style={{ objectPosition: `${upload.focus.x}% ${upload.focus.y}%` }}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute start-3 top-3 inline-flex size-9 items-center justify-center rounded-pill bg-canvas text-ink shadow-float"
                >
                  <Move className="size-4" />
                </span>
                {busy ? (
                  <div className="absolute inset-x-0 bottom-0 h-1.5 bg-ink/20">
                    <div
                      className="h-full bg-accent transition-[inline-size] duration-200"
                      style={{ inlineSize: `${status === "processing" ? 15 : clamp(progress)}%` }}
                    />
                  </div>
                ) : null}
              </div>
              <p id={`${fileId}-hint`} className="text-meta text-muted">
                {t("dragHint")}
              </p>
            </>
          ) : (
            <label
              htmlFor={fileId}
              className={cn(
                "flex aspect-[4/3] w-full cursor-pointer flex-col items-center justify-center gap-3 rounded-card border-2 border-dashed border-line bg-surface p-6 text-center",
                "hover:bg-sand has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent",
                (disabled || busy) && "cursor-not-allowed opacity-60",
              )}
            >
              <span
                aria-hidden="true"
                className="inline-flex size-12 items-center justify-center rounded-pill bg-sand text-ink"
              >
                <ImagePlus className="size-6" />
              </span>
              <span className={buttonClassName({ variant: "primary" })}>{t("choose")}</span>
              <span className="text-meta text-muted">{t("chooseHint")}</span>
            </label>
          )}

          <div aria-live="polite" className="flex flex-col gap-2">
            {status === "processing" ? (
              <p className="text-meta text-ink">{t("processing")}</p>
            ) : null}
            {status === "uploading" ? (
              <p className="text-meta text-ink num">
                {t("uploading", { progress: Math.round(progress) })}
              </p>
            ) : null}
            {status === "uploaded" ? (
              <p className="flex items-center gap-1.5 text-meta text-ink">
                <Check aria-hidden="true" className="size-4" />
                {t("uploaded")}
              </p>
            ) : null}
            {status === "error" && error ? (
              <p role="alert" className="text-meta font-medium text-accent-text">
                {t(`errors.${error}`)}
              </p>
            ) : null}
          </div>

          {upload ? (
            <div className="flex flex-wrap gap-2">
              {status === "error" && error === "failed" && onRetry ? (
                <button
                  type="button"
                  onClick={onRetry}
                  className={buttonClassName({ variant: "primary" })}
                >
                  <RotateCcw aria-hidden="true" className="size-5" />
                  {t("retry")}
                </button>
              ) : null}
              <button
                type="button"
                disabled={disabled || busy}
                onClick={() => fileRef.current?.click()}
                className={buttonClassName({ variant: "secondary" })}
              >
                <ImagePlus aria-hidden="true" className="size-5" />
                {t("replace")}
              </button>
              <button
                type="button"
                disabled={disabled || busy}
                onClick={() => onChange({ kind: "auto" })}
                className={buttonClassName({ variant: "ghost" })}
              >
                <Trash2 aria-hidden="true" className="size-5" />
                {t("remove")}
              </button>
            </div>
          ) : null}
        </TabsContent>
      </Tabs>
    </div>
  );
}
