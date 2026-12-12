"use client";

import * as TabsPrimitive from "@radix-ui/react-tabs";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../lib/cn";

/** Root. Controlled (`value`/`onValueChange`) or uncontrolled (`defaultValue`). Arrow keys follow `dir`. */
export function Tabs({ className, ...props }: ComponentProps<typeof TabsPrimitive.Root>) {
  return <TabsPrimitive.Root className={cn("flex flex-col", className)} {...props} />;
}

export interface TabsListProps extends ComponentProps<typeof TabsPrimitive.List> {
  /** Accessible name of the tab list (e.g. "My plans"). */
  label: string;
}

export function TabsList({ label, className, ...props }: TabsListProps) {
  return (
    <TabsPrimitive.List
      aria-label={label}
      className={cn(
        "flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]",
        className,
      )}
      {...props}
    />
  );
}

export interface TabsTriggerProps extends ComponentProps<typeof TabsPrimitive.Trigger> {
  /** Optional count shown after the label (e.g. pending requests). */
  count?: number;
  children: ReactNode;
}

/** Active tab: ink + bold + accent underline (never colour alone). */
export function TabsTrigger({ count, className, children, ...props }: TabsTriggerProps) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        "relative inline-flex min-h-11 shrink-0 items-center gap-1.5 px-4 text-base font-medium text-muted transition-colors",
        "hover:text-ink data-[state=active]:font-bold data-[state=active]:text-ink",
        "after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-pill data-[state=active]:after:bg-accent",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <span className="truncate">{children}</span>
      {count !== undefined ? (
        <span className="rounded-pill bg-sand px-1.5 text-sm font-medium text-ink">{count}</span>
      ) : null}
    </TabsPrimitive.Trigger>
  );
}

export function TabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn("pt-4", className)} {...props} />;
}
