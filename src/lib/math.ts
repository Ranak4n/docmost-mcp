/**
 * Math (KaTeX) handling.
 *
 * Docmost 0.97 damages LaTeX written through its Markdown API:
 * - the formula is parsed once more as Markdown (`marked.parse`), so backslash
 *   escapes are applied (`\,` becomes `,`) and `*...*` may become emphasis;
 * - the node text is read back with `innerHTML`, so `&`, `<` and `>` are stored
 *   as `&amp;`, `&lt;` and `&gt;` (whatever the input format, Markdown or HTML);
 * - its Markdown export doubles every backslash of a formula.
 *
 * The connector therefore:
 * - on write, escapes inline formulas for Markdown and sends block formulas as
 *   HTML, then compares what Docmost stored with the formulas actually written
 *   and, if needed, rewrites the math nodes through the JSON format;
 * - on read, takes each formula from the stored JSON instead of the export.
 */
import { decodeEntities, escapeHtml, outsideFences, outsideInlineCode, walk } from "./markdown-utils.js";

export interface MathItem {
  type: "mathInline" | "mathBlock";
  latex: string;
}

// Same rules as Docmost's Markdown extensions (packages/editor-ext, markdown/utils):
// a block starts with `$$` at the beginning of a block and ends at the next `$$`;
// an inline formula starts at the beginning of the text or after a space, and
// is `$...$` with no space just inside the dollars and no digit just after.
const BLOCK_MATH = /(^|\n)[ \t]{0,3}\$\$(?!\$)([\s\S]+?)\$\$[ \t]*(?=\n|$)/g;
const INLINE_MATH = /(?<=^| )\$(?!\s)([^\n]+?)(?<!\s)\$(?!\d)/gm;

/** Backslash-escapes every ASCII punctuation character, so that Markdown keeps it verbatim. */
function escapeMarkdownPunctuation(value: string): string {
  return value.replace(/[!-/:-@[-`{-~]/g, "\\$&");
}

function inlineMath(text: string, found: MathItem[], other: (text: string) => string): string {
  let out = "";
  let last = 0;
  INLINE_MATH.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = INLINE_MATH.exec(text)) !== null) {
    out += other(text.slice(last, m.index));
    found.push({ type: "mathInline", latex: m[1].trim() });
    out += `$${escapeMarkdownPunctuation(m[1].trim())}$`;
    last = m.index + m[0].length;
  }
  return out + other(text.slice(last));
}

/**
 * Rewrites the formulas of agent-written Markdown so that Docmost parses them
 * as intended, applies `other` to the rest of the text (outside code), and
 * lists the formulas in document order.
 */
export function prepareMath(markdown: string, other: (text: string) => string): { markdown: string; math: MathItem[] } {
  const math: MathItem[] = [];
  const result = outsideFences(markdown, (chunk) => {
    let out = "";
    let last = 0;
    BLOCK_MATH.lastIndex = 0;
    let m: RegExpExecArray | null;
    const rest = (text: string) => outsideInlineCode(text, (part) => inlineMath(part, math, other));
    while ((m = BLOCK_MATH.exec(chunk)) !== null) {
      out += rest(chunk.slice(last, m.index)) + m[1];
      const latex = m[2].trim().replace(/\n[ \t]*(?=\n)/g, "");
      math.push({ type: "mathBlock", latex });
      // A blank line would end the HTML block: empty lines are removed above.
      out += `\n<div data-type="mathBlock" data-katex="true">${escapeHtml(latex)}</div>\n`;
      last = m.index + m[0].length;
    }
    return out + rest(chunk.slice(last));
  });
  return { markdown: result, math };
}

function mathNodes(json: any): any[] {
  const nodes: any[] = [];
  walk(json, (node) => {
    if ((node.type === "mathInline" || node.type === "mathBlock") && node.attrs) nodes.push(node);
  });
  return nodes;
}

/**
 * Puts the formulas actually written back into the stored document.
 * Returns whether the document was changed, or a warning when the written
 * formulas cannot be matched with the stored ones.
 */
export function fixStoredMath(
  json: any,
  written: MathItem[],
  operation: "replace" | "append" | "prepend",
): { changed: boolean; warning?: string } {
  if (!written.length) return { changed: false };
  const nodes = mathNodes(json);
  let targets: any[];
  if (operation === "replace") {
    targets = nodes.length === written.length ? nodes : [];
  } else if (operation === "append") {
    targets = nodes.slice(-written.length);
  } else {
    targets = nodes.slice(0, written.length);
  }
  if (targets.length !== written.length || targets.some((n, i) => n.type !== written[i].type)) {
    return {
      changed: false,
      warning: `Math formulas could not be checked (${written.length} written, ${nodes.length} stored): Docmost may have altered backslashes, '&', '<' or '>' in them.`,
    };
  }
  let changed = false;
  targets.forEach((node, i) => {
    const stored = String(node.attrs.text ?? "");
    if (stored.replace(/\s+$/, "") !== written[i].latex) {
      node.attrs.text = written[i].latex;
      changed = true;
    }
  });
  return { changed };
}

function loose(value: string): string {
  let decoded = value;
  for (let i = 0; i < 3 && /&(amp|lt|gt|quot|#39|nbsp);/.test(decoded); i++) decoded = decodeEntities(decoded);
  return decoded.replace(/[\\\s]/g, "");
}

/** Replaces the formulas of Docmost's Markdown export with their stored text. */
export function restoreMath(markdown: string, json: any): string {
  const nodes = mathNodes(json);
  if (!nodes.length) return markdown;
  let result = "";
  let rest = markdown;
  for (const node of nodes) {
    const latex = decodeEntities(String(node.attrs.text ?? "")).trim();
    const re = node.type === "mathBlock" ? /\$\$\n([\s\S]*?)\n\$\$/g : /\$([^\n$]+?)\$/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(rest)) !== null) {
      if (loose(m[1]) === loose(latex)) break;
      // A false match (two prices in a sentence...) must not swallow the next opening `$`.
      re.lastIndex = m.index + 1;
    }
    if (!m) continue;
    const replacement = node.type === "mathBlock" ? `$$\n${latex}\n$$` : `$${latex}$`;
    result += rest.slice(0, m.index) + replacement;
    rest = rest.slice(m.index + m[0].length);
  }
  return result + rest;
}
