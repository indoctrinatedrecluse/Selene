/**
 * Selene Actions Store
 *
 * A local, watchable GitHub-Actions-style runner used by the Git workspace.
 * Runs are simulated deterministically so the UI can demonstrate queue →
 * in-progress → conclusion transitions, live log streaming, stop and re-run
 * without requiring a real workflow backend.
 */

import { APP_VERSION } from "@/lib/version";

export const GIT_ACTIONS_STORAGE_KEY = "selene.git.actions.v1";
const GIT_ACTIONS_EVENT = "selene:git-actions-changed";

export type WorkflowStatus = "queued" | "in_progress" | "success" | "failure" | "cancelled";

export type WorkflowConclusion = "success" | "failure" | "cancelled";

export type WorkflowEvent = "push" | "pull_request" | "workflow_dispatch" | "schedule";

export interface WorkflowStep {
  name: string;
  status: WorkflowStatus;
  log: string[];
}

export interface WorkflowJob {
  id: string;
  name: string;
  runner: string;
  status: WorkflowStatus;
  steps: WorkflowStep[];
}

export interface WorkflowRun {
  id: string;
  number: number;
  workflow: string;
  workflowFile: string;
  branch: string;
  commit: string;
  message: string;
  event: WorkflowEvent;
  actor: string;
  status: WorkflowStatus;
  conclusion?: WorkflowConclusion;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  durationMs: number;
  progress: number;
  jobs: WorkflowJob[];
  watching: boolean;
}

export interface ActionsState {
  version: 1;
  runs: WorkflowRun[];
  nextNumber: number;
}

export interface WorkflowDefinition {
  name: string;
  file: string;
  jobs: Array<{ name: string; runner: string; steps: string[] }>;
}

const DEFINITIONS: WorkflowDefinition[] = [
  {
    name: "CI · typecheck & lint",
    file: ".github/workflows/ci.yml",
    jobs: [
      {
        name: "verify",
        runner: "ubuntu-latest",
        steps: ["Checkout", "Setup Node 20", "npm ci", "Typecheck", "Lint"],
      },
      {
        name: "samples-matrix",
        runner: "ubuntu-latest",
        steps: ["Checkout", "Validate samples", "Render smoke test"],
      },
    ],
  },
  {
    name: "Selene release",
    file: ".github/workflows/release.yml",
    jobs: [
      {
        name: "build",
        runner: "ubuntu-latest",
        steps: ["Checkout", "Version sync", "next build", "Upload artifacts"],
      },
      {
        name: "desktop",
        runner: "windows-latest",
        steps: ["Checkout", "Rust toolchain", "Tauri bundle", "Sign installers"],
      },
    ],
  },
  {
    name: "Deploy Cloud Run",
    file: ".github/workflows/deploy-cloudrun.yml",
    jobs: [
      {
        name: "deploy",
        runner: "ubuntu-latest",
        steps: ["Checkout", "Authenticate to GCP", "Build image", "gcloud run deploy", "Health probe"],
      },
    ],
  },
  {
    name: "Samples showcase",
    file: ".github/workflows/samples.yml",
    jobs: [
      {
        name: "render",
        runner: "ubuntu-latest",
        steps: ["Checkout", "Validate markdown", "Snapshot renders", "Publish gallery"],
      },
    ],
  },
];

export function listWorkflowDefinitions(): WorkflowDefinition[] {
  return DEFINITIONS;
}

export function workflowDefinition(name: string): WorkflowDefinition {
  return DEFINITIONS.find((definition) => definition.name === name) ?? DEFINITIONS[0];
}

const LOG_FLAVOUR: Record<string, string[]> = {
  Checkout: ["Syncing repository: abmitra/selene", "HEAD is now at 4f21c9e feat(git): graph"],
  "Setup Node 20": ["Found in cache: node-v20.11.0", "node --version → v20.11.0"],
  "npm ci": ["added 842 packages in 21s", "audited 843 packages · 0 vulnerabilities"],
  Typecheck: ["tsc --noEmit", "0 errors"],
  Lint: ["eslint . --max-warnings=0", "clean"],
  "Validate samples": ["20 sample documents parsed", "mermaid blocks balanced"],
  "Render smoke test": ["rendered 20/20 samples", "no overflow warnings"],
  "Version sync": [`version.js ${APP_VERSION}`, "10 files in sync"],
  "next build": ["compiled successfully in 41.2s", "route table emitted"],
  "Upload artifacts": [`uploaded selene-web-${APP_VERSION}.zip (18.4 MB)`],
  "Rust toolchain": ["stable-x86_64-pc-windows-msvc active"],
  "Tauri bundle": ["bundled 3 binaries", `Selene_${APP_VERSION}_x64-setup.exe`],
  "Sign installers": ["signtool verified"],
  "Authenticate to GCP": ["activated service account selene-ci"],
  "Build image": [`pushed gcr.io/selene/app:${APP_VERSION}`],
  "gcloud run deploy": ["deploying revision selene-00019", "traffic 100% → selene-00019"],
  "Health probe": ["GET /api/health → 200", `version ${APP_VERSION}`],
  "Validate markdown": ["frontmatter ok · 0 broken links"],
  "Snapshot renders": ["captured 20 previews"],
  "Publish gallery": ["published to /samples"],
};

