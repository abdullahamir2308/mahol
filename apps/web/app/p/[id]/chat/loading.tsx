import { Skeleton } from "@mahol/ui";

/** Shown while the chat loads: the shape of a conversation, not a spinner. */
export default function ChatLoading() {
  return (
    <div aria-hidden="true" className="mx-auto flex w-full max-w-[35rem] flex-col gap-4 py-4">
      <Skeleton className="h-10 w-2/3" />
      <Skeleton className="h-14 w-3/5 rounded-card" />
      <Skeleton className="h-10 w-1/2 self-end rounded-card" />
      <Skeleton className="h-20 w-4/5 rounded-card" />
      <Skeleton className="h-10 w-2/5 self-end rounded-card" />
    </div>
  );
}
