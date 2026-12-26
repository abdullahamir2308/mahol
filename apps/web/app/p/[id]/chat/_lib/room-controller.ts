import {
  CHAT_PAGE_SIZE,
  backoffDelay,
  canQueue,
  chatBodySchema,
  chatCursor,
  chatQueueKey,
  chatReducer,
  dequeueChat,
  dropDelivered,
  enqueueChat,
  initialChatState,
  markChatAttempt,
  nextChatToSend,
  readChatQueue,
  requeueChat,
  toChatMessage,
  writeChatQueue,
  type ChatAction,
  type ChatFailure,
  type ChatItem,
  type ChatMessage,
  type ChatQueueStore,
  type ChatReportReason,
  type ChatState,
  type QueuedChatMessage,
} from "@mahol/core";
import type { MaholClient } from "@mahol/db";
import type { ChatPage, fetchChatNames, ReportResult, SendResult } from "./api";
import type { RealtimeHandlers, RealtimeStatus, RealtimeSubscription } from "./realtime";

/**
 * The live state of one chat room, with no React and no DOM in it (so it can be tested in Node):
 * the message list, the realtime subscription with reconnects, and the resend queue.
 *
 * How it behaves on a flaky connection:
 *  - A message is added to the list at once (pending) and written to the queue in `sessionStorage`.
 *    The queue is sent one message at a time, oldest first, each with the id the client chose, so a
 *    retry after a lost answer can't post twice (the database answers "duplicate" = already sent).
 *  - A lost connection keeps messages pending and retries with exponential backoff, and straight
 *    away when the browser says it's back online. Rate limits, session and permission errors park
 *    the message as failed with a reason and a Retry button.
 *  - The realtime channel is rebuilt with backoff when it errors or closes. Every time it
 *    (re)subscribes, and on a timer while the page is visible, the newest page is fetched again so
 *    nothing missed during the outage stays missing. It is read once more when Realtime says that rows
 *    arrive from now on, which can be seconds after the subscription. That fetch also removes messages a moderator
 *    hid, which Realtime can't tell other people about (the hidden row no longer passes their RLS).
 */

export type ChatConnection = "connecting" | "live" | "reconnecting" | "offline";

export interface ChatSnapshot {
  items: ChatItem[];
  hasMore: boolean;
  loadingOlder: boolean;
  /** The last attempt to load older messages failed (show "try again"). */
  olderFailed: boolean;
  /** Display names by user id. People missing from the map are shown as "A member". */
  names: Readonly<Record<string, string>>;
  connection: ChatConnection;
  /** Messages written but not yet delivered. */
  waiting: number;
}

export type SendOutcome =
  | { ok: true; id: string }
  | { ok: false; reason: "empty" | "too_long" | "queue_full" | "read_only" };

export interface ChatRoomDeps {
  getClient: () => Promise<MaholClient>;
  subscribe: (
    client: MaholClient,
    planId: string,
    seq: number,
    handlers: RealtimeHandlers,
  ) => RealtimeSubscription;
  fetchPage: (
    client: MaholClient,
    planId: string,
    options?: { before?: { createdAt: string; id: string } | null; limit?: number },
  ) => Promise<ChatPage>;
  send: (
    client: MaholClient,
    message: { id: string; planId: string; body: string },
  ) => Promise<SendResult>;
  fetchNames: typeof fetchChatNames;
  report: (
    client: MaholClient,
    input: { messageId: string; reason: ChatReportReason; details?: string },
  ) => Promise<ReportResult>;
  hide: (client: MaholClient, messageId: string) => Promise<boolean>;
  storage: ChatQueueStore | null;
  now: () => number;
  newId: () => string;
  random?: () => number;
}

export interface ChatRoomOptions {
  planId: string;
  viewerId: string;
  messages: readonly ChatMessage[];
  hasMore: boolean;
  names: Readonly<Record<string, string>>;
  /** False when the plan is cancelled: the room is read-only. */
  canPost: boolean;
}

/** How often the newest page is re-read while the page is visible (catches hides and missed rows). */
export const RECONCILE_EVERY_MS = 30_000;

type Timer = ReturnType<typeof setTimeout>;

export class ChatRoomController {
  private state: ChatState;
  private names: Record<string, string>;
  private snapshotValue!: ChatSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly storageKey: string;

  private queue: QueuedChatMessage[] = [];
  private started = false;
  private restored = false;
  private online = true;
  private visible = true;
  private live = false;
  private everLive = false;

