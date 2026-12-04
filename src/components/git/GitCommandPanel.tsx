"use client";

import React, { useCallback, useRef, useState } from "react";
import {
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  GitCommit,
  RefreshCw,
  Tag,
  Terminal,
  Trash2,
} from "lucide-react";
import {
  GitGraphState,
  createGitTag,
  formatGitTime,
  pushGitBranch,
  recordCommit,
  resetGitGraph,
} from "@/lib/git/graph";
import { APP_VERSION } from "@/lib/version";

interface GitCommandPanelProps {
  graph: GitGraphState;
  /** Number of pending workspace changes, surfaced by `git status`. */
  changedFiles: number;
  className?: string;
}

interface LogLine {
  id: number;
  tone: "cmd" | "out" | "ok" | "err";
  text: string;
}

const TONE_CLASS: Record<LogLine["tone"], string> = {
  cmd: "text-sky-300",
  out: "text-slate-400",
  ok: "text-emerald-300",
  err: "text-rose-300",
};

export function GitCommandPanel({
  graph,
  changedFiles,
  className = "",
}: GitCommandPanelProps) {
  const cursorRef = useRef(2);
  const nextId = useCallback(() => {
    cursorRef.current += 1;
    return cursorRef.current;
  }, []);
  const [log, setLog] = useState<LogLine[]>([
    { id: 1, tone: "out", text: `Selene forge shell · repo at ${graph.head}` },
    { id: 2, tone: "out", text: "Type a command or use the deck below." },
  ]);
  const [command, setCommand] = useState("");
  const [commitMessage, setCommitMessage] = useState("");

  const push = useCallback(
    (tone: LogLine["tone"], text: string) => {
      setLog((prev) => [...prev.slice(-80), { id: nextId(), tone, text }]);
    },
    [nextId]
  );

  const run = useCallback(
    (raw: string) => {
      const trimmed = raw.trim();
      if (!trimmed) return;
      push("cmd", `$ ${trimmed}`);
      const [verb, ...rest] = trimmed.split(/\s+/);
      const argument = rest.join(" ").trim();

      switch (verb) {
        case "status": {
          push("out", `On branch ${graph.head}`);
          push("out", `${changedFiles} file(s) not staged for commit`);
          push(
            "out",
            `${graph.branches.length} branches · ${graph.tags.length} tags · ${graph.commits.length} commits`
          );
          break;
        }
        case "log": {
          for (const commit of graph.commits.slice(0, 8)) {
            push("out", `${commit.id}  ${formatGitTime(commit.timestamp)}  ${commit.message}`);
          }
          break;
        }
        case "branch":
        case "branches": {
          for (const branch of graph.branches) {
            push("out", `${branch.name === graph.head ? "*" : " "} ${branch.name}  ${branch.head}`);
          }
          break;
        }
        case "tag": {
          const headCommit = graph.branches.find((branch) => branch.name === graph.head)?.head;
          if (!argument || !headCommit) {
            push("err", "usage: tag <name>  (tags the current HEAD)");
            break;
          }
          const result = createGitTag(argument, headCommit, "Created from the command deck");
          push(
            result.ok ? "ok" : "err",
            result.ok ? `tagged ${headCommit} with ${argument}` : result.error || "failed"
          );
          break;
        }
        case "push": {
          pushGitBranch(graph.head);
          push("ok", `pushed ${graph.head} to origin/${graph.head}`);
          break;
        }
        case "fetch": {
          push("out", "From github.com:abmitra/selene");
          push("ok", `fetched origin — ${graph.commits.length} local commits tracked`);
          break;
        }
        case "pull": {
          push("ok", `Already up to date with origin/${graph.head}.`);
          break;
        }
        case "stash": {
          push("ok", `Saved working directory and index state WIP on ${graph.head}`);
          break;
        }
        case "commit": {
          const message = argument || commitMessage.trim();
          if (!message) {
            push("err", "usage: commit <message>  (or use the composer above)");
            break;
          }
          const commit = recordCommit({
            message,
            filesChanged: Math.max(1, changedFiles),
            insertions: 12 + changedFiles * 3,
            deletions: 2,
          });
          push("ok", `[${graph.head} ${commit.id}] ${message}`);
          setCommitMessage("");
          break;
        }
        case "reset": {
          resetGitGraph();
          push("ok", "demo graph re-seeded");
          break;
        }
        default:
          push(
            "err",
            `unknown command "${verb}" — try status, log, branch, commit, push, fetch, pull, stash, tag, reset`
          );
      }
    },
    [changedFiles, commitMessage, graph, push]
  );

  const deck = [
    { label: "status", icon: Terminal, action: () => run("status") },
    { label: "log", icon: GitCommit, action: () => run("log") },
    { label: "branches", icon: Archive, action: () => run("branch") },
    {
      label: "commit",
      icon: Check,
      action: () => run(`commit ${commitMessage.trim() || "chore: snapshot workspace"}`),
    },
    { label: "push", icon: ArrowUpFromLine, action: () => run("push") },
    { label: "fetch", icon: RefreshCw, action: () => run("fetch") },
    { label: "pull", icon: ArrowDownToLine, action: () => run("pull") },
    { label: "stash", icon: Archive, action: () => run("stash") },
    { label: `tag v${APP_VERSION}`, icon: Tag, action: () => run(`tag v${APP_VERSION}`) },
    { label: "reset demo", icon: Trash2, action: () => run("reset") },
  ];

  return (
    <div className={`flex min-h-0 flex-1 flex-col ${className}`}>
      <div className="border-b border-slate-800/80 px-3 py-2">
        <div className="flex items-center gap-1.5">
          <textarea
            value={commitMessage}
            onChange={(event) => setCommitMessage(event.target.value)}
            placeholder="feat(git): describe your commit…"
            rows={2}
            className="min-w-0 flex-1 resize-none rounded-lg border border-slate-800 bg-slate-950/70 px-2 py-1 font-mono text-[11px] text-slate-200 placeholder:text-slate-600 focus:border-sky-500/60 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => run(`commit ${commitMessage.trim() || "chore: snapshot workspace"}`)}
            className="flex shrink-0 items-center gap-1 rounded-lg bg-sky-600 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-500"
          >
            <GitCommit className="h-3 w-3" />
            Commit
          </button>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1">
          {deck.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={item.action}
              className="flex items-center gap-1 rounded border border-slate-800 bg-slate-950/60 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 transition-colors hover:border-sky-500/40 hover:text-sky-200"
            >
              <item.icon className="h-3 w-3" />
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto bg-[#05080f] px-2 py-1.5">
        {log.map((line) => (
          <p
            key={line.id}
            className={`whitespace-pre-wrap break-words font-mono text-[10.5px] leading-relaxed ${TONE_CLASS[line.tone]}`}
          >
            {line.text}
          </p>
        ))}
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          run(command);
          setCommand("");
        }}
        className="flex shrink-0 items-center gap-1.5 border-t border-slate-800 bg-[#080b16] px-2 py-1.5"
      >
        <span className="font-mono text-[11px] text-emerald-400">$</span>
        <input
          value={command}
          onChange={(event) => setCommand(event.target.value)}
          placeholder="git status"
          className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-slate-200 placeholder:text-slate-600 focus:outline-none"
        />
        <button
          type="submit"
          className="rounded border border-slate-700 px-2 py-0.5 font-mono text-[10px] text-slate-300 hover:bg-slate-800"
        >
          run
        </button>
      </form>
    </div>
  );
}

