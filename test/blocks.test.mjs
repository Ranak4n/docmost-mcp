// Tests of math, images, attachments and tabs handling.
// Run with `npm test` (builds first).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  prepareContent,
  restoreMarkdownFromDocmost as restore,
  fixStoredMath,
} from "../build/lib/docmost-markdown.js";
import { fileSnippet } from "../build/lib/files.js";

const doc = (...content) => ({ type: "doc", content });
const p = (...content) => ({ type: "paragraph", content });
const t = (text, marks) => ({ type: "text", text, ...(marks && { marks }) });

// --- Math ---

test("inline math is escaped for Markdown, block math sent as HTML, prices untouched", () => {
  const { markdown, math } = prepareContent("Cost 6 $ and 7 $.\n\nSee $\\alpha_1 \\, x$ here.\n\n$$\na &= b \\\\\n\n< c\n$$\n");
  assert.match(markdown, /Cost 6 \$ and 7 \$\./);
  assert.match(markdown, /See \$\\\\alpha\\_1 \\\\\\, x\$ here\./);
  assert.match(markdown, /<div data-type="mathBlock" data-katex="true">a &amp;= b \\\\\n&lt; c<\/div>/);
  assert.deepEqual(math, [
    { type: "mathInline", latex: "\\alpha_1 \\, x" },
    { type: "mathBlock", latex: "a &= b \\\\\n< c" },
  ]);
});

test("math in code is left alone", () => {
  const src = "`$x$`\n```\n$$\ny\n$$\n```";
  const { markdown, math } = prepareContent(src);
  assert.equal(markdown, src);
  assert.equal(math.length, 0);
});

test("stored formulas are read from the JSON, not from the export", () => {
  const json = doc(
    p(t("Price 6 $ then "), { type: "mathInline", attrs: { text: "a \\, b &amp; c\n" } }),
    { type: "mathBlock", attrs: { text: "\\int_0^1 x\\,dx" } },
  );
  const md = "Price 6 $ then $a \\\\, b &amp; c$\n\n$$\n\\\\int\\_0^1 x\\\\,dx\n$$";
  assert.equal(restore(md, json), "Price 6 $ then $a \\, b & c$\n\n$$\n\\int_0^1 x\\,dx\n$$");
});

test("stored math is corrected only where it differs", () => {
  const json = doc(p({ type: "mathInline", attrs: { text: "a &amp; b\n" } }), { type: "mathBlock", attrs: { text: "x" } });
  const r = fixStoredMath(json, [{ type: "mathInline", latex: "a & b" }, { type: "mathBlock", latex: "x" }], "replace");
  assert.equal(r.changed, true);
  assert.equal(json.content[0].content[0].attrs.text, "a & b");
  const appended = fixStoredMath(json, [{ type: "mathBlock", latex: "x" }], "append");
  assert.equal(appended.changed, false);
  const mismatch = fixStoredMath(json, [{ type: "mathBlock", latex: "x" }], "replace");
  assert.ok(mismatch.warning);
});

// --- Images and attachments ---

test("an image alone on its line is sent as HTML with its attachment id", () => {
  const id = "01a21daf-a7f0-7252-bf01-b058d9c40488";
  const { markdown } = prepareContent(`Text ![inline](/x.png) here\n\n![Logo](/api/files/${id}/logo.png)`);
  assert.match(markdown, /Text !\[inline\]\(\/x\.png\) here/);
  assert.match(markdown, new RegExp(`<img src="/api/files/${id}/logo.png" alt="Logo" data-attachment-id="${id}">`));
});

test("images and attachment blocks are read back as HTML, links stay links", () => {
  const url = "/api/files/f1/doc.pdf";
  const json = doc(
    { type: "image", attrs: { src: "/plain.png", alt: "Plain", align: "center" } },
    { type: "image", attrs: { src: "/api/files/i1/a.png", alt: "A", width: 80, align: "left", attachmentId: "i1" } },
    p(t("see "), t("doc.pdf", [{ type: "link", attrs: { href: url } }])),
    { type: "attachment", attrs: { url, name: "doc.pdf", mime: "application/pdf", size: "388", attachmentId: "f1" } },
  );
  const md = `![Plain](/plain.png)\n\n![A](/api/files/i1/a.png)\n\nsee [doc.pdf](${url})\n\n[doc.pdf](${url})`;
  assert.equal(
    restore(md, json),
    `![Plain](/plain.png)\n\n<img src="/api/files/i1/a.png" alt="A" width="80" data-align="left" data-attachment-id="i1">\n\n` +
      `see [doc.pdf](${url})\n\n<div data-type="attachment" data-attachment-url="${url}" data-attachment-name="doc.pdf" ` +
      `data-attachment-mime="application/pdf" data-attachment-size="388" data-attachment-id="f1"></div>`,
  );
});

test("upload snippets: image for pictures, attachment block otherwise", () => {
  assert.match(fileSnippet({ id: "i", fileName: "a.png", fileExt: ".png", mimeType: "image/png", fileSize: 3, path: "/api/files/i/a.png" }), /^<img src="\/api\/files\/i\/a.png" alt="a.png" data-attachment-id="i" data-size="3">$/);
  assert.match(fileSnippet({ id: "f", fileName: "b.pdf", fileExt: ".pdf", mimeType: "application/pdf", fileSize: 4, path: "/api/files/f/b.pdf" }), /^<div data-type="attachment" data-attachment-url="\/api\/files\/f\/b.pdf"/);
});

// --- Tabs ---

const tab = (label, ...panel) => ({ type: "tab", content: [{ type: "tabLabel", content: [t(label)] }, { type: "tabPanel", content: panel }] });

test("tabs are wrapped in Docmost's HTML, Markdown kept inside", () => {
  const json = doc(
    p(t("Before.")),
    { type: "tabs", content: [tab("Tab A", p(t("Content A."))), tab("Tab B", { type: "callout", content: [p(t("Note B."))] })] },
    p(t("After the tabs.")),
  );
  const md = "Before.\n\n#### Tab A\n\nContent A.\n\n#### Tab B\n\n:::info\nNote B.\n:::\n\nAfter the tabs.";
  const warnings = [];
  const out = restore(md, json, warnings);
  assert.deepEqual(warnings, []);
  assert.equal(
    out,
    "Before.\n\n<div data-type=\"tabs\">\n" +
      "<div data-type=\"tab\"><div data-type=\"tabLabel\">Tab A</div><div data-type=\"tabPanel\">\n\nContent A.\n\n</div></div>\n" +
      "<div data-type=\"tab\"><div data-type=\"tabLabel\">Tab B</div><div data-type=\"tabPanel\">\n\n:::info\nNote B.\n:::\n\n</div></div>\n" +
      "</div>\n\nAfter the tabs.",
  );
});

test("tabs at the end of the page stop before the footnotes", () => {
  const json = doc({ type: "tabs", content: [tab("A", p(t("x")))] }, { type: "footnotes", content: [] });
  const out = restore("#### A\n\nx\n\n[^1]: note", json);
  assert.match(out, /<div data-type="tabPanel">\n\nx\n\n<\/div><\/div>\n<\/div>\n\n\[\^1\]: note$/);
});

test("ambiguous tabs are left as headings with a warning", () => {
  const json = doc({ type: "tabs", content: [tab("A", p(t("Same")), p(t("End of A")))] }, p(t("Same")));
  const md = "#### A\n\nSame\n\nEnd of A\n\nSame";
  const warnings = [];
  assert.equal(restore(md, json, warnings), md);
  assert.equal(warnings.length, 1);
});
