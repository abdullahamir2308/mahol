"use client";

import {
  cloneElement,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
} from "react";
import type { SheetProps } from "./sheet";

const loadSheet = () => import("./sheet");
const SheetImpl = lazy(() => loadSheet().then((m) => ({ default: m.Sheet })));

type TriggerProps = {
  onClick?: (e: MouseEvent<HTMLElement>) => void;
  onPointerEnter?: (e: MouseEvent<HTMLElement>) => void;
  onFocus?: (e: unknown) => void;
  "aria-haspopup"?: "dialog";
  "aria-expanded"?: boolean;
};

export interface LazySheetProps extends Omit<
  SheetProps,
  "trigger" | "open" | "onOpenChange" | "defaultOpen"
> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * A single button element (it must pass `onClick`, `onFocus` and aria props to the DOM). Its own
   * `onClick` runs first; calling `preventDefault()` there keeps the sheet closed.
   */
  trigger: ReactElement<TriggerProps>;
}

/**
 * A `Sheet` whose code (Radix Dialog: focus trap, scroll lock) loads on first use, for sheets that
 * sit on a page's first view but are rarely opened (Discover's city and day pickers). The trigger
 * renders at once; hovering or focusing it preloads the sheet; closing returns focus to it.
 */
export function LazySheet({ trigger, open, onOpenChange, ...rest }: LazySheetProps) {
  const wrapper = useRef<HTMLSpanElement>(null);
  const [armed, setArmed] = useState(open);
  const wasOpen = useRef(open);

  useEffect(() => {
    if (wasOpen.current && !open) {
      // Without a Radix trigger the dialog can't restore focus itself.
      const id = window.setTimeout(
        () => wrapper.current?.querySelector<HTMLElement>("button, a")?.focus(),
        0,
      );
      wasOpen.current = open;
      return () => window.clearTimeout(id);
    }
    wasOpen.current = open;
  }, [open]);

  const preload = () => void loadSheet();
  const props = trigger.props;
  const button = cloneElement(trigger, {
    "aria-haspopup": "dialog",
    "aria-expanded": open,
    onPointerEnter: (e) => {
      preload();
      props.onPointerEnter?.(e);
    },
    onFocus: (e) => {
      preload();
      props.onFocus?.(e);
    },
    onClick: (e) => {
      props.onClick?.(e);
      // The trigger handled it another way (e.g. the native share sheet).
      if (e.defaultPrevented) return;
      setArmed(true);
      onOpenChange(true);
    },
  });

  return (
    <>
      <span ref={wrapper} className="contents">
        {button}
      </span>
      {armed || open ? (
        <Suspense fallback={null}>
          <SheetImpl open={open} onOpenChange={onOpenChange} {...rest} />
        </Suspense>
      ) : null}
    </>
  );
}
