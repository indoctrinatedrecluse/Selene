"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  ChevronRight,
  Copy,
  GitBranch,
  GitCommit,
  Network,
  Terminal,
  X,
} from "lucide-react";
import { DocumentItem } from "@/lib/workspace-store";
import { GitCommitGraph } from "./GitCommitGraph";
import { GitBranchesPanel } from "./GitBranchesPanel";
import { GitActionsPanel } from "./GitActionsPanel";
import { GitCommandPanel } from "./GitCommandPanel";
import { branchColor, createGitTag, formatGitTime } from "@/lib/git/graph";
import { useGitActions, useGitGraph } from "@/lib/git/useGit";
import { APP_VERSION_TAG } from "@/lib/version";

type GitTab = "graph" | "branches" | "actions" | "commands";

interface GitWorkspaceModalProps {
  isOpen: boolean;
  onClose: () => void;
  documents?: DocumentItem[];
}

export function GitWorkspaceModal({ isOpen, onClose, documents = [] }: GitWorkspaceModalProps) {
  const { graph } = useGitGraph();
  const { state: actionsState, summary } = useGitActions({ live: isOpen });
  const [tab, setTab] = useState<GitTab>("graph");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState("");
  const [tagFeedback, setTagFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [isOpen, onClose]);

  const headBranch = graph.branches.find((branch) => branch.name === graph.head);
  const selected = useMemo(
    () => graph.commits.find((commit) => commit.id === selectedId) ?? graph.commits[0] ?? null,
    [graph.commits, selectedId]
  );
  const changedFiles = documents.filter((doc) => doc.content.trim().length > 0).length;

  if (!isOpen) return null;

  const tabs: Array<{ id: GitTab; label: string; icon: typeof Network; badge?: number }> = [
    { id: "graph", label: "Commit graph", icon: Network },
    { id: "branches", label: "Branches", icon: GitBranch, badge: graph.branches.length },
    { id: "actions", label: "Actions", icon: Activity, badge: summary.running },
    { id: "commands", label: "Commands", icon: Terminal },
  ];

  const handleTag = () => {
    if (!selected) return;
    const result = createGitTag(tagDraft, selected.id, "Tagged from the graph inspector");
    setTagFeedback(result.ok ? `Tagged ${selected.id} as ${tagDraft}` : result.error || "Tag failed");
    if (result.ok) setTagDraft("");
    window.setTimeout(() => setTagFeedback(null), 3000);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm">
      <div className="flex h-[82vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#070b16] shadow-2xl">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 bg-[#0a1024] px-3 py-2">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-tr from-sky-500 to-indigo-600">
              <GitBranch className="h-4 w-4 text-white" />
            </div>
            <div className="leading-tight">
              <p className="text-[12.5px] font-semibold text-slate-100">Git workspace</p>
              <p className="font-mono text-[9.5px] text-slate-500">
                abmitra/selene · {graph.commits.length} commits · {graph.branches.length} branches ·{" "}
                {graph.tags.length} tags
              </p>
            </div>
          </div>

          <div className="ml-2 flex items-center gap-1.5">
            <span
              className="flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px]"
              style={{
                borderColor: `${branchColor(graph.head)}66`,
                color: branchColor(graph.head),
                background: `${branchColor(graph.head)}14`,
              }}
            >
              <GitCommit className="h-3 w-3" />
              {graph.head}
            </span>
            {headBranch && (
              <span className="font-mono text-[9.5px] text-slate-500">
                ↑{headBranch.ahead} ↓{headBranch.behind} · {headBranch.upstream}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            title="Close (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-1 border-b border-slate-800/80 px-2">
          {tabs.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setTab(entry.id)}
              className={`flex items-center gap-1.5 border-b-2 px-2.5 py-1.5 text-[11.5px] font-medium transition-colors ${
                tab === entry.id
                  ? "border-sky-400 text-sky-300"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <entry.icon className="h-3.5 w-3.5" />
              {entry.label}
              {!!entry.badge && (
                <span className="rounded-full bg-slate-800 px-1.5 font-mono text-[9px] text-slate-300">
                  {entry.badge}
                </span>
              )}
            </button>
          ))}
        </div>


        <div className="flex min-h-0 flex-1 overflow-hidden">
          {tab === "graph" && (
            <>
              <GitCommitGraph
                graph={graph}
                selectedId={selected?.id ?? null}
                onSelect={setSelectedId}
              />
              <aside className="hidden w-64 shrink-0 overflow-y-auto border-l border-slate-800 bg-[#080d1b] px-2.5 py-2 lg:block">
                {selected ? (
                  <>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      Commit {selected.id}
                    </p>
                    <p className="mt-1 text-[12px] leading-snug text-slate-200">{selected.message}</p>
                    <dl className="mt-2 space-y-1 font-mono text-[9.5px] text-slate-500">
                      <div className="flex justify-between gap-2">
                        <dt>author</dt>
                        <dd className="text-slate-300">{selected.author}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt>email</dt>
                        <dd className="truncate text-slate-300">{selected.email}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt>time</dt>
                        <dd className="text-slate-300">{formatGitTime(selected.timestamp)}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt>branch</dt>
                        <dd style={{ color: branchColor(selected.branch) }}>{selected.branch}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt>parents</dt>
                        <dd className="truncate text-slate-300">
                          {selected.parents.join(", ") || "root"}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt>files</dt>
                        <dd className="text-slate-300">{selected.filesChanged}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt>churn</dt>
                        <dd className="text-slate-300">
                          <span className="text-emerald-400">+{selected.insertions}</span>{" "}
                          <span className="text-rose-400">-{selected.deletions}</span>
                        </dd>
                      </div>
                    </dl>
                    <button
                      type="button"
                      onClick={() => void navigator.clipboard.writeText(selected.id)}
                      className="mt-2 flex items-center gap-1 rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                    >
                      <Copy className="h-3 w-3" />
                      copy sha
                    </button>
                    <div className="mt-3 border-t border-slate-800 pt-2">
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        Tag this commit
                      </p>
                      <div className="flex items-center gap-1">
                        <input
                          value={tagDraft}
                          onChange={(event) => setTagDraft(event.target.value)}
                          placeholder={APP_VERSION_TAG}
                          className="min-w-0 flex-1 rounded border border-slate-800 bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-200 placeholder:text-slate-600 focus:border-amber-500/60 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleTag}
                          disabled={tagDraft.trim().length < 2}
                          className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-40"
                        >
                          tag
                        </button>
                      </div>
                      {tagFeedback && <p className="mt-1 text-[10px] text-amber-300">{tagFeedback}</p>}
                    </div>
                  </>
                ) : (
                  <p className="text-[11px] text-slate-500">Select a commit to inspect it.</p>
                )}
              </aside>
            </>
          )}

          {tab === "branches" && <GitBranchesPanel graph={graph} />}
          {tab === "actions" && (
            <GitActionsPanel
              branch={graph.head}
              headCommit={headBranch?.head ?? graph.commits[0]?.id ?? "0000000"}
            />
          )}
          {tab === "commands" && <GitCommandPanel graph={graph} changedFiles={changedFiles} />}
        </div>

        <div className="flex shrink-0 items-center justify-between border-t border-slate-800 bg-[#0a1024] px-3 py-1.5 font-mono text-[9.5px] text-slate-500">
          <span className="flex items-center gap-1">
            <Activity className="h-3 w-3 text-emerald-400" />
            {actionsState.runs.length} workflow runs · {summary.failed} failing
          </span>
          <span className="flex items-center gap-1">
            session commits
            <ChevronRight className="h-3 w-3" />
            <span className="text-slate-300">{graph.sessionCommits}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
