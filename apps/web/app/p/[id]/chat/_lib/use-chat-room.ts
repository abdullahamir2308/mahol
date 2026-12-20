"use client";

import type { ChatQueueStore } from "@mahol/core";
import type { MaholClient } from "@mahol/db";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { fetchChatNames, fetchChatPage, hideChatMessage, reportChatMessage, sendChatMessage } from "./api";
import { newMessageId } from "./message-id";
import { subscribeToChat } from "./realtime";
import {
  ChatRoomController,
  type ChatRoomDeps,
  type ChatRoomOptions,
  type ChatSnapshot,
} from "./room-controller";

function sessionStore(): ChatQueueStore | null {
  try {
    return window.sessionStorage;
  } catch {
    // Blocked storage (some private modes): the queue still works for this page view.
    return null;
  }
}

/**
 * The browser's wiring for the room: the Supabase client is loaded on demand (its code is a separate
 * chunk, so the chat page's first load stays small; the first page of messages is rendered on the
 * server and needs none of it), the resend queue lives in sessionStorage, ids come from `crypto`.
 */
export function browserDeps(): ChatRoomDeps {
  let client: Promise<MaholClient> | null = null;
  return {
    getClient: () => {
      const pending = (client ??= import("@/lib/supabase/client").then(
        (mod) => mod.createSupabaseBrowserClient() as MaholClient,
      ));
      // A chunk that failed to load (offline) must be asked for again next time.
      pending.catch(() => {
        if (client === pending) client = null;
      });
      return pending;
    },
    subscribe: subscribeToChat,
    fetchPage: fetchChatPage,
    send: sendChatMessage,
    fetchNames: fetchChatNames,
    report: reportChatMessage,
    hide: hideChatMessage,
    storage: sessionStore(),
    now: () => Date.now(),
    newId: () => newMessageId(),
  };
}

/**
 * Binds a ChatRoomController to React: one controller per mounted room, started on mount, fed the
 * browser's online/offline and tab visibility events, stopped on unmount.
 */
export function useChatRoom(options: ChatRoomOptions): {
  controller: ChatRoomController;
  snapshot: ChatSnapshot;
} {
  const ref = useRef<ChatRoomController | null>(null);
  ref.current ??= new ChatRoomController(options, browserDeps());
  const controller = ref.current;
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );

  useEffect(() => {
    const online = () => controller.setOnline(true);
    const offline = () => controller.setOnline(false);
    const visibility = () => controller.setVisible(document.visibilityState !== "hidden");
    controller.setOnline(navigator.onLine);
    controller.setVisible(document.visibilityState !== "hidden");
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", visibility);
    controller.start();
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", visibility);
      controller.stop();
    };
  }, [controller]);

  return { controller, snapshot };
}
