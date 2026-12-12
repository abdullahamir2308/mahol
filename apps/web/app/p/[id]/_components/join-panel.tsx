"use client";

import { Button, buttonClassName, useToast } from "@mahol/ui";
import { CircleCheck, Clock, Hourglass, Info } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, type ReactNode } from "react";
import { joinPlanAction, type JoinActionState } from "../actions";
import type { JoinView } from "../_lib/join";

type StateCopy = { title: string; description: string };

export interface JoinLabels {
  signIn: string;
  join: string;
  request: string;
  waitlist: string;
  sending: string;
  hosting: string;
  state: {
    approved: StateCopy;
    requested: StateCopy;
    waitlisted: StateCopy;
    full: StateCopy;
    declined: StateCopy;
  };
  closed: { cancelled: string; completed: string; started: string };
}

const IDLE: JoinActionState = { status: "idle" };

function Notice({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex gap-3 rounded-card border border-line bg-surface p-4">
      <span aria-hidden="true" className="mt-0.5 shrink-0 text-ink">
        {icon}
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        {title ? <p className="text-base font-bold text-ink">{title}</p> : null}
        {children ? <p className="text-base text-muted">{children}</p> : null}
      </div>
    </div>
  );
}

/**
 * The join area of the plan page. What it shows is decided on the server (`view`); this component only
 * submits the join action and announces the outcome. It stays mounted when the page re-renders after a
 * join, so the live region reads out the new state ("Request sent") and a toast confirms it.
 */
export function JoinPanel({
  planId,
  view,
  labels,
  signInHref,
}: {
  planId: string;
  view: JoinView;
  labels: JoinLabels;
  signInHref: string;
}) {
  const [state, formAction, pending] = useActionState(joinPlanAction, IDLE);
  const { toast } = useToast();

  useEffect(() => {
    if (state.status === "done")
      toast({ title: labels.state[state.member].title, tone: "success" });
    // `labels` is a fresh object each render; the outcome alone should trigger the toast.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, toast]);

  let body: ReactNode;
  switch (view.kind) {
    case "sign-in":
      body = (
        <Link href={signInHref} className={buttonClassName({ size: "lg", fullWidth: true })}>
          {labels.signIn}
        </Link>
      );
      break;
    case "host":
      body = <Notice icon={<Info className="size-5" />}>{labels.hosting}</Notice>;
      break;
    case "member": {
      const copy = labels.state[view.state];
      const icon =
        view.state === "approved" ? (
          <CircleCheck className="size-5" />
        ) : view.state === "declined" ? (
          <Info className="size-5" />
        ) : view.state === "waitlisted" ? (
          <Hourglass className="size-5" />
        ) : (
          <Clock className="size-5" />
        );
      body = (
        <Notice icon={icon} title={copy.title}>
          {copy.description}
        </Notice>
      );
      break;
    }
    case "closed":
      body = <Notice icon={<Info className="size-5" />}>{labels.closed[view.reason]}</Notice>;
      break;
    case "can-join": {
      const label =
        view.action === "waitlist"
          ? labels.waitlist
          : view.action === "join"
            ? labels.join
            : labels.request;
      body = (
        <form action={formAction} className="flex flex-col gap-3">
          <input type="hidden" name="planId" value={planId} />
          {view.full ? (
            <Notice icon={<Hourglass className="size-5" />} title={labels.state.full.title}>
              {labels.state.full.description}
            </Notice>
          ) : null}
          <Button type="submit" size="lg" fullWidth loading={pending}>
            {pending ? labels.sending : label}
          </Button>
          {state.status === "error" ? (
            <p role="alert" className="text-base font-medium text-accent-text">
              {state.message}
            </p>
          ) : null}
        </form>
      );
      break;
    }
  }

  return (
    <div aria-live="polite" data-join-state={view.kind === "member" ? view.state : view.kind}>
      {body}
    </div>
  );
}
