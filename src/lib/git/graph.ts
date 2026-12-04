/**
 * Selene Git Graph Store
 *
 * A local, deterministic repository model that backs the visual Git workspace
 * (commit tree, branches, tags). It is storage-only by design: Selene projects
 * the literate workspace into a repository shape, so commits are recorded
 * locally and mirrored into Chronos snapshots by the source-control drawer.
 */

import { APP_VERSION } from "@/lib/version";

export const GIT_GRAPH_STORAGE_KEY = "selene.git.graph.v2";
const GIT_GRAPH_EVENT = "selene:git-graph-changed";

export interface GitCommit {
  id: string;
  parents: string[];
  branch: string;
  author: string;
  email: string;
  message: string;
  timestamp: number;
  filesChanged: number;
  insertions: number;
  deletions: number;
  tags: string[];
}

export interface GitBranch {
  name: string;
  head: string;
  base: string;
  upstream: string;
  ahead: number;
  behind: number;
  updatedAt: number;
  protected?: boolean;
}

export interface GitTag {
  name: string;
  commit: string;
  annotation: string;
  createdAt: number;
}

export interface GitGraphState {
  version: 2;
  head: string;
  commits: GitCommit[];
  branches: GitBranch[];
  tags: GitTag[];
  sessionCommits: number;
}

const BRANCH_PALETTE = [
  "#38bdf8",
  "#a78bfa",
  "#f472b6",
  "#34d399",
  "#fbbf24",
  "#fb7185",
  "#22d3ee",
  "#c084fc",
];

export function branchColor(name: string): string {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) % 100_003;
  }
  return BRANCH_PALETTE[hash % BRANCH_PALETTE.length];
}

