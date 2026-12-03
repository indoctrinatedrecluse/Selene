"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Editor } from "@tiptap/react";
import {
  Bold,
  Italic,
  Strikethrough,
  Code,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  CheckSquare,
  SquareCode,
  Sparkles,
  GitGraph,
  Sigma,
  AlertCircle,
  Minus,
  Undo,
  Redo,
  Copy,
  Check,
  FileDown,
  Presentation,
  ChevronLeft,
  ChevronRight,
  MessageSquare,
} from "lucide-react";
import { FloatingTooltip } from "@/components/ui/FloatingTooltip";

interface EditorToolbarProps {
  editor: Editor | null;
  isCopied?: boolean;
  onInsertLiveSandbox: () => void;
  onInsertMermaid: () => void;
  onInsertMath: () => void;
  onExportMarkdown: () => void;
  onCopyMarkdown: () => void;
  onOpenPublishModal?: () => void;
  onLaunchSlides?: () => void;
  /** Toggles the docked Selene Chat panel (Oracle + Antigravity engines). */
  onToggleChat?: () => void;
  isChatOpen?: boolean;
}

type HoverAccent = "sky" | "emerald" | "amber" | "indigo";

const ACCENT_HOVER: Record<HoverAccent, string> = {
  sky: "hover:text-sky-400",
  emerald: "hover:text-emerald-400",
  amber: "hover:text-amber-400",
  indigo: "hover:text-indigo-400",
};

interface ToolButtonProps {
  label: string;
  shortcut?: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  accent?: HoverAccent;
  children: React.ReactNode;
}

/**
 * Single icon command button. Always `shrink-0` so the parent strip scrolls
 * instead of compressing the glyphs into an unreadable row.
 */
function ToolButton({
  label,
  shortcut,
  onClick,
  active = false,
  disabled = false,
  accent = "sky",
  children,
}: ToolButtonProps) {
  return (
    <FloatingTooltip label={label} shortcut={shortcut} className="shrink-0">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        aria-pressed={active}
        className={`flex shrink-0 items-center justify-center rounded p-1.5 transition-colors ${
          active
            ? "bg-sky-500/20 text-sky-400"
            : `text-slate-400 hover:bg-slate-800 hover:text-slate-200 ${ACCENT_HOVER[accent]}`
        } disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent`}
      >
        {children}
      </button>
    </FloatingTooltip>
  );
}

function ToolGroup({ children }: { children: React.ReactNode }) {
  return (
    <div className="mr-1 flex shrink-0 items-center gap-0.5 border-r border-slate-800 pr-1.5">
      {children}
    </div>
  );
}

