import { Node, mergeAttributes } from "@tiptap/core";

/**
 * Docmost "callout" block (info, success, warning, danger).
 * Node name and attribute name ("type") match the Docmost schema, which is also
 * what convertProseMirrorToMarkdown reads back. Without this node in the local
 * schema, callouts are dropped when a page is updated (update_page).
 */
export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      type: {
        default: "info",
        parseHTML: (el: HTMLElement) =>
          el.getAttribute("data-callout-type") || "info",
        renderHTML: (attrs: Record<string, any>) => ({
          "data-callout-type": attrs.type,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-type": "callout" }),
      0,
    ];
  },
});
