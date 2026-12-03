/**
 * Selene Chat History Store
 *
 * Persists AI chat transcripts per workspace in localStorage. A "workspace" is
 * the document folder a chat is opened against (`documents`, `samples`, or any
 * user-created folder); conversations that are not attached to a workspace live
 * in the reserved `general` bucket.
 *
 * Archiving rules:
 * - Starting a new chat inside a workspace auto-archives the previously active
 *   chat for that workspace, so the transcript pane never mixes sessions.
 * - Archived chats stay browsable and can be restored at any time.
 */

export const CHAT_STORAGE_KEY = "selene.chat.store.v1";
export const GENERAL_WORKSPACE = "general";
const CHAT_STORE_EVENT = "selene:chat-store-changed";
const MAX_SESSIONS_PER_WORKSPACE = 60;

export type ChatMessageRole = "user" | "assistant";

export type ChatToolCallStatus = "running" | "success" | "error";

/** Approval state for tools that touch the host (commands, network, filesystem). */
export type ChatToolApproval = "pending" | "approved" | "denied" | "auto" | "not-required";

export interface ChatToolCall {
  id: string;
  name: string;
  input: unknown;
  output?: unknown;
  status: ChatToolCallStatus;
  /** Present when the tool cannot run until the operator decides. */
  requiresApproval?: boolean;
  approval?: ChatToolApproval;
  /** Human-facing explanation surfaced by the permission card. */
  permissionSummary?: string;
}

export interface ChatMessage {
  id: string;
  role: ChatMessageRole;
  content: string;
  reasoning?: string;
  toolCalls?: ChatToolCall[];
  provider?: string;
  error?: string;
  /** Structured error card: short headline. */
  errorTitle?: string;
  /** Structured error card: recovery hint. */
  errorHint?: string;
  /** Stable code from the engine, e.g. `insufficient-credits`. */
  errorCode?: string;
  /** Provider console link for billing / key management. */
  errorDocsUrl?: string;
  /** Token and cost accounting for the turn (when reported). */
  usage?: ChatMessageUsage;
  createdAt: number;
}

/** Persisted token/cost telemetry for one assistant turn. */
export interface ChatMessageUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  costUsd?: number;
  estimated?: boolean;
  provider?: string;
  model?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  workspace: string;
  messages: ChatMessage[];
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ChatWorkspaceFolder {
  workspace: string;
  name: string;
  activeCount: number;
  archivedCount: number;
}

export interface ChatStore {
  sessions: ChatSession[];
  activeByWorkspace: Record<string, string | null>;
}

const EMPTY_STORE: ChatStore = { sessions: [], activeByWorkspace: {} };

