"use client";

import { Button, IconButton, type ButtonVariant } from "@mahol/ui";
import { Ban, Ellipsis, Flag, HeartHandshake } from "lucide-react";
import { useRouter } from "next/navigation";
import { lazy, Suspense, useState, type ReactNode } from "react";
import type { SafetyTarget } from "./types";

/*
 * Entry points for report and block. Only these small triggers ship with a page; the sheets (Radix
 * dialog, the form, the server action references) load on first use, so pages with hard JS budgets
 * (/p/[id] ≤ 170 KB) don't grow. Hovering or focusing a trigger preloads its sheet.
 */
const loadReport = () => import("./report-dialog");
const loadBlock = () => import("./block-dialog");
const loadMenu = () => import("./safety-menu-sheet");
const loadFamily = () => import("./family-share-sheet");
const ReportDialog = lazy(loadReport);
const BlockDialog = lazy(loadBlock);
const SafetyMenuSheet = lazy(loadMenu);
const FamilyShareSheet = lazy(loadFamily);

function useLazyOpen() {
  const [open, setOpen] = useState(false);
  const [armed, setArmed] = useState(false);
  return {
    open,
    armed,
    setOpen,
    show: () => {
      setArmed(true);
      setOpen(true);
    },
  };
}

export function ReportButton({
  target,
  label,
  variant = "ghost",
  className,
  icon = true,
}: {
  target: SafetyTarget;
  label: string;
  variant?: ButtonVariant;
  className?: string;
  icon?: boolean;
}) {
  const state = useLazyOpen();
  return (
    <>
      <Button
        variant={variant}
        className={className}
        onClick={state.show}
        onPointerEnter={() => void loadReport()}
        onFocus={() => void loadReport()}
        aria-haspopup="dialog"
        data-testid={`report-${target.type}`}
      >
        {icon ? <Flag aria-hidden="true" className="size-4" /> : null}
        {label}
      </Button>
      {state.armed ? (
        <Suspense fallback={null}>
          <ReportDialog open={state.open} onOpenChange={state.setOpen} target={target} />
        </Suspense>
      ) : null}
    </>
  );
}

export function BlockButton({
  userId,
  label,
  variant = "ghost",
  className,
  afterBlockHref = "/discover",
}: {
  userId: string;
  label: string;
  variant?: ButtonVariant;
  className?: string;
  /** Where to go once blocked (the current page usually stops being visible). */
  afterBlockHref?: string;
}) {
  const state = useLazyOpen();
  const router = useRouter();
  return (
    <>
      <Button
        variant={variant}
        className={className}
        onClick={state.show}
        onPointerEnter={() => void loadBlock()}
        onFocus={() => void loadBlock()}
        aria-haspopup="dialog"
        data-testid="block-user"
      >
        <Ban aria-hidden="true" className="size-4" />
        {label}
      </Button>
      {state.armed ? (
        <Suspense fallback={null}>
          <BlockDialog
            open={state.open}
            onOpenChange={state.setOpen}
            userId={userId}
            onBlocked={() => {
              router.replace(afterBlockHref);
              router.refresh();
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}

/**
 * A "…" button (e.g. on the plan page's host card) with Report and Block for one person, and
 * optionally Report for the plan itself.
 */
export function SafetyMenu({
  label,
  userId,
  plan,
  labels,
  afterBlockHref = "/discover",
  icon,
}: {
  /** Accessible name of the "…" button. */
  label: string;
  userId?: string;
  plan?: { id: string };
  labels: { reportUser: string; blockUser: string; reportPlan: string };
  afterBlockHref?: string;
  icon?: ReactNode;
}) {
  const menu = useLazyOpen();
  const [action, setAction] = useState<"reportUser" | "reportPlan" | "block" | null>(null);
  const router = useRouter();
  const preload = () => {
    void loadMenu();
    void loadReport();
  };
  return (
    <>
      <IconButton
        variant="ghost"
        label={label}
        icon={icon ?? <Ellipsis className="size-5" />}
        aria-haspopup="dialog"
        onClick={menu.show}
        onPointerEnter={preload}
        onFocus={preload}
        data-testid="safety-menu"
      />
      {menu.armed ? (
        <Suspense fallback={null}>
          <SafetyMenuSheet
            open={menu.open}
            onOpenChange={menu.setOpen}
            title={label}
            items={[
              ...(userId
                ? [
                    { key: "reportUser" as const, label: labels.reportUser, icon: "flag" as const },
                    { key: "block" as const, label: labels.blockUser, icon: "ban" as const },
                  ]
                : []),
              ...(plan
                ? [{ key: "reportPlan" as const, label: labels.reportPlan, icon: "flag" as const }]
                : []),
            ]}
            onPick={(key) => {
              menu.setOpen(false);
              setAction(key);
            }}
          />
        </Suspense>
      ) : null}
      {action === "reportUser" && userId ? (
        <Suspense fallback={null}>
          <ReportDialog
            open
            onOpenChange={(open) => !open && setAction(null)}
            target={{ type: "user", id: userId }}
          />
        </Suspense>
      ) : null}
      {action === "reportPlan" && plan ? (
        <Suspense fallback={null}>
          <ReportDialog
            open
            onOpenChange={(open) => !open && setAction(null)}
            target={{ type: "plan", id: plan.id }}
          />
        </Suspense>
      ) : null}
      {action === "block" && userId ? (
        <Suspense fallback={null}>
          <BlockDialog
            open
            onOpenChange={(open) => !open && setAction(null)}
            userId={userId}
            onBlocked={() => {
              router.replace(afterBlockHref);
              router.refresh();
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}

/** S15 entry point for the host and approved members (needs the `share.family` namespace). */
export function FamilyShareButton({
  planId,
  label,
  variant = "secondary",
  className,
}: {
  planId: string;
  label: string;
  variant?: ButtonVariant;
  className?: string;
}) {
  const state = useLazyOpen();
  return (
    <>
      <Button
        variant={variant}
        className={className}
        onClick={state.show}
        onPointerEnter={() => void loadFamily()}
        onFocus={() => void loadFamily()}
        aria-haspopup="dialog"
        data-testid="family-share"
      >
        <HeartHandshake aria-hidden="true" className="size-5" />
        {label}
      </Button>
      {state.armed ? (
        <Suspense fallback={null}>
          <FamilyShareSheet open={state.open} onOpenChange={state.setOpen} planId={planId} />
        </Suspense>
      ) : null}
    </>
  );
}
