"use client";

import React, { useMemo, useState } from "react";
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleSlash,
  Clock,
  Eye,
  EyeOff,
  Loader2,
  Play,
  RotateCcw,
  Square,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import {
  WorkflowRun,
  WorkflowStatus,
  clearFinishedRuns,
  listWorkflowDefinitions,
  rerunWorkflowRun,
  startWorkflowRun,
  stopWorkflowRun,
  toggleRunWatch,
} from "@/lib/git/actions";
import { useGitActions } from "@/lib/git/useGit";

interface GitActionsPanelProps {
  /** Branch used for manually dispatched runs. */
  branch: string;
  /** Commit displayed on freshly dispatched runs. */
  headCommit: string;
  className?: string;
}

function StatusIcon({
  status,
  className = "h-3.5 w-3.5",
}: {
  status: WorkflowStatus;
  className?: string;
}) {
  switch (status) {
    case "in_progress":
      return <Loader2 className={`${className} animate-spin text-sky-400`} />;
    case "queued":
      return <Clock className={`${className} text-slate-400`} />;
    case "success":
      return <CheckCircle2 className={`${className} text-emerald-400`} />;
    case "failure":
      return <XCircle className={`${className} text-rose-400`} />;
    case "cancelled":
      return <CircleSlash className={`${className} text-amber-400`} />;
    default:
      return <CircleSlash className={`${className} text-slate-500`} />;
  }
}

function statusTone(status: WorkflowStatus): string {
  switch (status) {
    case "success":
      return "border-emerald-500/30 bg-emerald-500/5";
    case "failure":
      return "border-rose-500/30 bg-rose-500/5";
    case "cancelled":
      return "border-amber-500/30 bg-amber-500/5";
    case "in_progress":
      return "border-sky-500/40 bg-sky-500/5";
    default:
      return "border-slate-800 bg-slate-950/40";
  }
}