function createId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${random}`;
}

export function formatWorkspaceName(workspace: string): string {
  if (!workspace || workspace === GENERAL_WORKSPACE) return "General";
  return workspace
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function loadChatStore(): ChatStore {
  if (typeof window === "undefined") return { sessions: [], activeByWorkspace: {} };
  try {
    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return { ...EMPTY_STORE, activeByWorkspace: {} };
    const parsed = JSON.parse(raw) as Partial<ChatStore>;
    const sessions = Array.isArray(parsed.sessions)
      ? parsed.sessions.filter(
          (session): session is ChatSession =>
            !!session && typeof session.id === "string" && Array.isArray(session.messages)
        )
      : [];
    const activeByWorkspace =
      parsed.activeByWorkspace && typeof parsed.activeByWorkspace === "object"
        ? parsed.activeByWorkspace
        : {};
    return { sessions, activeByWorkspace };
  } catch {
    return { ...EMPTY_STORE, activeByWorkspace: {} };
  }
}

export function saveChatStore(store: ChatStore): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(store));
    window.dispatchEvent(new CustomEvent(CHAT_STORE_EVENT));
  } catch {
    // Quota exceeded — chat history is best-effort and never blocks the editor.
  }
}

export function subscribeChatStore(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(CHAT_STORE_EVENT, listener);
  return () => window.removeEventListener(CHAT_STORE_EVENT, listener);
}

/** Derives the folder list (one folder per workspace) from the stored sessions. */
export function listChatFolders(store: ChatStore = loadChatStore()): ChatWorkspaceFolder[] {
  const byWorkspace = new Map<string, ChatWorkspaceFolder>();

  const touch = (workspace: string): ChatWorkspaceFolder => {
    const key = workspace || GENERAL_WORKSPACE;
    const existing = byWorkspace.get(key);
    if (existing) return existing;
    const created: ChatWorkspaceFolder = {
      workspace: key,
      name: formatWorkspaceName(key),
      activeCount: 0,
      archivedCount: 0,
    };
    byWorkspace.set(key, created);
    return created;
  };

  touch(GENERAL_WORKSPACE);
  for (const session of store.sessions) {
    const folder = touch(session.workspace);
    if (session.archived) folder.archivedCount += 1;
    else folder.activeCount += 1;
  }

  return Array.from(byWorkspace.values()).sort((a, b) => {
    const rank = (workspace: string) => (workspace === GENERAL_WORKSPACE ? 0 : 1);
    if (rank(a.workspace) !== rank(b.workspace)) return rank(a.workspace) - rank(b.workspace);
    return a.name.localeCompare(b.name);
  });
}

export function listWorkspaceSessions(
  workspace: string,
  options: { archived?: boolean } = {}
): ChatSession[] {
  const wantArchived = options.archived ?? false;
  return loadChatStore()
    .sessions.filter(
      (session) =>
        (session.workspace || GENERAL_WORKSPACE) === (workspace || GENERAL_WORKSPACE) &&
        session.archived === wantArchived
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getActiveSession(workspace: string): ChatSession | null {
  const store = loadChatStore();
  const key = workspace || GENERAL_WORKSPACE;
  const activeId = store.activeByWorkspace[key];
  const session = activeId ? store.sessions.find((item) => item.id === activeId) : null;
  if (session && !session.archived) return session;

  // Heal a stale pointer by falling back to the most recent open session.
  const fallback = store.sessions
    .filter((item) => (item.workspace || GENERAL_WORKSPACE) === key && !item.archived)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return fallback ?? null;
}

export function setActiveSession(workspace: string, sessionId: string | null): void {
  const store = loadChatStore();
  const key = workspace || GENERAL_WORKSPACE;
  store.activeByWorkspace[key] = sessionId;
  saveChatStore(store);
}

/**
 * Creates a fresh chat session, archiving the currently active session for the
 * same workspace first.
 */
export function createChatSession(workspace: string, title = "New chat"): ChatSession {
  const store = loadChatStore();
  const key = workspace || GENERAL_WORKSPACE;
  const now = Date.now();

  const currentActiveId = store.activeByWorkspace[key];
  store.sessions = store.sessions.map((session) =>
    session.id === currentActiveId ? { ...session, archived: true, updatedAt: now } : session
  );

  const session: ChatSession = {
    id: createId("chat"),
    title,
    workspace: key,
    messages: [],
    archived: false,
    createdAt: now,
    updatedAt: now,
  };

  store.sessions = [session, ...store.sessions];
  store.activeByWorkspace[key] = session.id;
  store.sessions = pruneSessions(store.sessions);
  saveChatStore(store);
  return session;
}



export function updateChatSession(
  sessionId: string,
  patch: Partial<Pick<ChatSession, "title" | "archived" | "messages">>
): ChatSession | null {
  const store = loadChatStore();
  let updated: ChatSession | null = null;
  store.sessions = store.sessions.map((session) => {
    if (session.id !== sessionId) return session;
    updated = { ...session, ...patch, updatedAt: Date.now() };
    return updated;
  });
  if (updated) saveChatStore(store);
  return updated;
}

export function appendChatMessage(sessionId: string, message: ChatMessage): ChatSession | null {
  const store = loadChatStore();
  let updated: ChatSession | null = null;
  store.sessions = store.sessions.map((session) => {
    if (session.id !== sessionId) return session;
    const messages = [...session.messages, message];
    updated = {
      ...session,
      messages,
      title:
        session.title === "New chat" && message.role === "user"
          ? deriveTitle(message.content)
          : session.title,
      updatedAt: Date.now(),
    };
    return updated;
  });
  if (updated) saveChatStore(store);
  return updated;
}

export function replaceChatMessage(
  sessionId: string,
  messageId: string,
  message: ChatMessage
): ChatSession | null {
  const store = loadChatStore();
  let updated: ChatSession | null = null;
  store.sessions = store.sessions.map((session) => {
    if (session.id !== sessionId) return session;
    updated = {
      ...session,
      messages: session.messages.map((item) => (item.id === messageId ? message : item)),
      updatedAt: Date.now(),
    };
    return updated;
  });
  if (updated) saveChatStore(store);
  return updated;
}

export function updateChatMessage(
  sessionId: string,
  messageId: string,
  patch: (message: ChatMessage) => ChatMessage
): ChatSession | null {
  const store = loadChatStore();
  let changed = false;
  let updated: ChatSession | null = null;
  store.sessions = store.sessions.map((session) => {
    if (session.id !== sessionId) return session;
    const messages = session.messages.map((item) => {
      if (item.id !== messageId) return item;
      const next = patch(item);
      if (next !== item) changed = true;
      return next;
    });
    if (!changed) return session;
    updated = { ...session, messages, updatedAt: Date.now() };
    return updated;
  });
  if (updated) saveChatStore(store);
  return updated;
}

/** Patches a single tool call inside a persisted assistant message. */
export function patchChatToolCall(
  sessionId: string,
  messageId: string,
  callId: string,
  patch: Partial<ChatToolCall>
): ChatSession | null {
  return updateChatMessage(sessionId, messageId, (message) => {
    if (!message.toolCalls?.length) return message;
    let touched = false;
    const toolCalls = message.toolCalls.map((call) => {
      if (call.id !== callId) return call;
      touched = true;
      return { ...call, ...patch };
    });
    return touched ? { ...message, toolCalls } : message;
  });
}

export function archiveChatSession(sessionId: string): void {
  const store = loadChatStore();
  const target = store.sessions.find((session) => session.id === sessionId);
  if (!target) return;
  const now = Date.now();
  store.sessions = store.sessions.map((session) =>
    session.id === sessionId ? { ...session, archived: true, updatedAt: now } : session
  );
  const key = target.workspace || GENERAL_WORKSPACE;
  if (store.activeByWorkspace[key] === sessionId) {
    const nextOpen = store.sessions
      .filter((session) => (session.workspace || GENERAL_WORKSPACE) === key && !session.archived)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    store.activeByWorkspace[key] = nextOpen ? nextOpen.id : null;
  }
  saveChatStore(store);
}

export function restoreChatSession(sessionId: string): void {
  const store = loadChatStore();
  const target = store.sessions.find((session) => session.id === sessionId);
  if (!target) return;
  const key = target.workspace || GENERAL_WORKSPACE;
  store.sessions = store.sessions.map((session) =>
    session.id === sessionId ? { ...session, archived: false, updatedAt: Date.now() } : session
  );
  store.activeByWorkspace[key] = sessionId;
  saveChatStore(store);
}

export function deleteChatSession(sessionId: string): void {
  const store = loadChatStore();
  const target = store.sessions.find((session) => session.id === sessionId);
  store.sessions = store.sessions.filter((session) => session.id !== sessionId);
  if (target) {
    const key = target.workspace || GENERAL_WORKSPACE;
    if (store.activeByWorkspace[key] === sessionId) {
      const nextOpen = store.sessions
        .filter((session) => (session.workspace || GENERAL_WORKSPACE) === key && !session.archived)
        .sort((a, b) => b.updatedAt - a.updatedAt)[0];
      store.activeByWorkspace[key] = nextOpen ? nextOpen.id : null;
    }
  }
  saveChatStore(store);
}

export function clearWorkspaceChats(
  workspace: string,
  options: { archivedOnly?: boolean } = {}
): void {
  const store = loadChatStore();
  const key = workspace || GENERAL_WORKSPACE;
  store.sessions = store.sessions.filter((session) => {
    const sameWorkspace = (session.workspace || GENERAL_WORKSPACE) === key;
    if (!sameWorkspace) return true;
    if (options.archivedOnly) return !session.archived;
    return false;
  });
  if (!options.archivedOnly) store.activeByWorkspace[key] = null;
  saveChatStore(store);
}

function pruneSessions(sessions: ChatSession[]): ChatSession[] {
  const byWorkspace = new Map<string, ChatSession[]>();
  for (const session of sessions) {
    const key = session.workspace || GENERAL_WORKSPACE;
    const bucket = byWorkspace.get(key);
    if (bucket) bucket.push(session);
    else byWorkspace.set(key, [session]);
  }

  const kept = new Set<string>();
  for (const bucket of byWorkspace.values()) {
    bucket
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_SESSIONS_PER_WORKSPACE)
      .forEach((session) => kept.add(session.id));
  }
  return sessions.filter((session) => kept.has(session.id));
}

function deriveTitle(prompt: string): string {
  const cleaned = prompt.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New chat";
  return cleaned.length > 44 ? `${cleaned.slice(0, 44)}…` : cleaned;
}

export function createChatMessage(
  role: ChatMessageRole,
  content: string,
  extra: Partial<Omit<ChatMessage, "id" | "role" | "content" | "createdAt">> = {}
): ChatMessage {
  return {
    id: createId("msg"),
    role,
    content,
    createdAt: Date.now(),
    ...extra,
  };
}

