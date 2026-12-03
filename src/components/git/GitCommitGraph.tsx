"use client";

import React, { useMemo, useState } from "react";
import { GitBranch, Search, Tag, GitMerge, CircleDot } from "lucide-react";
import {
  GitGraphState,
  branchColor,
  formatGitTime,
  layoutGitGraph,
} from "@/lib/git/graph";

interface GitCommitGraphProps {
  graph: GitGraphState;
  selectedId: string | null;
  onSelect: (commitId: string) => void;
  className?: string;
}

const ROW_HEIGHT = 42;
const LANE_WIDTH = 16;

export function GitCommitGraph({ graph, selectedId, onSelect, className = "" }: GitCommitGraphProps) {
  const [branchFilter, setBranchFilter] = useState<string>("all");
  const [query, setQuery] = useState("");

  const commits = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return graph.commits.filter((commit) => {
      if (branchFilter !== "all" && commit.branch !== branchFilter) return false;
      if (!needle) return true;
      return (
        commit.message.toLowerCase().includes(needle) ||
        commit.id.includes(needle) ||
        commit.author.toLowerCase().includes(needle)
      );
    });
  }, [graph.commits, branchFilter, query]);

  const layout = useMemo(() => layoutGitGraph(commits), [commits]);
  const headBranch = graph.branches.find((branch) => branch.name === graph.head);
  const graphWidth = 20 + layout.laneCount * LANE_WIDTH;

  return (
    <div className={`flex min-h-0 flex-1 flex-col ${className}`}>
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800/80 px-3 py-2">
        <div className="relative flex min-w-[140px] flex-1 items-center">
          <Search className="pointer-events-none absolute left-2 h-3 w-3 text-slate-500" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter commits, sha, author…"
            className="w-full rounded-lg border border-slate-800 bg-slate-950/70 py-1 pl-7 pr-2 text-[11px] text-slate-200 placeholder:text-slate-600 focus:border-sky-500/60 focus:outline-none"
          />
        </div>
        <div className="flex max-w-full items-center gap-1 overflow-x-auto">
          <button
            type="button"
            onClick={() => setBranchFilter("all")}
            className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] transition-colors ${
              branchFilter === "all"
                ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                : "border-slate-800 text-slate-400 hover:text-slate-200"
            }`}
          >
            all
          </button>
          {graph.branches.map((branch) => (
            <button
              key={branch.name}
              type="button"
              onClick={() => setBranchFilter(branch.name)}
              className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                branchFilter === branch.name
                  ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                  : "border-slate-800 text-slate-400 hover:text-slate-200"
              }`}
              style={branchFilter === branch.name ? { color: branchColor(branch.name) } : undefined}
            >
              {branch.name}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-2 py-1">
        <div className="relative" style={{ minWidth: "100%" }}>
          <svg
            width={graphWidth}
            height={Math.max(layout.rows.length * ROW_HEIGHT, ROW_HEIGHT)}
            className="pointer-events-none absolute left-0 top-0"
            aria-hidden="true"
          >
            {layout.edges.map((edge, index) => {
              const x1 = 10 + edge.fromLane * LANE_WIDTH;
              const y1 = edge.fromRow * ROW_HEIGHT + ROW_HEIGHT / 2;
              const x2 = 10 + edge.toLane * LANE_WIDTH;
              const y2 = edge.toRow * ROW_HEIGHT + ROW_HEIGHT / 2;
              const mid = Math.max(18, Math.abs(y2 - y1) / 2);
              return (
                <path
                  key={`${edge.fromRow}-${edge.toRow}-${index}`}
                  d={`M ${x1} ${y1} C ${x1} ${y1 + mid}, ${x2} ${y2 - mid}, ${x2} ${y2}`}
                  fill="none"
                  stroke={edge.color}
                  strokeOpacity={0.5}
                  strokeWidth={1.6}
                />
              );
            })}
            {layout.rows.map((row, index) => {
              const cx = 10 + row.lane * LANE_WIDTH;
              const cy = index * ROW_HEIGHT + ROW_HEIGHT / 2;
              const isHead = headBranch?.head === row.commit.id;
              return (
                <g key={row.commit.id}>
                  {isHead && (
                    <circle cx={cx} cy={cy} r={8} fill="none" stroke="#38bdf8" strokeOpacity={0.7} />
                  )}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={row.commit.parents.length > 1 ? 5.5 : 4.5}
                    fill={branchColor(row.commit.branch)}
                    stroke="#05080f"
                    strokeWidth={1.5}
                  />
                </g>
              );
            })}
          </svg>

          <div style={{ paddingLeft: graphWidth }}>
            {layout.rows.map((row) => {
              const commit = row.commit;
              const selected = selectedId === commit.id;
              const branchHeads = graph.branches.filter((branch) => branch.head === commit.id);
              return (
                <button
                  key={commit.id}
                  type="button"
                  onClick={() => onSelect(commit.id)}
                  style={{ height: ROW_HEIGHT }}
                  className={`group flex w-full items-center gap-2 rounded-md px-1.5 text-left transition-colors ${
                    selected
                      ? "bg-sky-500/10 ring-1 ring-inset ring-sky-500/40"
                      : "hover:bg-slate-800/40"
                  }`}
                >
                  <span className="flex min-w-0 flex-1 flex-col justify-center">
                    <span className="flex min-w-0 items-center gap-1.5">
                      {commit.parents.length > 1 && (
                        <GitMerge className="h-3 w-3 shrink-0 text-violet-300" />
                      )}
                      <span className="truncate text-[11.5px] font-medium text-slate-200">
                        {commit.message}
                      </span>
                      {commit.tags.map((tag) => (
                        <span
                          key={tag}
                          className="flex shrink-0 items-center gap-0.5 rounded border border-amber-500/40 bg-amber-500/10 px-1 font-mono text-[9px] text-amber-200"
                        >
                          <Tag className="h-2.5 w-2.5" />
                          {tag}
                        </span>
                      ))}
                      {branchHeads.map((branch) => (
                        <span
                          key={branch.name}
                          className="flex shrink-0 items-center gap-0.5 rounded border px-1 font-mono text-[9px]"
                          style={{
                            borderColor: `${branchColor(branch.name)}66`,
                            color: branchColor(branch.name),
                            background: `${branchColor(branch.name)}14`,
                          }}
                        >
                          {branch.name === graph.head ? (
                            <CircleDot className="h-2.5 w-2.5" />
                          ) : (
                            <GitBranch className="h-2.5 w-2.5" />
                          )}
                          {branch.name}
                        </span>
                      ))}
                    </span>
                    <span className="truncate font-mono text-[9.5px] text-slate-500">
                      {commit.author} · {formatGitTime(commit.timestamp)} · {commit.id}
                      {selected && (
                        <span className="ml-1.5 text-emerald-400">
                          +{commit.insertions} / -{commit.deletions}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {layout.rows.length === 0 && (
            <p className="px-3 py-6 text-center text-[11.5px] text-slate-500">
              No commits match this filter.
            </p>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-between border-t border-slate-800/80 px-3 py-1.5 font-mono text-[9.5px] text-slate-500">
        <span>
          {layout.rows.length} / {graph.commits.length} commits · {layout.laneCount} lanes
        </span>
        <span>
          on <span className="text-sky-300">{graph.head}</span>
          {headBranch ? ` · ahead ${headBranch.ahead}` : ""}
        </span>
      </div>
    </div>
  );
}