export function EditorToolbar({
  editor,
  isCopied = false,
  onInsertLiveSandbox,
  onInsertMermaid,
  onInsertMath,
  onExportMarkdown,
  onCopyMarkdown,
  onOpenPublishModal,
  onLaunchSlides,
  onToggleChat,
  isChatOpen = false,
}: EditorToolbarProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const syncScrollHints = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(maxScroll > 2 && el.scrollLeft < maxScroll - 2);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    syncScrollHints();
    el.addEventListener("scroll", syncScrollHints, { passive: true });
    const observer = new ResizeObserver(syncScrollHints);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", syncScrollHints);
      observer.disconnect();
    };
  }, [syncScrollHints]);

  // A vertical wheel over the command strip scrolls it horizontally so hidden
  // commands are never silently unreachable.
  const handleWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    el.scrollLeft += event.deltaY;
  }, []);

  const nudge = useCallback((direction: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({
      left: direction * Math.max(el.clientWidth * 0.6, 160),
      behavior: "smooth",
    });
  }, []);

  if (!editor) return null;

  return (
    <div className="sticky top-0 z-30 border-b border-slate-800 bg-slate-900/95 backdrop-blur-md">
      <div className="flex min-w-0 items-center gap-1.5 px-2 py-1.5">
        {/* Scroll affordance — left */}
        <button
          type="button"
          onClick={() => nudge(-1)}
          aria-label="Scroll formatting commands left"
          tabIndex={canScrollLeft ? 0 : -1}
          className={`hidden shrink-0 items-center justify-center rounded p-1 text-slate-400 transition-opacity hover:bg-slate-800 hover:text-slate-200 sm:flex ${
            canScrollLeft ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>

        <div className="relative min-w-0 flex-1">
          <div
            ref={scrollRef}
            onWheel={handleWheel}
            role="toolbar"
            aria-label="Canvas formatting commands"
            className="scrollbar-none flex min-w-0 items-center overflow-x-auto overflow-y-hidden overscroll-x-contain whitespace-nowrap"
          >
            {/* Undo / Redo */}
            <ToolGroup>
              <ToolButton
                label="Undo"
                shortcut="Ctrl+Z"
                onClick={() => editor.chain().focus().undo().run()}
                disabled={!editor.can().undo()}
              >
                <Undo className="h-4 w-4" />
              </ToolButton>
              <ToolButton
                label="Redo"
                shortcut="Ctrl+Y"
                onClick={() => editor.chain().focus().redo().run()}
                disabled={!editor.can().redo()}
              >
                <Redo className="h-4 w-4" />
              </ToolButton>
            </ToolGroup>

            {/* Headings */}
            <ToolGroup>
              <ToolButton
                label="Heading 1"
                active={editor.isActive("heading", { level: 1 })}
                onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
              >
                <Heading1 className="h-4 w-4" />
              </ToolButton>
              <ToolButton
                label="Heading 2"
                active={editor.isActive("heading", { level: 2 })}
                onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
              >
                <Heading2 className="h-4 w-4" />
              </ToolButton>
              <ToolButton
                label="Heading 3"
                active={editor.isActive("heading", { level: 3 })}
                onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
              >
                <Heading3 className="h-4 w-4" />
              </ToolButton>
            </ToolGroup>


            {/* Inline Marks */}
            <ToolGroup>
              <ToolButton
                label="Bold"
                shortcut="Ctrl+B"
                active={editor.isActive("bold")}
                onClick={() => editor.chain().focus().toggleBold().run()}
              >
                <Bold className="h-4 w-4" />
              </ToolButton>
              <ToolButton
                label="Italic"
                shortcut="Ctrl+I"
                active={editor.isActive("italic")}
                onClick={() => editor.chain().focus().toggleItalic().run()}
              >
                <Italic className="h-4 w-4" />
              </ToolButton>
              <ToolButton
                label="Strikethrough"
                active={editor.isActive("strike")}
                onClick={() => editor.chain().focus().toggleStrike().run()}
              >
                <Strikethrough className="h-4 w-4" />
              </ToolButton>
              <ToolButton
                label="Inline code"
                active={editor.isActive("code")}
                onClick={() => editor.chain().focus().toggleCode().run()}
              >
                <Code className="h-4 w-4" />
              </ToolButton>
            </ToolGroup>

            {/* Lists */}
            <ToolGroup>
              <ToolButton
                label="Bullet list"
                active={editor.isActive("bulletList")}
                onClick={() => editor.chain().focus().toggleBulletList().run()}
              >
                <List className="h-4 w-4" />
              </ToolButton>
              <ToolButton
                label="Numbered list"
                active={editor.isActive("orderedList")}
                onClick={() => editor.chain().focus().toggleOrderedList().run()}
              >
                <ListOrdered className="h-4 w-4" />
              </ToolButton>
              <ToolButton
                label="Task list"
                active={editor.isActive("taskList")}
                onClick={() => editor.chain().focus().toggleTaskList().run()}
              >
                <CheckSquare className="h-4 w-4" />
              </ToolButton>
            </ToolGroup>

            {/* Technical blocks */}
            <ToolGroup>
              <ToolButton
                label="Insert live React / Tailwind sandbox"
                onClick={onInsertLiveSandbox}
              >
                <span className="flex items-center gap-1.5 rounded bg-gradient-to-r from-sky-500/20 to-indigo-500/20 px-1.5 py-0.5 text-[11px] font-medium text-sky-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Sandbox</span>
                </span>
              </ToolButton>
              <ToolButton
                label="Code block"
                active={editor.isActive("codeBlock")}
                onClick={() => editor.chain().focus().toggleCodeBlock().run()}
              >
                <SquareCode className="h-4 w-4" />
              </ToolButton>
              <ToolButton label="Insert Mermaid diagram" accent="emerald" onClick={onInsertMermaid}>
                <GitGraph className="h-4 w-4" />
              </ToolButton>
              <ToolButton label="Insert math equation" accent="amber" onClick={onInsertMath}>
                <Sigma className="h-4 w-4" />
              </ToolButton>
              <ToolButton
                label="Insert callout note"
                accent="indigo"
                onClick={() => editor.chain().focus().setCallout({ type: "note" }).run()}
              >
                <AlertCircle className="h-4 w-4" />
              </ToolButton>
              <ToolButton
                label="Horizontal divider"
                onClick={() => editor.chain().focus().setHorizontalRule().run()}
              >
                <Minus className="h-4 w-4" />
              </ToolButton>
            </ToolGroup>
          </div>

          {/* Fade hints: signal that more commands exist beyond the edge */}
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-slate-900 to-transparent transition-opacity ${
              canScrollLeft ? "opacity-100" : "opacity-0"
            }`}
          />
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-slate-900 to-transparent transition-opacity ${
              canScrollRight ? "opacity-100" : "opacity-0"
            }`}
          />
        </div>


        {/* Scroll affordance — right */}
        <button
          type="button"
          onClick={() => nudge(1)}
          aria-label="Scroll formatting commands right"
          tabIndex={canScrollRight ? 0 : -1}
          className={`hidden shrink-0 items-center justify-center rounded p-1 text-slate-400 transition-opacity hover:bg-slate-800 hover:text-slate-200 sm:flex ${
            canScrollRight ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>

        {/* Pinned document actions — never scroll out of reach */}
        <div className="flex shrink-0 items-center gap-1.5 border-l border-slate-800 pl-2">
          {onToggleChat && (
            <FloatingTooltip
              label={isChatOpen ? "Hide Selene Chat" : "Open Selene Chat"}
              shortcut="Ctrl+Shift+K"
            >
              <button
                type="button"
                onClick={onToggleChat}
                aria-pressed={isChatOpen}
                className={`flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-medium transition-colors ${
                  isChatOpen
                    ? "border-sky-500/40 bg-sky-500/15 text-sky-200"
                    : "border-slate-700/60 bg-slate-800/80 text-slate-300 hover:bg-slate-800 hover:text-sky-300"
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">Chat</span>
              </button>
            </FloatingTooltip>
          )}

          {onLaunchSlides && (
            <FloatingTooltip label="Launch interactive slide deck">
              <button
                type="button"
                onClick={onLaunchSlides}
                className="flex items-center gap-1 rounded border border-slate-700/60 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-sky-300"
              >
                <Presentation className="h-3.5 w-3.5 text-sky-400" />
                <span className="hidden lg:inline">Deck Mode</span>
              </button>
            </FloatingTooltip>
          )}

          <FloatingTooltip label="Copy document as Markdown">
            <button
              type="button"
              onClick={onCopyMarkdown}
              className="flex items-center gap-1 rounded bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-700"
            >
              {isCopied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span className="hidden lg:inline">{isCopied ? "Copied!" : "Copy MD"}</span>
            </button>
          </FloatingTooltip>

          <FloatingTooltip label="Publish & export (PDF, HTML, deck)">
            <button
              type="button"
              onClick={onOpenPublishModal || onExportMarkdown}
              className="flex items-center gap-1 rounded bg-sky-600 px-2.5 py-1 text-xs font-medium text-white shadow-sm transition-colors hover:bg-sky-500"
            >
              <FileDown className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Publish / Export</span>
            </button>
          </FloatingTooltip>
        </div>
      </div>
    </div>
  );
}

