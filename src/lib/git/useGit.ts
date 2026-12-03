"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  GitGraphLayout,
  GitGraphState,
  layoutGitGraph,
  loadGitGraph,
  subscribeGitGraph,
} from "./graph";
import {
  ActionsState,
  actionsSummary,
  ensureActionsTicker,
  loadActionsState,
  subscribeActions,
} from "./actions";

/** Subscribes to the persisted commit graph and exposes its rendered layout. */
export function useGitGraph(): {
  graph: GitGraphState;
  layout: GitGraphLayout;
  refresh: () => void;
} {
  const [graph, setGraph] = useState<GitGraphState>(() => loadGitGraph());

  useEffect(() => subscribeGitGraph(() => setGraph(loadGitGraph())), []);

  const refresh = useCallback(() => setGraph(loadGitGraph()), []);
  const layout = useMemo(() => layoutGitGraph(graph.commits), [graph.commits]);

  return { graph, layout, refresh };
}

/** Subscribes to workflow runs and keeps the simulation ticker alive. */
export function useGitActions(options: { live?: boolean } = {}): {
  state: ActionsState;
  summary: { running: number; failed: number; success: number };
  refresh: () => void;
} {
  const live = options.live ?? true;
  const [state, setState] = useState<ActionsState>(() => loadActionsState());

  useEffect(() => subscribeActions(() => setState(loadActionsState())), []);

  useEffect(() => {
    if (!live) return;
    return ensureActionsTicker();
  }, [live]);

  const refresh = useCallback(() => setState(loadActionsState()), []);
  const summary = useMemo(() => actionsSummary(state), [state]);

  return { state, summary, refresh };
}