  private subscription: RealtimeSubscription | null = null;
  private connecting = false;
  private seq = 0;
  private connectAttempt = 0;
  private connectTimer: Timer | null = null;

  private flushing = false;
  private flushAgain = false;
  private flushAttempt = 0;
  private flushTimer: Timer | null = null;

  private reconcileTimer: Timer | null = null;
  private reconciling = false;
  private reconcileAgain = false;
  private loadingOlder = false;
  private olderFailed = false;
  private readonly asked = new Set<string>();

  constructor(
    private readonly options: ChatRoomOptions,
    private readonly deps: ChatRoomDeps,
  ) {
    this.state = initialChatState(options.messages, options.hasMore);
    this.names = { ...options.names };
    this.storageKey = chatQueueKey(options.planId, options.viewerId);
    this.rebuild();
  }

  // --- React binding (useSyncExternalStore) ---------------------------------------------------

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  readonly getSnapshot = (): ChatSnapshot => this.snapshotValue;

  private rebuild(): void {
    const connection: ChatConnection = !this.online
      ? "offline"
      : this.live
        ? "live"
        : this.everLive
          ? "reconnecting"
          : "connecting";
    this.snapshotValue = {
      items: this.state.items,
      hasMore: this.state.hasMore,
      loadingOlder: this.loadingOlder,
      olderFailed: this.olderFailed,
      names: this.names,
      connection,
      waiting: this.state.items.filter((item) => item.status === "pending").length,
    };
  }

  private publish(): void {
    this.rebuild();
    for (const listener of this.listeners) listener();
  }

  private apply(action: ChatAction): void {
    this.state = chatReducer(this.state, action);
    this.publish();
  }

  // --- Lifecycle -------------------------------------------------------------------------------

  start(): void {
    if (this.started) return;
    this.started = true;
    this.restoreQueue();
    void this.connect();
    this.scheduleReconcile();
    void this.flush();
  }

  stop(): void {
    this.started = false;
    for (const timer of [this.connectTimer, this.flushTimer, this.reconcileTimer]) {
      if (timer) clearTimeout(timer);
    }
    this.connectTimer = this.flushTimer = this.reconcileTimer = null;
    this.dropSubscription();
    this.live = false;
  }

  /** The browser's online/offline state (`navigator.onLine` and its events). */
  setOnline(online: boolean): void {
    if (this.online === online) return;
    this.online = online;
    this.publish();
    if (!this.started) return;
    if (online) {
      // A socket that "survived" the outage may be dead: build a fresh one, and catch up.
      this.connectAttempt = 0;
      this.flushAttempt = 0;
      if (this.connectTimer) clearTimeout(this.connectTimer);
      this.connectTimer = null;
      this.dropSubscription();
      void this.connect();
      void this.reconcile();
      void this.flush();
    }
  }

