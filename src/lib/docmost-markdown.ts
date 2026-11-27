/**
 * Small Markdown adjustments around Docmost's own converters.
 *
 * Since Docmost 0.97, `pages/create`, `pages/update` and `pages/info` accept and
 * return Markdown, converted on the server with the editor's full schema
 * (callouts, task lists, details, math, tables...). The connector therefore no
 * longer converts content itself; it only handles what the server's Markdown
 * cannot express:
 *
 * - page and user mentions, written as `[@Label](mention:page:<id>:<slugId>)`
 *   or `[@Label](mention:user:<id>)` and sent to Docmost as mention HTML;
 * - internal links (`/s/...` or `/p/...`), sent with `data-internal="true"`
 *   so that Docmost treats them as links between pages;
 * - line breaks inside table cells, which the server's Markdown export
 *   flattens into three spaces.
 */

const MENTION_LINK = /\[@([^\]\n]*)\]\(mention:(page|user):([0-9a-zA-Z-]+)(?::([0-9a-zA-Z_-]+))?\)/g;
const INTERNAL_LINK = /(?<!!)\[([^\]\n]+)\]\((\/(?:s|p)\/[^)\s]+)\)/g;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Applies `transform` to the Markdown outside fenced code blocks, so that
 * examples of the syntax inside code blocks are left untouched.
 */
function outsideFences(markdown: string, transform: (text: string) => string): string {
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

/** Same as `outsideFences`, also skipping inline code spans. */
function outsideCode(markdown: string, transform: (text: string) => string): string {
  return outsideFences(markdown, (text) =>
    text
      .split(/(`+[^`\n]*?`+)/g)
      .map((part, i) => (i % 2 === 1 ? part : transform(part)))
      .join(""),
  );
}

/** Prepares Markdown written by the agent before sending it to Docmost. */
export function prepareMarkdownForDocmost(markdown: string): string {
  return outsideCode(markdown, (text) =>
    text
      .replace(MENTION_LINK, (_m, label: string, type: string, id: string, slug?: string) => {
        const shown = type === "user" ? label.replace(/^@/, "") : label;
        const attrs = [
          `data-type="mention"`,
          `data-id="${Math.random().toString(36).slice(2, 14)}"`,
          `data-label="${escapeHtml(shown)}"`,
          `data-entity-type="${type}"`,
          `data-entity-id="${escapeHtml(id)}"`,
          ...(slug ? [`data-slug-id="${escapeHtml(slug)}"`] : []),
        ];
        return `<span ${attrs.join(" ")}>${escapeHtml(shown)}</span>`;
      })
      .replace(
        INTERNAL_LINK,
        (_m, label: string, href: string) =>
          `<a href="${escapeHtml(href)}" data-internal="true">${label}</a>`,
      ),
  );
}

interface MentionInfo {
  label: string;
  entityType: string;
  entityId: string;
  slugId?: string;
  /** Plain text just before the mention in the same block, used as an anchor. */
  before: string;
}

function collectMentions(node: any, out: MentionInfo[]): void {
  if (!node || typeof node !== "object") return;
  const children: any[] = Array.isArray(node.content) ? node.content : [];
  let textSoFar = "";
  for (const child of children) {
    if (child?.type === "mention" && child.attrs) {
      out.push({
        label: child.attrs.label || child.attrs.entityId || "",
        entityType: child.attrs.entityType || "page",
        entityId: child.attrs.entityId || child.attrs.id || "",
        slugId: child.attrs.slugId || undefined,
        before: textSoFar.slice(-12),
      });
      textSoFar += child.attrs.label || "";
    } else if (child?.type === "text") {
      textSoFar += child.text || "";
    } else {
      collectMentions(child, out);
      textSoFar = "";
    }
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Regex matching `text` as the server's Markdown writes it (characters may be backslash-escaped). */
function markdownPattern(text: string): string {
  return Array.from(text)
    .map((ch) => (/[A-Za-z0-9\s]/.test(ch) ? escapeRegex(ch) : `\\\\?${escapeRegex(ch)}`))
    .join("");
}

function plain(markdown: string): string {
  return markdown.replace(/\\(.)/g, "$1").replace(/[*_`]/g, "");
}

/** Rewrites mentions (lost by the server's Markdown export) as mention links. */
function restoreMentions(markdown: string, json: any): string {
  const mentions: MentionInfo[] = [];
  collectMentions(json, mentions);
  if (!mentions.length) return markdown;

  let result = "";
  let rest = markdown;
  for (const m of mentions) {
    const shown = m.entityType === "user" ? `@${m.label}` : m.label;
    if (!shown) continue;
    const re = new RegExp(markdownPattern(shown), "g");
    const candidates: RegExpExecArray[] = [];
    let found: RegExpExecArray | null;
    while ((found = re.exec(rest)) !== null) {
      candidates.push(found);
      if (found[0].length === 0) re.lastIndex++;
    }
    if (!candidates.length) continue;
    const anchor = plain(m.before);
    const chosen =
      (anchor &&
        candidates.find((c) => plain(result + rest.slice(0, c.index)).endsWith(anchor))) ||
      candidates[0];
    const target = m.entityType === "user" ? `mention:user:${m.entityId}` : `mention:page:${m.entityId}${m.slugId ? `:${m.slugId}` : ""}`;
    result += rest.slice(0, chosen.index) + `[@${m.label}](${target})`;
    rest = rest.slice(chosen.index + chosen[0].length);
  }
  return result + rest;
}

/** Restores `<br>` inside table cells (exported by the server as three spaces). */
function restoreTableBreaks(markdown: string): string {
  return outsideFences(markdown, (text) =>
    text
      .split("\n")
      .map((line) =>
        /^\s*\|/.test(line)
          ? line
              .split(/(`+[^`\n]*?`+)/g)
              .map((part, i) =>
                i % 2 === 1 ? part : part.replace(/([^\s|]) {3}(?=[^\s|])/g, "$1<br>"),
              )
              .join("")
          : line,
      )
      .join("\n"),
  );
}

/** Post-processes the Markdown returned by Docmost for a page. */
export function restoreMarkdownFromDocmost(markdown: string, json: any): string {
  return restoreTableBreaks(restoreMentions(markdown || "", json));
}
