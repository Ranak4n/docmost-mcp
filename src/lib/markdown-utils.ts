/**
 * Helpers shared by the Markdown adjustments made around Docmost's converters.
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Decodes the few entities Docmost leaves in text taken from `innerHTML`. */
export function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Regex source matching `text` as Markdown writes it (punctuation may be backslash-escaped). */
export function markdownPattern(text: string): string {
  return Array.from(text)
    .map((ch) => (/[A-Za-z0-9\s]/.test(ch) ? escapeRegex(ch) : `\\\\?${escapeRegex(ch)}`))
    .join("");
}

/** Markdown reduced to its visible characters, for loose comparisons. */
export function plain(markdown: string): string {
  return markdown.replace(/\\(.)/g, "$1").replace(/[*_`]/g, "");
}

/**
 * Applies `transform` to the Markdown outside fenced code blocks, so that
 * examples of the syntax inside code blocks are left untouched.
 */
export function outsideFences(markdown: string, transform: (text: string) => string): string {
  const out: string[] = [];
  let fence: { char: string; size: number } | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (buffer.length) {
      out.push(transform(buffer.join("\n")));
      buffer = [];
    }
  };

  for (const line of markdown.split("\n")) {
    if (fence === null) {
      const open = line.match(/^\s{0,3}(`{3,}|~{3,})/);
      if (open) {
        flush();
        fence = { char: open[1][0], size: open[1].length };
        out.push(line);
      } else {
        buffer.push(line);
      }
    } else {
      out.push(line);
      const close = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fence.char && close[1].length >= fence.size) {
        fence = null;
      }
    }
  }
  flush();
  return out.join("\n");
}

/** Applies `transform` outside inline code spans of a piece of Markdown. */
export function outsideInlineCode(text: string, transform: (text: string) => string): string {
  return text
    .split(/(`+[^`\n]*?`+)/g)
    .map((part, i) => (i % 2 === 1 ? part : transform(part)))
    .join("");
}

/** Same as `outsideFences`, also skipping inline code spans. */
export function outsideCode(markdown: string, transform: (text: string) => string): string {
  return outsideFences(markdown, (text) => outsideInlineCode(text, transform));
}

/** Depth-first walk over a ProseMirror JSON node. */
export function walk(node: any, visit: (node: any, parent: any) => void, parent: any = null): void {
  if (!node || typeof node !== "object") return;
  visit(node, parent);
  if (Array.isArray(node.content)) {
    for (const child of node.content) walk(child, visit, node);
  }
}
