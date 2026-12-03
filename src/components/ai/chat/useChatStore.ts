"use client";

import { useEffect, useState } from "react";
import {
  ChatStore,
  ChatWorkspaceFolder,
  GENERAL_WORKSPACE,
  listChatFolders,
  loadChatStore,
  subscribeChatStore,
} from "@/lib/ai/chat-history";

/**
 * Subscribes to the localStorage-backed chat store so every chat surface in the
 * app (panel, sidebar, editor widgets) stays in sync without prop drilling.
 *
 * The snapshot is hydrated lazily on first render (`loadChatStore` is SSR-safe
 * and returns an empty store on the server) and then only refreshed from the
 * store's own change events, so no state is set synchronously inside effects.
 */
export function useChatStore() {
  const [store, setStore] = useState<ChatStore>(() => loadChatStore());

  useEffect(() => {
    const unsubscribe = subscribeChatStore(() => {
      setStore(loadChatStore());
    });
    const handleStorage = (event: StorageEvent) => {
      if (!event.key || event.key.includes("chat.store")) setStore(loadChatStore());
    };
    window.addEventListener("storage", handleStorage);
    return () => {
      unsubscribe();
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  const folders: ChatWorkspaceFolder[] = listChatFolders(store).filter(
    (folder) => folder.workspace === GENERAL_WORKSPACE || folder.activeCount + folder.archivedCount > 0
  );

  return { store, folders, refresh: () => setStore(loadChatStore()) };
}

