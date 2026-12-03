"use client";

import React, { useState } from "react";
import {
  ArrowUpRight,
  GitBranch,
  GitMerge,
  Plus,
  Trash2,
  Check,
  CircleDot,
  ArrowDownLeft,
} from "lucide-react";
import {
  GitGraphState,
  branchColor,
  checkoutGitBranch,
  createGitBranch,
  deleteGitBranch,
  formatGitTime,
  mergeGitBranch,
} from "@/lib/git/graph";

interface GitBranchesPanelProps {
  graph: GitGraphState;
  className?: string;
}

export function GitBranchesPanel({ graph, className = "" }: GitBranchesPanelProps) {
  const [newBranch, setNewBranch] = useState("");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const notify = (ok: boolean, text: string) => {
    setFeedback({ ok, text });
    window.setTimeout(() => setFeedback(null), 3200);
  };

  const handleCreate = () => {
    const result = createGitBranch(newBranch);
    if (result.ok) {
      notify(true, `Switched to new branch ${newBranch.trim()}`);
      setNewBranch("");
    } else {
      notify(false, result.error || "Could not create the branch.");
    }
  };

  const handleCheckout = (name: string) => {
    const result = checkoutGitBranch(name);
    notify(result.ok, result.ok ? `Checked out ${name}` : result.error || "Checkout failed.");
  };

  const handleMerge = (name: string) => {
    const result = mergeGitBranch(name);
    notify(result.ok, result.ok ? `Merged ${name} into ${graph.head}` : result.error || "Merge failed.");
  };

  const handleDelete = (name: string) => {
    const result = deleteGitBranch(name);
    notify(result.ok, result.ok ? `Deleted ${name}` : result.error || "Delete failed.");
  };

  return (
    <div className={`flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-2 ${className}`}>
      <div className="mb-2 flex items-center gap-1.5">
        <input
          value={newBranch}
          onChange={(event) => setNewBranch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") handleCreate();
          }}
          placeholder="feat/new-branch"
          className="min-w-0 flex-1 rounded-lg border border-slate-800 bg-slate-950/70 px-2 py-1 font-mono text-[11px] text-slate-200 placeholder:text-slate-600 focus:border-sky-500/60 focus:outline-none"
        />
        <button
          type="button"
          onClick={handleCreate}
          disabled={newBranch.trim().length < 2}
          className="flex items-center gap-1 rounded-lg bg-sky-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
        >
          <Plus className="h-3 w-3" />
          <span>Branch</span>
        </button>
      </div>

      {feedback && (
        <p
          className={`mb-2 rounded-md border px-2 py-1 text-[10.5px] ${
            feedback.ok
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/30 bg-rose-500/10 text-rose-200"
          }`}
        >
          {feedback.text}
        </p>
      )}

      <div className="space-y-1">
        {graph.branches.map((branch) => {
          const active = branch.name === graph.head;
          return (
            <div
              key={branch.name}
              className={`rounded-lg border px-2 py-1.5 transition-colors ${
                active
                  ? "border-sky-500/40 bg-sky-500/10"
                  : "border-slate-800 bg-slate-950/40 hover:border-slate-700"
              }`}
            >
              <div className="flex items-center gap-1.5">
                {active ? (
                  <CircleDot
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: branchColor(branch.name) }}
                  />
                ) : (
                  <GitBranch
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: branchColor(branch.name) }}
                  />
                )}
                <span className="truncate font-mono text-[11.5px] text-slate-200">{branch.name}</span>
                <span className="ml-auto flex shrink-0 items-center gap-1 font-mono text-[9.5px] text-slate-500">
                  <ArrowUpRight className="h-2.5 w-2.5 text-emerald-400" />
                  {branch.ahead}
                  <ArrowDownLeft className="h-2.5 w-2.5 text-amber-400" />
                  {branch.behind}
                </span>
              </div>
              <p className="mt-1 truncate pl-5 font-mono text-[9.5px] text-slate-500">
                {branch.head} · {formatGitTime(branch.updatedAt)} · {branch.upstream}
              </p>
              <div className="mt-1 flex items-center gap-1 pl-5">
                {!active ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleCheckout(branch.name)}
                      className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                    >
                      checkout
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMerge(branch.name)}
                      className="flex items-center gap-1 rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                    >
                      <GitMerge className="h-3 w-3" />
                      merge
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(branch.name)}
                      className="rounded border border-slate-700 p-1 text-rose-300 hover:bg-rose-500/15"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </>
                ) : (
                  <span className="flex items-center gap-1 text-[10px] text-emerald-300">
                    <Check className="h-3 w-3" />
                    current branch
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
