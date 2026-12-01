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
 *   flattens into three spaces;
 * - math formulas, images, attachment blocks and tabs (see math.ts, files.ts
 *   and tabs.ts).
 */
import {
  escapeHtml,
  markdownPattern,
  outsideFences,
  plain,
} from "./markdown-utils.js";
import { fixStoredMath, MathItem, prepareMath, restoreMath } from "./math.js";
import { prepareImages, restoreFiles } from "./files.js";
import { restoreTabs } from "./tabs.js";

export { fixStoredMath };
export type { MathItem };

const MENTION_LINK = /\[@([^\]\n]*)\]\(mention:(page|user):([0-9a-zA-Z-]+)(?::([0-9a-zA-Z_-]+))?\)/g;
const INTERNAL_LINK = /(?<!!)\[([^\]\n]+)\]\((\/(?:s|p)\/[^)\s]+)\)/g;

/** Mentions and internal links of a piece of Markdown (outside code), as Docmost HTML. */
function prepareLinks(text: string): string {
  return text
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
    );
}

/**
 * Prepares Markdown written by the agent before sending it to Docmost, and
 * lists the math formulas it contains (to check them once stored).
 */
export function prepareContent(markdown: string): { markdown: string; math: MathItem[] } {
  return prepareMath(prepareImages(markdown), prepareLinks);
}

/** Prepares Markdown written by the agent before sending it to Docmost. */
export function prepareMarkdownForDocmost(markdown: string): string {
  return prepareContent(markdown).markdown;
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

/**
 * Post-processes the Markdown returned by Docmost for a page. Problems that
 * would make a written-back page differ are added to `warnings`.
 */
export function restoreMarkdownFromDocmost(markdown: string, json: any, warnings: string[] = []): string {
  let md = restoreMentions(markdown || "", json);
  md = restoreMath(md, json);
  md = restoreFiles(md, json);
  md = restoreTabs(md, json, warnings);
  return restoreTableBreaks(md);
}