function hashToken(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0").slice(0, 7);
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const SEED_AUTHORS = [
  { name: "A. Mitra", email: "abmitra@selene.local" },
  { name: "Selene Bot", email: "bot@selene.local" },
  { name: "N. Okafor", email: "n.okafor@selene.local" },
];

const SEED_MESSAGES = [
  "feat(chat): dock dual-engine assistant beside the canvas",
  "feat(chat): persist transcripts per workspace folder",
  "fix(editor): clamp chat dock resize to safe bounds",
  "refactor(chat): unify NDJSON stream for both engines",
  "feat(antigravity): bridge agy acp stdio transport",
  "fix(antigravity): degrade gracefully when the CLI is absent",
  "test(chat): cover protocol parser edge cases",
  "chore(ci): cache node modules in the release workflow",
  "feat(vault): rotate provider keys without a reload",
  "fix(render): defer mermaid layout until fonts settle",
  "perf(pyodide): lazy-load the numpy wheel",
  "docs(samples): refresh the WebGL flagship walkthrough",
  "feat(git): visual branch graph in source control",
  "feat(git): actions run watcher with stop and rerun",
  "fix(export): keep typst page breaks on wide tables",
  "feat(timeline): chronos milestone diff preview",
];


/** Builds a deterministic 30-commit history with branches, merges and tags. */
export function seedGitGraph(now = Date.now()): GitGraphState {
  const random = seededRandom(0x5e1e0610);
  const commits: GitCommit[] = [];
  const branches: GitBranch[] = [];
  const tags: GitTag[] = [];

  let cursor = now - 32 * 24 * 60 * 60 * 1000;
  let mainHead = "";
  let messageIndex = 0;

  const pushCommit = (branch: string, parents: string[], mergeHint?: string): GitCommit => {
    const author = SEED_AUTHORS[Math.floor(random() * SEED_AUTHORS.length)];
    const message = mergeHint || SEED_MESSAGES[messageIndex % SEED_MESSAGES.length];
    messageIndex += 1;
    cursor += Math.floor(random() * 9 * 60 * 60 * 1000) + 45 * 60 * 1000;
    const commit: GitCommit = {
      id: hashToken(`${branch}:${messageIndex}:${cursor}`),
      parents,
      branch,
      author: author.name,
      email: author.email,
      message,
      timestamp: cursor,
      filesChanged: 1 + Math.floor(random() * 7),
      insertions: Math.floor(random() * 320) + 4,
      deletions: Math.floor(random() * 90),
      tags: [],
    };
    commits.push(commit);
    return commit;
  };

  // Trunk: 14 linear commits.
  for (let index = 0; index < 14; index += 1) {
    const commit = pushCommit("main", mainHead ? [mainHead] : []);
    mainHead = commit.id;
  }
  const trunkAtBranchPoint = mainHead;

  // Feature branch off the trunk, four commits, then merged back.
  let featureHead = trunkAtBranchPoint;
  for (let index = 0; index < 4; index += 1) {
    const commit = pushCommit("feat/live-canvas", featureHead ? [featureHead] : []);
    featureHead = commit.id;
  }
  const featureMerge = pushCommit("main", [mainHead, featureHead], "merge: feat/live-canvas into main");
  mainHead = featureMerge.id;

  // Second feature branch merged back after three commits.
  let dockHead = mainHead;
  for (let index = 0; index < 3; index += 1) {
    const commit = pushCommit("feat/antigravity-dock", dockHead ? [dockHead] : []);
    dockHead = commit.id;
  }
  const dockMerge = pushCommit("main", [mainHead, dockHead], "merge: feat/antigravity-dock into main");
  mainHead = dockMerge.id;

  // Hotfix branch merged later.
  let fixHead = trunkAtBranchPoint;
  for (let index = 0; index < 2; index += 1) {
    const commit = pushCommit("fix/typst-export", fixHead ? [fixHead] : []);
    fixHead = commit.id;
  }
  const fixMerge = pushCommit("main", [mainHead, fixHead], "merge: fix/typst-export into main");
  mainHead = fixMerge.id;

  // Trunk continues for the release cut.
  for (let index = 0; index < 5; index += 1) {
    const commit = pushCommit("main", [mainHead]);
    mainHead = commit.id;
  }

  // Release branch shares the latest trunk commit.
  const releaseCommit = pushCommit("release/0.6", [mainHead]);
  const releaseHead = releaseCommit.id;

  tags.push(
    {
      name: "v0.6.0",
      commit: trunkAtBranchPoint,
      annotation: "Dual-engine chat dock",
      createdAt: cursor,
    },
    {
      name: "v0.6.1",
      commit: mainHead,
      annotation: "Hotfix: graceful agy degradation",
      createdAt: now - 2 * 86400000,
    },
  );
  for (const tag of tags) {
    const target = commits.find((commit) => commit.id === tag.commit);
    if (target) target.tags.push(tag.name);
  }

  branches.push(
    {
      name: "main",
      head: mainHead,
      base: commits[0].id,
      upstream: "origin/main",
      ahead: 0,
      behind: 0,
      updatedAt: commits[commits.length - 1].timestamp,
      protected: true,
    },
    {
      name: "feat/live-canvas",
      head: featureHead,
      base: trunkAtBranchPoint,
      upstream: "origin/feat/live-canvas",
      ahead: 0,
      behind: 2,
      updatedAt: featureMerge.timestamp,
    },
    {
      name: "feat/antigravity-dock",
      head: dockHead,
      base: trunkAtBranchPoint,
      upstream: "origin/feat/antigravity-dock",
      ahead: 0,
      behind: 1,
      updatedAt: dockMerge.timestamp,
    },
    {
      name: "fix/typst-export",
      head: fixHead,
      base: trunkAtBranchPoint,
      upstream: "origin/fix/typst-export",
      ahead: 0,
      behind: 3,
      updatedAt: fixMerge.timestamp,
    },
    {
      name: "release/0.6",
      head: releaseHead,
      base: mainHead,
      upstream: "origin/release/0.6",
      ahead: 1,
      behind: 0,
      updatedAt: releaseCommit.timestamp,
    },
  );

  return {
    version: 2,
    head: "main",
    commits: commits.sort((a, b) => b.timestamp - a.timestamp),
    branches,
    tags,
    sessionCommits: 0,
  };
}


export interface GitGraphRow {
  commit: GitCommit;
  lane: number;
}

export interface GitGraphEdge {
  fromRow: number;
  fromLane: number;
  toRow: number;
  toLane: number;
  color: string;
}

export interface GitGraphLayout {
  rows: GitGraphRow[];
  edges: GitGraphEdge[];
  laneCount: number;
}

/**
 * Assigns each commit a lane and derives the parent edges, producing the data
 * the SVG graph renders. Newest commit first, matching `git log`.
 */
export function layoutGitGraph(commits: GitCommit[]): GitGraphLayout {
  const rows: GitGraphRow[] = [];
  const pending: Array<{ fromRow: number; fromLane: number; parentId: string; color: string }> = [];
  const lanes: Array<string | null> = [];

  commits.forEach((commit, rowIndex) => {
    let lane = lanes.indexOf(commit.id);
    if (lane === -1) {
      lane = lanes.indexOf(null);
      if (lane === -1) {
        lane = lanes.length;
        lanes.push(null);
      }
    }
    rows.push({ commit, lane });
    lanes[lane] = null;

    commit.parents.forEach((parentId, parentIndex) => {
      let parentLane = lanes.indexOf(parentId);
      if (parentLane === -1 && parentIndex === 0) {
        parentLane = lane;
        lanes[lane] = parentId;
      } else if (parentLane === -1) {
        parentLane = lanes.indexOf(null);
        if (parentLane === -1) {
          parentLane = lanes.length;
          lanes.push(null);
        }
        lanes[parentLane] = parentId;
      }
      pending.push({
        fromRow: rowIndex,
        fromLane: lane,
        parentId,
        color: branchColor(commit.branch),
      });
    });
  });

  const rowByCommit = new Map(rows.map((row, index) => [row.commit.id, index]));
  const edges: GitGraphEdge[] = [];
  for (const edge of pending) {
    const toRow = rowByCommit.get(edge.parentId);
    if (toRow === undefined) continue;
    edges.push({
      fromRow: edge.fromRow,
      fromLane: edge.fromLane,
      toRow,
      toLane: rows[toRow].lane,
      color: edge.color,
    });
  }

  return { rows, edges, laneCount: Math.max(1, lanes.length) };
}

export function formatGitTime(timestamp: number, now = Date.now()): string {
  const diff = Math.max(0, now - timestamp);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

function isGraphState(value: unknown): value is GitGraphState {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<GitGraphState>;
  return (
    candidate.version === 2 &&
    typeof candidate.head === "string" &&
    Array.isArray(candidate.commits) &&
    Array.isArray(candidate.branches) &&
    candidate.commits.length > 0 &&
    candidate.branches.length > 0
  );
}

export function loadGitGraph(): GitGraphState {
  if (typeof window === "undefined") return seedGitGraph();
  try {
    const raw = window.localStorage.getItem(GIT_GRAPH_STORAGE_KEY);
    if (!raw) return seedGitGraph();
    const parsed: unknown = JSON.parse(raw);
    if (isGraphState(parsed)) {
      return {
        ...parsed,
        tags: Array.isArray(parsed.tags) ? parsed.tags : [],
        sessionCommits: typeof parsed.sessionCommits === "number" ? parsed.sessionCommits : 0,
      };
    }
  } catch {
    // Corrupt payload — fall through to a freshly seeded graph.
  }
  return seedGitGraph();
}

export function saveGitGraph(state: GitGraphState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GIT_GRAPH_STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new CustomEvent(GIT_GRAPH_EVENT));
  } catch (err) {
    console.error("Failed to persist the git graph", err);
  }
}

