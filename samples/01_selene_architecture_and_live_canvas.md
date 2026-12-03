# 🌙 Selene Technical Specification & Live Canvas

Welcome to **Selene** — the hypermodern technical document & code canvas where markdown prose seamlessly integrates with live code execution and vector graphics! ✨

> [!NOTE]
> 🏛️ **Named for Selene, Titaness of the Moon (Σελήνη)**:
> In Greek mythology, Selene drives her radiant silver chariot across the nocturnal cosmos, illuminating the earth with gentle, serene clarity. Selene is engineered with that same philosophy: illuminating complex codebases, AST nodes, and technical documentation with effortless live rendering, isolated sandboxes, and zero CSS leakage. Click **Titan Lore** in the top navigation bar to explore the heritage.

---

## ⚡ 1. Live React & Tailwind Sandbox

Below is an interactive live React component. Click **Tweak Props** in the header above the sandbox to adjust theme colors, corner radiuses, and padding visually with no-code controls!

```tsx
import React, { useState } from "react";

export default function LiveInteractiveCard() {
  const [likes, setLikes] = useState(42);

  return (
    <div className="p-6 max-w-sm mx-auto bg-slate-900 rounded-2xl border border-slate-700/60 shadow-xl space-y-4">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-sky-400 to-indigo-500 flex items-center justify-center font-bold text-white shadow-md">
          S
        </div>
        <div>
          <h3 className="text-base font-semibold text-white">Selene Live Preview</h3>
          <p className="text-xs text-sky-400">Isolated HMR Sandbox</p>
        </div>
      </div>
      <p className="text-sm text-slate-300">
        Edit this code directly or use the Tweak Props panel to adjust visual styling without writing code!
      </p>
      <div className="pt-2 flex items-center justify-between border-t border-slate-800">
        <button
          onClick={() => setLikes(l => l + 1)}
          className="px-3.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-white text-xs font-semibold transition-all shadow-md active:scale-95 cursor-pointer"
        >
          ❤️ Like ({likes})
        </button>
        <span className="text-xs font-mono text-slate-400">Tailwind CSS Active</span>
      </div>
    </div>
  );
}
```

---

## 📊 2. Live Mermaid.js System Diagram

Text-based diagrams compile into responsive SVG graphics dynamically:

```mermaid
sequenceDiagram
    autonumber
    actor User as 👤 Developer
    participant Canvas as 🌙 Selene Canvas
    participant Engine as ⚡ Polymorphic Engine
    participant Sandbox as 🛡️ Sandpack / Iframe

    User->>Canvas: Type Markdown or Code
    Canvas->>Engine: Route AST Node Update
    alt Web Component
        Engine->>Sandbox: In-Memory Hot Reload & Inject Tailwind
        Sandbox-->>Canvas: Seamless Live Render
    else Architecture Diagram
        Engine->>Canvas: Render Responsive SVG (Mermaid)
    else LaTeX Formula
        Engine->>Canvas: Typeset KaTeX Equation
    end
```

---

## 📐 3. Mathematical Typesetting

Equations typeset in sub-millisecond speeds:

```math
\mathcal{L}_{\text{total}} = \lambda_1 \mathcal{L}_{\text{fidelity}} + \lambda_2 \sum_{i=1}^N \| \hat{y}_i - y_i \|^2 + \mathbb{E}_{x \sim p_{\text{data}}}[\log D(x)]
```

---

## 📊 4. Declarative Vector Charting Engine

Render vector line, bar, area, scatter, donut, and heatmap graphics directly using declarative specifications:

```chart
{
  "type": "area",
  "title": "Selene Distributed Inferences & Latency",
  "xKey": "epoch",
  "yKey": ["throughput", "efficiency"],
  "colors": ["#38bdf8", "#818cf8"],
  "data": [
    { "epoch": "E1", "throughput": 120, "efficiency": 85 },
    { "epoch": "E2", "throughput": 240, "efficiency": 110 },
    { "epoch": "E3", "throughput": 390, "efficiency": 160 },
    { "epoch": "E4", "throughput": 560, "efficiency": 230 }
  ]
}
```

---

## 🦆 5. DuckDB Analytical OLAP Studio

Query thousands of rows locally with sub-10ms in-memory SIMD execution:

```duckdb
SELECT 
  region,
  COUNT(*) AS count,
  ROUND(AVG(latency_ms), 1) AS mean_latency
FROM telemetry_logs
GROUP BY region
ORDER BY mean_latency ASC;
```

---

## 🤖 6. Dual-Engine AI Chat & Operating Modes

Toggle the docked chat with the toolbar **Chat** button or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd>, then pick an engine and an operating mode:

| Mode | Engine | Document edits | Sandbox commands | Web search |
| --- | --- | --- | --- | --- |
| 🛡️ **Guarded** (default) | both | applied instantly | **approval card** | **approval card** |
| ⚡ **Turbo** | Antigravity `agy acp` | autonomous | auto-approved, audited | auto-approved |
| 🚀 **YOLO** | Delphic Oracle (BYOK) | autonomous | auto-run through the Forge sandbox | auto-run with citations |

Each mode persists per engine (`selene.chat.mode.oracle` / `selene.chat.mode.antigravity`), and every privileged action emits a `permission-request` event so the transcript keeps a full audit trail.

```mermaid
sequenceDiagram
    participant U as Operator
    participant P as Selene Chat
    participant O as Delphic Oracle
    participant S as Forge Sandbox
    U->>P: "Check the repo status"
    P->>O: stream prompt + mode
    O-->>P: tool-call run_command (guarded)
    P->>U: approval card
    U-->>P: Approve
    P->>S: POST /api/terminal/exec
    S-->>P: stdout + exit code
    P->>O: tool-result
    O-->>P: final answer
```

