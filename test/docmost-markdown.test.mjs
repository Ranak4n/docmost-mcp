// Tests of the Markdown adjustments made around Docmost's own converters.
// Run with `npm test` (builds first).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  prepareMarkdownForDocmost as prepare,
  restoreMarkdownFromDocmost as restore,
} from "../build/lib/docmost-markdown.js";

test("mention and internal links are sent as Docmost HTML", () => {
  const out = prepare("See [@Page A](mention:page:id-1:slugA) and [link](/s/space/p/a-slugA).");
  assert.match(out, /<span data-type="mention" data-id="[a-z0-9]+" data-label="Page A" data-entity-type="page" data-entity-id="id-1" data-slug-id="slugA">Page A<\/span>/);
  assert.match(out, /<a href="\/s\/space\/p\/a-slugA" data-internal="true">link<\/a>/);
});

test("code, images and external links are left untouched", () => {
  const src = "`[@X](mention:page:no)`\n```\n[@Y](mention:page:no2)\n[a](/s/x/p/y)\n```\n![img](/p/x.png) [ext](https://example.org)";
  assert.equal(prepare(src), src);
});

test("mentions are rebuilt at the right place, user names unescaped", () => {
  const json = { type: "doc", content: [
    { type: "heading", content: [{ type: "text", text: "Page A" }] },
    { type: "paragraph", content: [{ type: "text", text: "See " }, { type: "mention", attrs: { label: "Page A", entityType: "page", entityId: "id-1", slugId: "slugA" } }, { type: "text", text: " end" }] },
    { type: "paragraph", content: [{ type: "mention", attrs: { label: "John_Doe", entityType: "user", entityId: "u1" } }] },
  ] };
  const out = restore("## Page A\n\nSee Page A end\n\n@John\\_Doe", json);
  assert.equal(out, "## Page A\n\nSee [@Page A](mention:page:id-1:slugA) end\n\n[@John_Doe](mention:user:u1)");
});

test("line breaks are restored in table cells only, not in code", () => {
  const md = "| a | b |\n| --- | --- |\n| x   y | `c   d` |\n\n```\nq   r\n```\ntext   here";
  assert.equal(restore(md, { type: "doc", content: [] }), "| a | b |\n| --- | --- |\n| x<br>y | `c   d` |\n\n```\nq   r\n```\ntext   here");
});

test("read output can be written back with the same mentions", () => {
  const json = { type: "doc", content: [{ type: "paragraph", content: [{ type: "mention", attrs: { label: "Page A", entityType: "page", entityId: "id-1", slugId: "slugA" } }] }] };
  assert.match(prepare(restore("Page A", json)), /data-entity-id="id-1" data-slug-id="slugA">Page A<\/span>/);
});
