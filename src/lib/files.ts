/**
 * Images and file attachments.
 *
 * Docmost's Markdown export writes an image as `![alt](src)` (its width,
 * alignment and attachment id are lost) and an attachment block as a plain
 * link `[name](url)`. Written back, the image loses its attributes and the
 * attachment becomes a link. The connector rewrites both as the HTML Docmost
 * itself parses (`<img data-attachment-id=...>`, `<div data-type="attachment">`),
 * using the stored JSON, so that a page read and written back is unchanged.
 */
import { escapeHtml, escapeRegex, outsideFences } from "./markdown-utils.js";

const FILE_URL = /^\/api\/files\/([0-9a-f-]{36})\//i;
const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".gif", ".webp"];

function attr(name: string, value: unknown): string {
  return value === undefined || value === null || value === "" ? "" : ` ${name}="${escapeHtml(String(value))}"`;
}

/** HTML of an image node, as parsed by Docmost's image extension. */
export function imageHtml(attrs: Record<string, any>): string {
  return (
    `<img${attr("src", attrs.src)}${attr("alt", attrs.alt)}${attr("title", attrs.title)}` +
    `${attr("width", attrs.width)}${attr("height", attrs.height)}${attr("data-align", attrs.align)}` +
    `${attr("data-attachment-id", attrs.attachmentId)}${attr("data-size", attrs.size)}` +
    `${attr("data-aspect-ratio", attrs.aspectRatio)}>`
  );
}

/** HTML of an attachment block, as parsed by Docmost's attachment extension. */
export function attachmentHtml(attrs: Record<string, any>): string {
  return (
    `<div data-type="attachment"${attr("data-attachment-url", attrs.url)}${attr("data-attachment-name", attrs.name)}` +
    `${attr("data-attachment-mime", attrs.mime)}${attr("data-attachment-size", attrs.size)}` +
    `${attr("data-attachment-id", attrs.attachmentId)}></div>`
  );
}

/** Ready-to-paste content for an uploaded file: an image, or an attachment block. */
export function fileSnippet(file: { id: string; fileName: string; fileExt?: string; mimeType?: string; fileSize?: number; path: string }): string {
  const ext = (file.fileExt || "").toLowerCase();
  if (IMAGE_EXTENSIONS.includes(ext) || (file.mimeType || "").startsWith("image/")) {
    return imageHtml({ src: file.path, alt: file.fileName, attachmentId: file.id, size: file.fileSize });
  }
  return attachmentHtml({ url: file.path, name: file.fileName, mime: file.mimeType, size: file.fileSize, attachmentId: file.id });
}

/**
 * Writes images standing alone on their line as HTML: Docmost then keeps the
 * attachment id of an uploaded file (taken from `/api/files/<id>/...`), and
 * does not leave an empty paragraph before the image.
 */
export function prepareImages(markdown: string): string {
  return outsideFences(markdown, (text) =>
    text.replace(
      /^([ \t]*)!\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"([^"\n]*)")?\)[ \t]*$/gm,
      (_m, indent: string, alt: string, src: string, title?: string) => {
        const id = src.match(FILE_URL)?.[1];
        return indent + imageHtml({ src, alt: alt.replace(/\\(.)/g, "$1"), title, attachmentId: id });
      },
    ),
  );
}

interface FileRef {
  kind: "image" | "attachment" | "link";
  url: string;
  attrs?: Record<string, any>;
}

function collectFileRefs(json: any): FileRef[] {
  const attachmentUrls = new Set<string>();
  const scan = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "attachment" && node.attrs?.url) attachmentUrls.add(node.attrs.url);
    (node.content || []).forEach(scan);
  };
  scan(json);

  const refs: FileRef[] = [];
  const visit = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "image" && node.attrs?.src) refs.push({ kind: "image", url: node.attrs.src, attrs: node.attrs });
    if (node.type === "attachment" && node.attrs?.url) refs.push({ kind: "attachment", url: node.attrs.url, attrs: node.attrs });
    let previousHref: string | null = null;
    for (const child of node.content || []) {
      const href = child?.type === "text" ? child.marks?.find((m: any) => m.type === "link")?.attrs?.href : undefined;
      // Adjacent text nodes with the same link (bold part...) are one Markdown link.
      if (href && attachmentUrls.has(href) && href !== previousHref) refs.push({ kind: "link", url: href });
      previousHref = href || null;
      if (child?.type !== "text") visit(child);
    }
  };
  visit(json);
  return refs;
}

/** True when an image carries attributes that `![alt](src)` cannot express. */
function needsHtml(attrs: Record<string, any>): boolean {
  return Boolean(attrs.attachmentId || attrs.width || attrs.height || attrs.aspectRatio || attrs.size || (attrs.align && attrs.align !== "center"));
}

/** Rewrites images and attachment blocks of Docmost's Markdown export as HTML. */
export function restoreFiles(markdown: string, json: any): string {
  const refs = collectFileRefs(json);
  if (!refs.length) return markdown;
  let result = "";
  let rest = markdown;
  for (const ref of refs) {
    const target = `\\]\\(${escapeRegex(ref.url)}(?:\\s+"[^"\\n]*")?\\)`;
    const re = new RegExp(ref.kind === "image" ? `!\\[[^\\]\\n]*${target}` : `(?<!!)\\[[^\\]\\n]*${target}`);
    const m = re.exec(rest);
    if (!m) continue;
    let replacement = m[0];
    if (ref.kind === "image" && needsHtml(ref.attrs!)) replacement = imageHtml(ref.attrs!);
    if (ref.kind === "attachment") replacement = attachmentHtml(ref.attrs!);
    result += rest.slice(0, m.index) + replacement;
    rest = rest.slice(m.index + m[0].length);
  }
  return result + rest;
}