function logFor(step: string): string[] {
  return LOG_FLAVOUR[step] ?? [`${step.toLowerCase()} completed`];
}


function buildJobs(definition: WorkflowDefinition, status: WorkflowStatus = "queued"): WorkflowJob[] {
  return definition.jobs.map((job, jobIndex) => ({
    id: `${job.name}-${jobIndex}`,
    name: job.name,
    runner: job.runner,
    status,
    steps: job.steps.map((step) => ({ name: step, status, log: [] })),
  }));
}

function hashSeed(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 33 + value.charCodeAt(index)) % 97_003;
  }
  return hash;
}

export function seedActions(now = Date.now()): ActionsState {
  const run = (
    number: number,
    name: string,
    branch: string,
    commit: string,
    message: string,
    status: WorkflowStatus,
    conclusion: WorkflowConclusion | undefined,
    minutesAgo: number,
    progress: number
  ): WorkflowRun => {
    const definition = workflowDefinition(name);
    const jobs = buildJobs(definition, status === "success" ? "success" : status);
    if (status === "success") {
      for (const job of jobs) {
        for (const step of job.steps) step.log = logFor(step.name);
      }
    }
    const createdAt = now - minutesAgo * 60_000;
    return {
      id: `run-${number}`,
      number,
      workflow: definition.name,
      workflowFile: definition.file,
      branch,
      commit,
      message,
      event: branch.startsWith("feat/") ? "pull_request" : "push",
      actor: "abmitra",
      status,
      conclusion,
      createdAt,
      startedAt: createdAt + 4000,
      completedAt: conclusion ? createdAt + 96_000 : undefined,
      durationMs: conclusion ? 96_000 : 0,
      progress,
      jobs,
      watching: false,
    };
  };

  return {
    version: 1,
    nextNumber: 1312,
    runs: [
      run(1311, "CI · typecheck & lint", "main", "4f21c9e", "feat(git): graph + actions panels", "in_progress", undefined, 2, 46),
      run(1310, "Deploy Cloud Run", "main", "4f21c9e", "chore(release): v0.6.1 hotfix", "success", "success", 96, 100),
      run(1309, "Samples showcase", "feat/live-canvas", "9b2ad41", "docs(samples): refresh WebGL walkthrough", "success", "success", 320, 100),
      run(1308, "Selene release", "release/0.6", "c81f0aa", "chore(release): 0.6.0", "success", "success", 1440, 100),
      run(1307, "CI · typecheck & lint", "fix/typst-export", "2ea77b3", "fix(export): keep page breaks", "failure", "failure", 1800, 100),
      run(1306, "Deploy Cloud Run", "main", "77cd1e4", "feat(vault): rotate keys", "cancelled", "cancelled", 2600, 62),
    ],
  };
}

function isActionsState(value: unknown): value is ActionsState {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<ActionsState>;
  return candidate.version === 1 && Array.isArray(candidate.runs);
}

export function loadActionsState(): ActionsState {
  if (typeof window === "undefined") return seedActions();
  try {
    const raw = window.localStorage.getItem(GIT_ACTIONS_STORAGE_KEY);
    if (!raw) return seedActions();
    const parsed: unknown = JSON.parse(raw);
    if (isActionsState(parsed)) {
      return {
        ...parsed,
        nextNumber: typeof parsed.nextNumber === "number" ? parsed.nextNumber : 1400,
      };
    }
  } catch {
    // Corrupt payload — reseed.
  }
  return seedActions();
}

export function saveActionsState(state: ActionsState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GIT_ACTIONS_STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new CustomEvent(GIT_ACTIONS_EVENT));
  } catch (err) {
    console.error("Failed to persist workflow runs", err);
  }
}

export function subscribeActions(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(GIT_ACTIONS_EVENT, listener);
  return () => window.removeEventListener(GIT_ACTIONS_EVENT, listener);
}

function mutateActions(mutator: (state: ActionsState) => void): ActionsState {
  const current = loadActionsState();
  const draft: ActionsState = {
    ...current,
    runs: current.runs.map((run) => ({
      ...run,
      jobs: run.jobs.map((job) => ({
        ...job,
        steps: job.steps.map((step) => ({ ...step, log: [...step.log] })),
      })),
    })),
  };
  mutator(draft);
  saveActionsState(draft);
  return draft;
}

/**
 * Advances every live run. Step completion is derived from overall progress so
 * the job tree, step list and progress bar always agree.
 */
