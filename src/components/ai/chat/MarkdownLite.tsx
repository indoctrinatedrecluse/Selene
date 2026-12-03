"use client";

import React from "react";

/**
 * Minimal, injection-proof Markdown renderer for chat transcripts.
 *
 * Model output is untrusted, so this never uses `dangerouslySetInnerHTML` and
 * never renders raw HTML. Supported blocks: ATX headings, fenced code,
 * bullet/ordered lists with nesting, blockquotes, horizontal rules, simple pipe
 * tables and paragraphs. Inline: bold, italic, strikethrough, code, http(s) links.
 */

const INLINE_PATTERN =
  /(`[^`]+`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(~~[^~]+~~)|(\*[^*\n]+\*)|(_[^_\n]+_)|(\[[^\]]+\]\((?:https?:\/\/)[^)\s]+\))/g;

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  INLINE_PATTERN.lastIndex = 0;

  while ((match = INLINE_PATTERN.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index));
    const token = match[0];
    const key = `${keyPrefix}-i${match.index}`;

    if (token.startsWith("`")) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[0.85em] text-sky-300"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("**") || token.startsWith("__")) {
      nodes.push(
        <strong key={key} className="font-semibold text-slate-100">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("~~")) {
      nodes.push(
        <span key={key} className="text-slate-500 line-through">
          {token.slice(2, -2)}
        </span>
      );
    } else if (token.startsWith("[")) {
      const close = token.indexOf("](");
      nodes.push(
        <a
          key={key}
          href={token.slice(close + 2, -1)}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="text-sky-400 underline decoration-sky-500/40 hover:decoration-sky-400"
        >
          {token.slice(1, close)}
        </a>
      );
    } else {
      nodes.push(
        <em key={key} className="italic text-slate-200">
          {token.slice(1, -1)}
        </em>
      );
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line) && line.includes("-");
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());
}

const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s+/;
export function MarkdownLite({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: React.ReactNode[] = [];
  let index = 0;
  let blockKey = 0;

  while (index < lines.length) {
    const line = lines[index];

    // Fenced code block
    if (line.trim().startsWith("```")) {
      const language = line.trim().slice(3).trim();
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith("```")) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1;
      blocks.push(
        <div
          key={`b${blockKey++}`}
          className="my-2 overflow-hidden rounded-lg border border-slate-800 bg-[#05080f]"
        >
          {language && (
            <div className="border-b border-slate-800 px-2.5 py-1 font-mono text-[10px] uppercase tracking-wide text-slate-500">
              {language}
            </div>
          )}
          <pre className="overflow-x-auto p-2.5 font-mono text-[11.5px] leading-relaxed text-slate-300">
            <code>{code.join("\n")}</code>
          </pre>
        </div>
      );
      continue;
    }

    // Heading
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const size =
        level === 1 ? "text-base" : level === 2 ? "text-sm" : level === 3 ? "text-[13px]" : "text-xs";
      blocks.push(
        <p key={`b${blockKey++}`} className={`mb-1 mt-2 font-semibold text-slate-100 ${size}`}>
          {renderInline(heading[2], `h${blockKey}`)}
        </p>
      );
      index += 1;
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      blocks.push(<hr key={`b${blockKey++}`} className="my-3 border-slate-800" />);
      index += 1;
      continue;
    }

    // Pipe table
    if (line.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      const header = splitRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        rows.push(splitRow(lines[index]));
        index += 1;
      }
      blocks.push(
        <div key={`b${blockKey++}`} className="my-2 overflow-x-auto rounded-lg border border-slate-800">
          <table className="w-full border-collapse text-left text-[11.5px]">
            <thead className="bg-slate-800/60 text-slate-300">
              <tr>
                {header.map((cell, cellIndex) => (
                  <th key={cellIndex} className="border-b border-slate-700 px-2 py-1 font-semibold">
                    {renderInline(cell, `th${cellIndex}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="odd:bg-slate-900/40">
                  {row.map((cell, cellIndex) => (
                    <td
                      key={cellIndex}
                      className="border-b border-slate-800/60 px-2 py-1 text-slate-300"
                    >
                      {renderInline(cell, `td${rowIndex}-${cellIndex}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }


    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoted: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        quoted.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      blocks.push(
        <blockquote
          key={`b${blockKey++}`}
          className="my-2 border-l-2 border-sky-500/50 pl-2.5 text-slate-400"
        >
          {quoted.map((entry, entryIndex) => (
            <p key={entryIndex} className="text-[12.5px] leading-relaxed">
              {renderInline(entry, `q${entryIndex}`)}
            </p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Lists (nested indentation preserved up to two levels)
    if (LIST_ITEM.test(line)) {
      const ordered = /^\s*\d+[.)]/.test(line);
      const items: { text: string; depth: number }[] = [];
      while (index < lines.length && LIST_ITEM.test(lines[index])) {
        const raw = lines[index];
        const indent = raw.length - raw.trimStart().length;
        items.push({
          text: raw.replace(LIST_ITEM, ""),
          depth: Math.min(Math.floor(indent / 2), 2),
        });
        index += 1;
      }
      const body = items.map((item, itemIndex) => (
        <li key={itemIndex} className="text-slate-300" style={{ marginLeft: item.depth * 12 }}>
          {renderInline(item.text, `l${blockKey}-${itemIndex}`)}
        </li>
      ));
      const listClass = "my-1.5 space-y-0.5 text-[12.5px] leading-relaxed";
      blocks.push(
        ordered ? (
          <ol key={`b${blockKey++}`} className={`${listClass} list-decimal pl-4`}>
            {body}
          </ol>
        ) : (
          <ul key={`b${blockKey++}`} className={`${listClass} list-disc pl-4`}>
            {body}
          </ul>
        )
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      index += 1;
      continue;
    }

    // Paragraph — consume consecutive plain lines
    const paragraph: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim() &&
      !lines[index].trim().startsWith("```") &&
      !/^(#{1,6})\s+/.test(lines[index]) &&
      !LIST_ITEM.test(lines[index]) &&
      !/^\s*>\s?/.test(lines[index])
    ) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push(
      <p key={`b${blockKey++}`} className="my-1.5 text-[12.5px] leading-relaxed text-slate-300">
        {renderInline(paragraph.join(" "), `p${blockKey}`)}
      </p>
    );
  }

  return <div className="min-w-0 break-words">{blocks}</div>;
}