  /** The tab's visibility: coming back to a chat catches up at once. */
  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    if (visible && this.started) {
      void this.reconcile();
      void this.flush();
    }
  }

  // --- Realtime --------------------------------------------------------------------------------

  private dropSubscription(): void {
    // Callbacks from the subscription being closed must not look like news about the next one.
    this.seq++;
    const subscription = this.subscription;
    this.subscription = null;
    try {
      subscription?.close();
    } catch {
      // Already closed.
    }
  }

  private async connect(): Promise<void> {
    if (!this.started || this.subscription || this.connecting || !this.online) return;
    this.connecting = true;
    let client: MaholClient;
    try {
      client = await this.deps.getClient();
    } catch {
      this.connecting = false;
      this.scheduleReconnect();
      return;
    }
    this.connecting = false;
    if (!this.started || this.subscription) return;
    const seq = ++this.seq;
    this.subscription = this.deps.subscribe(client, this.options.planId, seq, {
      onRow: (row) => this.onRow(row),
      onStatus: (status) => this.onStatus(seq, status),
      onReady: () => {
        if (this.started && seq === this.seq) void this.reconcile();
      },
    });
  }

  private onStatus(seq: number, status: RealtimeStatus): void {
    if (!this.started || seq !== this.seq) return;
    if (status === "SUBSCRIBED") {
      this.connectAttempt = 0;
      this.live = true;
      this.everLive = true;
      this.publish();
      void this.reconcile();
      void this.flush();
      return;
    }
    // Errored, timed out or closed: replace the channel rather than wait for it to heal.
    this.dropSubscription();
    this.live = false;
    this.publish();
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (!this.started || this.connectTimer || !this.online) return;
    const delay = backoffDelay(
      this.connectAttempt++,
      this.deps.random ? { random: this.deps.random } : {},
    );
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;
      void this.connect();
    }, delay);
  }

  private onRow(row: unknown): void {
    const message = toChatMessage(row);
    if (!message || message.planId !== this.options.planId) return;
    this.apply({ type: "received", messages: [message] });
    // Our own message coming back means it is delivered, whatever the insert's answer said.
    if (message.senderId === this.options.viewerId && !message.hidden) {
      this.updateQueue((queue) => dequeueChat(queue, message.id));
    }
    this.learn([message]);
  }

  // --- Catching up -----------------------------------------------------------------------------

  private scheduleReconcile(): void {
    if (!this.started) return;
    this.reconcileTimer = setTimeout(() => {
      this.reconcileTimer = null;
      if (this.visible && this.online) void this.reconcile();
      this.scheduleReconcile();
    }, RECONCILE_EVERY_MS);
  }

  /** Reads the newest page again and merges it (adds missed messages, drops hidden ones). */
  async reconcile(): Promise<void> {
    if (!this.started || !this.online) return;
    if (this.reconciling) {
      // The running fetch may have read the page before the newest message.
      this.reconcileAgain = true;
      return;
    }
    this.reconciling = true;
    // What we already held when this fetch began: if it is missing from the page, it is gone.
    const known = new Set(
      this.state.items
        .filter((item) => item.status === "sent" && !item.local)
        .map((item) => item.id),
    );
    try {
      const client = await this.deps.getClient();
      const page = await this.deps.fetchPage(client, this.options.planId, {
        limit: CHAT_PAGE_SIZE,
      });
      if (!this.started) return;
      this.apply({
        type: "reconcile",
        messages: page.messages,
        complete: !page.hasMore,
        known,
      });
      const delivered = new Set(page.messages.map((message) => message.id));
      this.updateQueue((queue) => dropDelivered(queue, delivered));
      this.learn(page.messages);
    } catch {
      // The next trigger (reconnect, timer, tab focus) tries again.
    } finally {
      this.reconciling = false;
    }
    if (this.reconcileAgain) {
      this.reconcileAgain = false;
      await this.reconcile();
    }
  }

  async loadOlder(): Promise<void> {
    if (this.loadingOlder || !this.state.hasMore) return;
    const before = chatCursor(this.state);
    if (!before) return;
    this.loadingOlder = true;
    this.olderFailed = false;
    this.publish();
    try {
      const client = await this.deps.getClient();
      const page = await this.deps.fetchPage(client, this.options.planId, { before });
      this.loadingOlder = false;
      this.apply({ type: "older", messages: page.messages, hasMore: page.hasMore });
      this.learn(page.messages);
    } catch {
      this.loadingOlder = false;
      this.olderFailed = true;
      this.publish();
    }
  }

  /** Looks up names for people we haven't seen before (people we may not see stay unnamed). */
  private learn(messages: readonly ChatMessage[]): void {
    const missing = new Set<string>();
    for (const message of messages) {
      for (const id of [message.senderId, message.subjectId]) {
        if (id && id !== this.options.viewerId && !(id in this.names) && !this.asked.has(id)) {
          missing.add(id);
        }
      }
    }
    if (missing.size === 0) return;
    const ids = [...missing];
    for (const id of ids) this.asked.add(id);
    void (async () => {
      try {
        const client = await this.deps.getClient();
        const found = await this.deps.fetchNames(client, ids);
        if (found.size === 0 || !this.started) return;
        this.names = { ...this.names, ...Object.fromEntries(found) };
        this.publish();
      } catch {
        for (const id of ids) this.asked.delete(id);
      }
    })();
  }

  // --- Sending ---------------------------------------------------------------------------------

  private updateQueue(change: (queue: QueuedChatMessage[]) => QueuedChatMessage[]): void {
    this.queue = change(this.queue);
    writeChatQueue(this.deps.storage, this.storageKey, this.queue);
  }

  /** Puts messages that survived a reload back on screen, minus those the server already has. */
  private restoreQueue(): void {
    // Only once: a stop/start cycle (React Strict Mode) must not drop what is already on screen.
    if (this.restored) return;
    this.restored = true;
    const stored = readChatQueue(this.deps.storage, this.storageKey, this.deps.now());
    const known = new Set(this.state.items.map((item) => item.id));
    const pending = dropDelivered(stored, known);
    this.updateQueue(() => pending);
    for (const entry of pending) {
      this.apply({
        type: "queue",
        message: {
          id: entry.id,
          planId: this.options.planId,
          senderId: this.options.viewerId,
          kind: "user",
          body: entry.body,
          event: null,
          subjectId: null,
          createdAt: entry.createdAt,
          hidden: false,
        },
      });
      if (entry.failure) this.apply({ type: "failed", id: entry.id, failure: entry.failure });
    }
  }

  send(text: string): SendOutcome {
    if (!this.options.canPost) return { ok: false, reason: "read_only" };
    const body = chatBodySchema.safeParse(text);
    if (!body.success) {
      const empty = body.error.issues.some((issue) => issue.message === "empty");
      return { ok: false, reason: empty ? "empty" : "too_long" };
    }
    if (!canQueue(this.queue)) return { ok: false, reason: "queue_full" };
    const id = this.deps.newId();
    const createdAt = new Date(this.deps.now()).toISOString();
    this.updateQueue((queue) => enqueueChat(queue, { id, body: body.data, createdAt }));
    this.apply({
      type: "queue",
      message: {
        id,
        planId: this.options.planId,
        senderId: this.options.viewerId,
        kind: "user",
        body: body.data,
        event: null,
        subjectId: null,
        createdAt,
        hidden: false,
      },
    });
    void this.flush();
    return { ok: true, id };
  }

  /** Sends the queue, oldest first, one at a time. Safe to call from anywhere, any time. */
  async flush(): Promise<void> {
    if (!this.started || !this.options.canPost) return;
    if (this.flushing) {
      this.flushAgain = true;
      return;
    }
    this.flushing = true;
    try {
      let blocked = false;
      do {
        this.flushAgain = false;
        blocked = await this.drain();
        // After a lost connection the backoff timer decides when to try again, not a new trigger.
      } while (this.flushAgain && !blocked && this.started);
    } finally {
      this.flushing = false;
    }
  }

  /** Sends what is queued. Returns true when the connection is the problem (try again later). */
  private async drain(): Promise<boolean> {
    if (!this.online) return true;
    if (nextChatToSend(this.queue) === null) return false;
    let client: MaholClient;
    try {
      client = await this.deps.getClient();
    } catch {
      this.retryLater();
      return true;
    }
    for (;;) {
      const next = nextChatToSend(this.queue);
      if (!next || !this.started) return false;
      const result = await this.deps.send(client, {
        id: next.id,
        planId: this.options.planId,
        body: next.body,
      });
      if (!this.started) return false;
      if (result.ok) {
        this.updateQueue((queue) => dequeueChat(queue, next.id));
        this.apply({ type: "sent", id: next.id });
        this.flushAttempt = 0;
        continue;
      }
      this.updateQueue((queue) => markChatAttempt(queue, next.id, result.failure));
      if (result.failure === "network") {
        this.retryLater();
        return true;
      }
      this.apply({ type: "failed", id: next.id, failure: result.failure });
      if (
        result.failure === "rate_limited" ||
        result.failure === "forbidden" ||
        result.failure === "session"
      ) {
        // The next ones would fail the same way: park them with the same reason.
        this.parkWaiting(result.failure);
        return false;
      }
    }
  }

  private parkWaiting(failure: ChatFailure): void {
    for (const entry of this.queue) {
      if (entry.failure !== null) continue;
      this.updateQueue((queue) => markChatAttempt(queue, entry.id, failure));
      this.apply({ type: "failed", id: entry.id, failure });
    }
  }

  private retryLater(): void {
    if (!this.started || this.flushTimer || !this.online) return;
    const delay = backoffDelay(
      this.flushAttempt++,
      this.deps.random ? { random: this.deps.random } : {},
    );
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, delay);
  }

  /** "Retry" on a message that wasn't sent. */
  retry(id: string): void {
    this.updateQueue((queue) => requeueChat(queue, id));
    this.apply({ type: "retry", id });
    this.flushAttempt = 0;
    void this.flush();
  }

  /** "Delete" on a message that wasn't sent. */
  discard(id: string): void {
    this.updateQueue((queue) => dequeueChat(queue, id));
    this.apply({ type: "remove", id });
  }

  // --- Moderation ------------------------------------------------------------------------------

  async hide(id: string): Promise<boolean> {
    try {
      const client = await this.deps.getClient();
      const ok = await this.deps.hide(client, id);
      if (ok) this.apply({ type: "remove", id });
      return ok;
    } catch {
      return false;
    }
  }

  async report(input: {
    messageId: string;
    reason: ChatReportReason;
    details?: string;
  }): Promise<ReportResult> {
    try {
      const client = await this.deps.getClient();
      return await this.deps.report(client, input);
    } catch {
      return { ok: false, failure: "network" };
    }
  }
}