function formatDuration(ms: number): string {
  if (!ms) return "—";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

export function GitActionsPanel({ branch, headCommit, className = "" }: GitActionsPanelProps) {
  const { state, summary } = useGitActions();
  const definitions = listWorkflowDefinitions();
  const [workflow, setWorkflow] = useState(definitions[0]?.name ?? "");
  const [filter, setFilter] = useState<"all" | "live" | "failed">("all");

  const runs = useMemo(() => {
    if (filter === "live") {
      return state.runs.filter((run) => run.status === "queued" || run.status === "in_progress");
    }
    if (filter === "failed") {
      return state.runs.filter((run) => run.conclusion === "failure" || run.conclusion === "cancelled");
    }
    return state.runs;
  }, [state.runs, filter]);

  return (
    <div className={`flex min-h-0 flex-1 flex-col ${className}`}>
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800/80 px-3 py-2">
        <div className="flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/5 px-2 py-0.5 font-mono text-[10px] text-sky-200">
          <Activity className="h-3 w-3" />
          {summary.running} running
        </div>
        <div className="flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/5 px-2 py-0.5 font-mono text-[10px] text-emerald-200">
          <CheckCircle2 className="h-3 w-3" />
          {summary.success}
        </div>
        <div className="flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/5 px-2 py-0.5 font-mono text-[10px] text-rose-200">
          <TriangleAlert className="h-3 w-3" />
          {summary.failed}
        </div>
        <div className="ml-auto flex items-center gap-1">
          <select
            value={workflow}
            onChange={(event) => setWorkflow(event.target.value)}
            className="max-w-[160px] rounded border border-slate-800 bg-slate-950/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 focus:outline-none"
          >
            {definitions.map((definition) => (
              <option key={definition.name} value={definition.name}>
                {definition.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => startWorkflowRun(workflow, branch, headCommit, "Manual dispatch from Selene")}
            className="flex items-center gap-1 rounded bg-emerald-600 px-2 py-0.5 text-[10.5px] font-semibold text-white hover:bg-emerald-500"
          >
            <Play className="h-3 w-3" />
            Run
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 border-b border-slate-800/60 px-3 py-1">
        {(["all", "live", "failed"] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setFilter(value)}
            className={`rounded-full px-2 py-0.5 font-mono text-[10px] transition-colors ${
              filter === value
                ? "bg-slate-800 text-slate-100"
                : "text-slate-500 hover:text-slate-300"
            }`}
          >
            {value}
          </button>
        ))}
        <button
          type="button"
          onClick={clearFinishedRuns}
          className="ml-auto rounded px-1.5 py-0.5 font-mono text-[10px] text-slate-500 hover:text-rose-300"
        >
          clear finished
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-2 py-2">
        {runs.map((run) => (
          <RunCard key={run.id} run={run} />
        ))}
        {runs.length === 0 && (
          <p className="px-2 py-6 text-center text-[11.5px] text-slate-500">
            No runs match this filter.
          </p>
        )}
      </div>
    </div>
  );
}

export function RunCard({ run }: { run: WorkflowRun }) {
  const [open, setOpen] = useState(run.status === "in_progress");
  const live = run.status === "queued" || run.status === "in_progress";
  const totalSteps = run.jobs.reduce((sum, job) => sum + job.steps.length, 0);
  const doneSteps = run.jobs.reduce(
    (sum, job) => sum + job.steps.filter((step) => step.status === "success").length,
    0
  );

  return (
    <div className={`rounded-lg border transition-colors ${statusTone(run.status)}`}>
      <div className="flex items-start gap-2 px-2 py-1.5">
        <StatusIcon status={run.status} className="mt-0.5 h-4 w-4" />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setOpen((value) => !value)}
              className="flex min-w-0 items-center gap-1 text-left"
            >
              {open ? (
                <ChevronDown className="h-3 w-3 shrink-0 text-slate-500" />
              ) : (
                <ChevronRight className="h-3 w-3 shrink-0 text-slate-500" />
              )}
              <span className="truncate text-[11.5px] font-semibold text-slate-200">
                {run.workflow}
              </span>
            </button>
            <span className="shrink-0 font-mono text-[9.5px] text-slate-500">#{run.number}</span>
            {run.watching && live && (
              <span className="flex shrink-0 items-center gap-0.5 rounded-full border border-sky-500/40 bg-sky-500/10 px-1.5 font-mono text-[9px] text-sky-200">
                <Eye className="h-2.5 w-2.5" />
                watching
              </span>
            )}
          </div>
          <p className="truncate font-mono text-[9.5px] text-slate-500">
            {run.branch} · {run.commit} · {run.message}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className="font-mono text-[9.5px] text-slate-500">
            {doneSteps}/{totalSteps} · {formatDuration(run.durationMs)}
          </span>
          {live ? (
            <>
              <button
                type="button"
                onClick={() => toggleRunWatch(run.id)}
                title={run.watching ? "Stop watching this run" : "Watch this run"}
                className="rounded border border-slate-700 p-1 text-slate-300 hover:bg-slate-800"
              >
                {run.watching ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
              </button>
              <button
                type="button"
                onClick={() => stopWorkflowRun(run.id)}
                title="Cancel this run"
                className="rounded border border-rose-500/40 bg-rose-500/10 p-1 text-rose-300 hover:bg-rose-500/20"
              >
                <Square className="h-3 w-3" />
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => rerunWorkflowRun(run.id)}
              title="Re-run all jobs"
              className="rounded border border-slate-700 p-1 text-slate-300 hover:bg-slate-800"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {live && (
        <div className="px-2 pb-1.5">
          <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                run.status === "queued" ? "bg-slate-500" : "bg-sky-400"
              }`}
              style={{ width: `${Math.max(3, run.progress)}%` }}
            />
          </div>
        </div>
      )}

      {open && (
        <div className="space-y-1.5 border-t border-slate-800/80 px-2 py-1.5">
          {run.jobs.map((job) => (
            <div key={job.id} className="rounded border border-slate-800/80 bg-slate-950/50 p-1.5">
              <div className="flex items-center gap-1.5">
                <StatusIcon status={job.status} />
                <span className="truncate text-[11px] font-medium text-slate-200">{job.name}</span>
                <span className="ml-auto shrink-0 font-mono text-[9px] text-slate-500">
                  {job.runner}
                </span>
              </div>
              <div className="mt-1 space-y-0.5 pl-4">
                {job.steps.map((step) => (
                  <div key={step.name}>
                    <div className="flex items-center gap-1.5">
                      <StatusIcon status={step.status} className="h-3 w-3" />
                      <span
                        className={`truncate text-[10.5px] ${
                          step.status === "success" ? "text-slate-300" : "text-slate-400"
                        }`}
                      >
                        {step.name}
                      </span>
                    </div>
                    {step.log.length > 0 && (
                      <pre className="mt-0.5 max-h-24 overflow-auto rounded bg-[#05080f] px-1.5 py-1 font-mono text-[9.5px] leading-relaxed text-slate-400">
                        {step.log.join("\n")}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