export function subscribeGitGraph(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(GIT_GRAPH_EVENT, listener);
  return () => window.removeEventListener(GIT_GRAPH_EVENT, listener);
}

export function mutateGitGraph(
  mutator: (state: GitGraphState) => GitGraphState | void
): GitGraphState {
  const current = loadGitGraph();
  const draft: GitGraphState = {
    ...current,
    commits: current.commits.map((commit) => ({ ...commit, tags: [...commit.tags] })),
    branches: current.branches.map((branch) => ({ ...branch })),
    tags: current.tags.map((tag) => ({ ...tag })),
  };
  const next = mutator(draft);
  return saveAndReturn(next ?? draft);
}

export interface CommitStats {
  message: string;
  filesChanged: number;
  insertions?: number;
  deletions?: number;
  branch?: string;
  author?: string;
  email?: string;
}

/** Appends a commit to the current head branch and moves the branch pointer. */
export function recordCommit(stats: CommitStats): GitCommit {
  const next = mutateGitGraph((state) => {
    const branchName = stats.branch || state.head;
    const branch = state.branches.find((entry) => entry.name === branchName);
    const timestamp = Date.now();
    const commit: GitCommit = {
      id: hashToken(`${branchName}:${timestamp}:${stats.message}`),
      parents: branch?.head ? [branch.head] : [],
      branch: branchName,
      author: stats.author || "You",
      email: stats.email || "you@selene.local",
      message: stats.message.trim() || "chore: update workspace documents",
      timestamp,
      filesChanged: Math.max(1, stats.filesChanged),
      insertions: stats.insertions ?? 0,
      deletions: stats.deletions ?? 0,
      tags: [],
    };
    state.commits = [commit, ...state.commits];
    state.sessionCommits += 1;
    state.head = branchName;
    if (branch) {
      branch.head = commit.id;
      branch.ahead += 1;
      branch.updatedAt = timestamp;
    }
  });
  return next.commits[0];
}

