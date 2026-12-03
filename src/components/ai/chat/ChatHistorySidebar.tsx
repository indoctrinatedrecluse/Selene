"use client";

import React, { useState } from "react";
import { Archive, ArchiveRestore, FolderClosed, MessageSquarePlus, Plus, Trash2 } from "lucide-react";
import type { ChatSession, ChatWorkspaceFolder } from "@/lib/ai/chat-history";
import { formatWorkspaceName } from "@/lib/ai/chat-history";

interface ChatHistorySidebarProps {
  folders: ChatWorkspaceFolder[];
  workspace: string;
  sessions: ChatSession[];
  activeSessionId: string | null;
  showArchived: boolean;
  onToggleArchived: () => void;
  onSelectWorkspace: (workspace: string) => void;
  onSelectSession: (sessionId: string) => void;
  onNewChat: () => void;
  onArchiveSession: (sessionId: string) => void;
  onRestoreSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
}

function formatRelative(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const minute = 60_000;
  if (diff < minute) return "now";
  if (diff < 60 * minute) return `${Math.floor(diff / minute)}m`;
  if (diff < 24 * 60 * minute) return `${Math.floor(diff / (60 * minute))}h`;
  const days = Math.floor(diff / (24 * 60 * minute));
  if (days < 30) return `${days}d`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function ChatHistorySidebar({
  folders,
  workspace,
  sessions,
  activeSessionId,
  showArchived,
  onToggleArchived,
  onSelectWorkspace,
  onSelectSession,
  onNewChat,
  onArchiveSession,
  onRestoreSession,
  onDeleteSession,
}: ChatHistorySidebarProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  return (
    <div className="flex h-full min-h-0 w-full flex-col border-r border-slate-800 bg-[#080b16]">
      <div className="flex shrink-0 items-center justify-between border-b border-slate-800 px-2.5 py-2">
        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
          Chats
        </span>
        <button
          type="button"
          onClick={onNewChat}
          title="Start a new chat (archives the current one)"
          className="flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-sky-300 hover:bg-sky-500/20"
        >
          <Plus className="h-3 w-3" />
          <span>New</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-2">
        <p className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wider text-slate-600">
          Workspaces
        </p>
        <div className="mb-3 space-y-0.5">
          {folders.map((folder) => {
            const isActive = folder.workspace === workspace;
            return (
              <button
                key={folder.workspace}
                type="button"
                onClick={() => onSelectWorkspace(folder.workspace)}
                title={`${folder.activeCount} open · ${folder.archivedCount} archived`}
                className={`flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-[11.5px] transition-colors ${
                  isActive
                    ? "bg-slate-800 text-slate-100"
                    : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                }`}
              >
                <FolderClosed
                  className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-sky-400" : "text-slate-500"}`}
                />
                <span className="truncate">
                  {folder.name || formatWorkspaceName(folder.workspace)}
                </span>
                <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-500">
                  {folder.activeCount}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mb-1 flex items-center justify-between px-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-600">
            {showArchived ? "Archived" : "Recent"}
          </span>
          <button
            type="button"
            onClick={onToggleArchived}
            title={showArchived ? "Show open chats" : "Show archived chats"}
            className={`rounded px-1 py-0.5 text-[10px] ${
              showArchived ? "bg-amber-500/15 text-amber-300" : "text-slate-500 hover:text-slate-300"
            }`}
          >
            {showArchived ? "Archive" : "Active"}
          </button>
        </div>

        <div className="space-y-0.5">
          {sessions.length === 0 && (
            <p className="px-1.5 py-2 text-[11px] leading-relaxed text-slate-600">
              {showArchived
                ? "No archived chats in this workspace yet."
                : "No open chats. Ask Selene anything to start one."}
            </p>
          )}
          {sessions.map((session) => {
            const isActive = session.id === activeSessionId;
            const preview = session.messages.find((m) => m.role === "assistant")?.content || "";
            return (
              <div
                key={session.id}
                onMouseEnter={() => setHoveredId(session.id)}
                onMouseLeave={() => setHoveredId(null)}
                className={`group relative rounded px-1.5 py-1 transition-colors ${
                  isActive
                    ? "bg-sky-500/10 ring-1 ring-inset ring-sky-500/30"
                    : "hover:bg-slate-800/60"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectSession(session.id)}
                  className="block w-full text-left"
                >
                  <span
                    className={`block truncate text-[11.5px] ${
                      isActive ? "text-sky-100" : "text-slate-300"
                    }`}
                  >
                    {session.title}
                  </span>
                  <span className="mt-0.5 flex items-center gap-1 font-mono text-[9.5px] text-slate-500">
                    <span>{formatRelative(session.updatedAt)}</span>
                    <span>·</span>
                    <span>{session.messages.length} msg</span>
                  </span>
                  {!isActive && preview && (
                    <span className="mt-0.5 block truncate text-[10px] text-slate-600">
                      {preview.replace(/[#*`>]/g, "").slice(0, 60)}
                    </span>
                  )}
                </button>

                {hoveredId === session.id && (
                  <div className="absolute right-1 top-1 flex items-center gap-0.5 rounded bg-[#080b16]/95 px-0.5">
                    {session.archived ? (
                      <button
                        type="button"
                        onClick={() => onRestoreSession(session.id)}
                        title="Restore chat"
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-emerald-400"
                      >
                        <ArchiveRestore className="h-3 w-3" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onArchiveSession(session.id)}
                        title="Archive chat"
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-amber-400"
                      >
                        <Archive className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteSession(session.id)}
                      title="Delete chat permanently"
                      className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="shrink-0 border-t border-slate-800 px-2.5 py-1.5">
        <p className="flex items-center gap-1 text-[10px] text-slate-600">
          <MessageSquarePlus className="h-2.5 w-2.5" />
          <span>Stored locally per workspace</span>
        </p>
      </div>
    </div>
  );
}

