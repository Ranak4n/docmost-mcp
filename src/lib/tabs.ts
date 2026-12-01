/**
 * Tabs.
 *
 * Docmost's Markdown export writes each tab as a `#### Label` heading followed
 * by its content, with nothing marking where the group ends: written back, the
 * tabs become headings. The connector wraps the exported content in the HTML
 * Docmost parses (Markdown is kept inside the panels):
 *
 *   <div data-type="tabs">
 *   <div data-type="tab"><div data-type="tabLabel">Label</div><div data-type="tabPanel">
 *
 *   Markdown content of the tab
 *
 *   </div></div>
 *   </div>
 *
 * The end of the last tab is found from the block that follows the group in
 * the stored JSON. When it cannot be found reliably, the headings are left as
 * exported and a warning is returned.
 */
import { escapeHtml, escapeRegex, markdownPattern, plain } from "./markdown-utils.js";

function textOf(node: any): string {
  if (!node || typeof node !== "object") return "";
  if (node.type === "text") return node.text || "";
  if (node.type === "mention") return node.attrs?.label || "";
  return (node.content || []).map(textOf).join("");
}

function textNodes(node: any, out: string[] = []): string[] {
  if (!node || typeof node !== "object") return out;
  if (node.type === "text" && node.text) out.push(node.text);
  else if (node.type === "mention" && node.attrs?.label) out.push(node.attrs.label);
  (node.content || []).forEach((child: any) => textNodes(child, out));
  return out;
}

/** Regex source finding where a block starts in Docmost's Markdown export. */
function blockSignature(node: any): string | null {
  switch (node?.type) {
    case "codeBlock":
      return escapeRegex((textOf(node).split("\n")[0] || "").trim()) || "(?:```|~~~)";
    case "image":
      return node.attrs?.src ? escapeRegex(node.attrs.src) : null;
    case "attachment":
      return node.attrs?.url ? escapeRegex(node.attrs.url) : null;
    case "mathBlock":
      return "\\$\\$|data-type=\"mathBlock\"";
    case "horizontalRule":
      return "^(?:-{3,}|\\*(?: ?\\*){2,}|_{3,})[ \\t]*$";
    default: {
      const first = textNodes(node)[0];
      const line = first ? first.split("\n")[0].trim().slice(0, 40) : "";
      return line ? markdownPattern(line) : null;
    }
  }
}

function loose(value: string): string {
  return plain(value).replace(/\s+/g, " ").trim();
}

function panelHtml(label: string, body: string): string {
  const open = `<div data-type="tab"><div data-type="tabLabel">${escapeHtml(label)}</div><div data-type="tabPanel">`;
  return body ? `${open}\n\n${body}\n\n</div></div>` : `${open}<p></p></div></div>`;
}

/** Wraps the tabs of Docmost's Markdown export in the HTML Docmost parses. */
export function restoreTabs(markdown: string, json: any, warnings: string[] = []): string {
  const blocks: any[] = Array.isArray(json?.content) ? json.content : [];
  if (!blocks.some((b) => b?.type === "tabs")) return markdown;

  let md = markdown;
  let cursor = 0;
  blocks.forEach((block, index) => {
    if (block?.type !== "tabs") return;
    const tabs: any[] = (block.content || []).filter((t: any) => t?.type === "tab");
    const labels = tabs.map((t) => textOf((t.content || []).find((c: any) => c?.type === "tabLabel")).trim());
    const fail = (why: string) =>
      warnings.push(`Tabs "${labels.join(" / ")}" are shown as '####' headings (${why}); writing the page back would turn them into headings.`);

    // Headings of the tabs, in order.
    const starts: number[] = [];
    const bodyStarts: number[] = [];
    let from = cursor;
    for (const label of labels) {
      const re = new RegExp(`^#### ${markdownPattern(label)}[ \\t]*$`, "gm");
      re.lastIndex = from;
      const m = re.exec(md);
      if (!m) return fail("tab heading not found");
      starts.push(m.index);
      bodyStarts.push(m.index + m[0].length);
      from = m.index + m[0].length;
    }
    if (!starts.length) return;

    // End of the last tab: start of the next block, or of the footnotes, or end of page.
    const lastBody = bodyStarts[bodyStarts.length - 1];
    const next = blocks.slice(index + 1).find((b) => b?.type !== "footnotes");
    let end = md.length;
    if (next) {
      const signature = blockSignature(next);
      if (!signature) return fail(`block after the tabs (${next.type}) not recognised`);
      const re = new RegExp(signature, "gm");
      re.lastIndex = lastBody;
      const m = re.exec(md);
      if (!m) return fail("block after the tabs not found");
      const blank = md.lastIndexOf("\n\n", m.index);
      end = Math.max(lastBody, blank === -1 ? m.index : blank + 1);
    } else {
      const footnotes = /^\[\^[^\]\n]+\]: /m.exec(md.slice(lastBody));
      if (footnotes) end = lastBody + footnotes.index;
    }

    // The last tab must still contain its own last words.
    const lastTexts = textNodes(tabs[tabs.length - 1]);
    const lastWords = loose(lastTexts[lastTexts.length - 1] || "").slice(-30);
    if (lastTexts.length > 1 && lastWords && !loose(md.slice(lastBody, end)).includes(lastWords)) {
      return fail("end of the last tab is ambiguous");
    }

    const bodies = starts.map((_s, i) => md.slice(bodyStarts[i], i + 1 < starts.length ? starts[i + 1] : end).trim());
    const html = `<div data-type="tabs">\n${labels.map((label, i) => panelHtml(label, bodies[i])).join("\n")}\n</div>`;
    const before = md.slice(0, starts[0]).replace(/\n*$/, "");
    const after = md.slice(end).replace(/^\n*/, "");
    md = `${before}${before ? "\n\n" : ""}${html}${after ? "\n\n" : "\n"}${after}`;
    cursor = before.length + (before ? 2 : 0) + html.length;
  });
  return md;
}