export function createGitBranch(name: string, from?: string): { ok: boolean; error?: string } {
  const branchName = name.trim();
  if (!/^[a-zA-Z0-9._/-]{2,64}$/.test(branchName)) {
    return { ok: false, error: "Use 2–64 characters: letters, digits, dot, slash, dash or underscore." };
  }
  const current = loadGitGraph();
  if (current.branches.some((branch) => branch.name === branchName)) {
    return { ok: false, error: `Branch "${branchName}" already exists.` };
  }
  const baseBranch = current.branches.find((branch) => branch.name === (from || current.head));
  mutateGitGraph((state) => {
    state.branches = [
      ...state.branches,
      {
        name: branchName,
        head: baseBranch?.head ?? state.commits[0]?.id ?? "",
        base: baseBranch?.head ?? "",
        upstream: `origin/${branchName}`,
        ahead: 0,
        behind: 0,
        updatedAt: Date.now(),
      },
    ];
    state.head = branchName;
  });
  return { ok: true };
}

export function checkoutGitBranch(name: string): { ok: boolean; error?: string } {
  const current = loadGitGraph();
  if (!current.branches.some((branch) => branch.name === name)) {
    return { ok: false, error: `Unknown branch "${name}".` };
  }
  mutateGitGraph((state) => {
    state.head = name;
  });
  return { ok: true };
}

export function mergeGitBranch(name: string): { ok: boolean; error?: string; commit?: GitCommit } {
  const current = loadGitGraph();
  const target = current.branches.find((branch) => branch.name === name);
  if (!target) return { ok: false, error: `Unknown branch "${name}".` };
  if (name === current.head) return { ok: false, error: "Cannot merge a branch into itself." };

  const next = mutateGitGraph((state) => {
    const headBranch = state.branches.find((branch) => branch.name === state.head);
    if (!headBranch) return;
    const timestamp = Date.now();
    const commit: GitCommit = {
      id: hashToken(`merge:${state.head}:${name}:${timestamp}`),
      parents: [headBranch.head, target.head].filter(Boolean),
      branch: state.head,
      author: "You",
      email: "you@selene.local",
      message: `merge: ${name} into ${state.head}`,
      timestamp,
      filesChanged: 0,
      insertions: 0,
      deletions: 0,
      tags: [],
    };
    state.commits = [commit, ...state.commits];
    headBranch.head = commit.id;
    headBranch.ahead += 1;
    headBranch.updatedAt = timestamp;
    const merged = state.branches.find((branch) => branch.name === name);
    if (merged) {
      merged.ahead = 0;
      merged.behind = 0;
    }
  });
  return { ok: true, commit: next.commits[0] };
}

export function deleteGitBranch(name: string): { ok: boolean; error?: string } {
  const current = loadGitGraph();
  const target = current.branches.find((branch) => branch.name === name);
  if (!target) return { ok: false, error: `Unknown branch "${name}".` };
  if (name === current.head) return { ok: false, error: "Check out another branch before deleting this one." };
  if (target.protected) return { ok: false, error: "Protected branches cannot be deleted." };
  mutateGitGraph((state) => {
    state.branches = state.branches.filter((branch) => branch.name !== name);
  });
  return { ok: true };
}

export function createGitTag(
  name: string,
  commitId: string,
  annotation = ""
): { ok: boolean; error?: string } {
  const tagName = name.trim();
  if (!/^v?[0-9A-Za-z._-]{1,40}$/.test(tagName)) {
    return { ok: false, error: `Tags look like v${APP_VERSION} or release-candidate.` };
  }
  const current = loadGitGraph();
  if (current.tags.some((tag) => tag.name === tagName)) {
    return { ok: false, error: `Tag "${tagName}" already exists.` };
  }
  mutateGitGraph((state) => {
    const createdAt = Date.now();
    state.tags = [{ name: tagName, commit: commitId, annotation, createdAt }, ...state.tags];
    const target = state.commits.find((commit) => commit.id === commitId);
    if (target) target.tags = [...target.tags, tagName];
  });
  return { ok: true };
}

export function pushGitBranch(name: string): { ok: boolean } {
  mutateGitGraph((state) => {
    const branch = state.branches.find((entry) => entry.name === name);
    if (branch) {
      branch.ahead = 0;
      branch.behind = 0;
      branch.upstream = `origin/${branch.name}`;
      branch.updatedAt = Date.now();
    }
  });
  return { ok: true };
}

export function resetGitGraph(): GitGraphState {
  const fresh = seedGitGraph();
  saveGitGraph(fresh);
  return fresh;
}


function saveAndReturn(state: GitGraphState): GitGraphState {
  saveGitGraph(state);
  return state;
}