export function tickActions(): ActionsState {
  return mutateActions((state) => {
    for (const run of state.runs) {
      if (run.status === "queued") {
        run.status = "in_progress";
        run.startedAt = Date.now();
        run.jobs[0].status = "in_progress";
        run.progress = 4;
        continue;
      }
      if (run.status !== "in_progress") continue;

      run.progress = Math.min(100, run.progress + 6 + (hashSeed(run.id + run.progress) % 9));

      const totalSteps = run.jobs.reduce((sum, job) => sum + job.steps.length, 0) || 1;
      let stepCursor = 0;
      for (const job of run.jobs) {
        for (const step of job.steps) {
          const completedAt = ((stepCursor + 1) / totalSteps) * 100;
          const startedAt = (stepCursor / totalSteps) * 100;
          if (run.progress >= completedAt) {
            if (step.status !== "success") {
              step.status = "success";
              step.log = step.log.length > 0 ? step.log : logFor(step.name);
            }
          } else if (run.progress >= startedAt) {
            step.status = "in_progress";
          } else {
            step.status = "queued";
          }
          stepCursor += 1;
        }
        const done = job.steps.every((step) => step.status === "success");
        const started = job.steps.some((step) => step.status !== "queued");
        job.status = done ? "success" : started ? "in_progress" : "queued";
      }

      if (run.progress >= 100) {
        run.progress = 100;
        run.status = "success";
        run.conclusion = "success";
        run.completedAt = Date.now();
        run.durationMs = run.startedAt ? run.completedAt - run.startedAt : 0;
        run.watching = false;
      } else {
        run.durationMs = run.startedAt ? Date.now() - run.startedAt : 0;
      }
    }
  });
}

export function startWorkflowRun(
  workflowName: string,
  branch: string,
  commit: string,
  message: string
): WorkflowRun {
  const definition = workflowDefinition(workflowName);
  const next = mutateActions((state) => {
    const number = state.nextNumber;
    state.nextNumber = number + 1;
    state.runs = [
      {
        id: `run-${number}`,
        number,
        workflow: definition.name,
        workflowFile: definition.file,
        branch,
        commit,
        message,
        event: "workflow_dispatch",
        actor: "you",
        status: "queued",
        createdAt: Date.now(),
        durationMs: 0,
        progress: 0,
        jobs: buildJobs(definition),
        watching: true,
      },
      ...state.runs,
    ];
  });
  return next.runs[0];
}

export function stopWorkflowRun(id: string): void {
  mutateActions((state) => {
    const run = state.runs.find((entry) => entry.id === id);
    if (!run || (run.status !== "queued" && run.status !== "in_progress")) return;
    run.status = "cancelled";
    run.conclusion = "cancelled";
    run.completedAt = Date.now();
    run.durationMs = run.startedAt ? run.completedAt - run.startedAt : 0;
    run.watching = false;
    for (const job of run.jobs) {
      if (job.status === "queued" || job.status === "in_progress") {
        job.status = "cancelled";
        for (const step of job.steps) {
          if (step.status === "success") continue;
          step.status = "cancelled";
          step.log = [...step.log, "The operation was canceled by the operator."];
        }
      }
    }
  });
}

export function rerunWorkflowRun(id: string): WorkflowRun | null {
  const current = loadActionsState();
  const source = current.runs.find((entry) => entry.id === id);
  if (!source) return null;
  return startWorkflowRun(source.workflow, source.branch, source.commit, source.message);
}

export function toggleRunWatch(id: string): void {
  mutateActions((state) => {
    const run = state.runs.find((entry) => entry.id === id);
    if (run) run.watching = !run.watching;
  });
}

export function clearFinishedRuns(): void {
  mutateActions((state) => {
    state.runs = state.runs.filter(
      (run) => run.status === "queued" || run.status === "in_progress" || run.watching
    );
  });
}

let ticker: ReturnType<typeof setInterval> | null = null;

/** Starts the 1.5s simulation tick; safe to call from multiple components. */
export function ensureActionsTicker(): () => void {
  if (typeof window === "undefined") return () => {};
  if (!ticker) {
    ticker = setInterval(() => {
      try {
        tickActions();
      } catch (err) {
        console.error("Workflow tick failed", err);
      }
    }, 1500);
  }
  return () => {
    if (ticker) {
      clearInterval(ticker);
      ticker = null;
    }
  };
}

export function actionsSummary(state: ActionsState): {
  running: number;
  failed: number;
  success: number;
} {
  return state.runs.reduce(
    (acc, run) => {
      if (run.status === "in_progress" || run.status === "queued") acc.running += 1;
      else if (run.conclusion === "failure") acc.failed += 1;
      else if (run.conclusion === "success") acc.success += 1;
      return acc;
    },
    { running: 0, failed: 0, success: 0 }
  );
}

