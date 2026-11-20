import { Marked } from "marked";

const CALLOUT_TYPES = ["info", "success", "warning", "danger"];

/**
 * Markdown to HTML, with the two Docmost constructs that plain Markdown lacks:
 *  - callouts:  :::info ... :::   (the form written by get_page)
 *  - task lists: - [ ] / - [x]    (checked state kept in data-checked)
 * The HTML uses the attributes the Tiptap extensions parse (see
 * tiptap-extensions.ts).
 */
const md = new Marked({
  extensions: [
    {
      name: "callout",
      level: "block",
      start(src: string) {
        return src.match(/^:::/m)?.index;
      },
      tokenizer(src: string) {
        const m = /^:::([a-zA-Z]+)[ \t]*\n([\s\S]*?)\n:::[ \t]*(?:\n|$)/.exec(
          src,
        );
        if (!m) return undefined;
        const type = m[1].toLowerCase();
        return {
          type: "callout",
          raw: m[0],
          calloutType: CALLOUT_TYPES.includes(type) ? type : "info",
          tokens: this.lexer.blockTokens(m[2]),
        } as any;
      },
      renderer(token: any) {
        return `<div data-type="callout" data-callout-type="${token.calloutType}">${this.parser.parse(token.tokens)}</div>\n`;
      },
    },
  ],
  renderer: {
    list(token: any) {
      // Markdown merges "- [ ] a" and "- b" into a single list: Docmost needs a
      // task list and a bullet list, so consecutive items are grouped by kind.
      const tag = token.ordered ? "ol" : "ul";
      const groups: { task: boolean; items: any[] }[] = [];
      for (const item of token.items) {
        const task = !token.ordered && !!item.task;
        const last = groups[groups.length - 1];
        if (last && last.task === task) last.items.push(item);
        else groups.push({ task, items: [item] });
      }
      return groups
        .map((g) => {
          const body = g.items.map((i: any) => this.listitem(i)).join("");
          return g.task
            ? `<ul data-type="taskList">${body}</ul>\n`
            : `<${tag}>${body}</${tag}>\n`;
        })
        .join("");
    },
    listitem(item: any) {
      const inner = this.parser.parse(item.tokens);
      if (item.task) {
        // The checkbox itself is not rendered: Tiptap rebuilds it from data-checked.
        return `<li data-type="taskItem" data-checked="${item.checked ? "true" : "false"}">${inner.replace(/<input[^>]*>\s*/, "")}</li>`;
      }
      return `<li>${inner}</li>\n`;
    },
  },
});

export async function markdownToHtml(markdown: string): Promise<string> {
  return md.parse(markdown);
}
