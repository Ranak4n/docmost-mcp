# Docmost MCP Server

**English** · [Français](README.fr.md)

A Model Context Protocol (MCP) server for [Docmost](https://docmost.com/), enabling AI agents to search, read, create, modify and organize documentation pages and spaces.

This is a fork of [MrMartiniMo/docmost-mcp](https://github.com/MrMartiniMo/docmost-mcp) (MIT, © Moritz Krause) with fixes for recent Docmost versions. See [What changed in this fork](#what-changed-in-this-fork).

It talks to Docmost with an e-mail and a password, so it also works with the Community Edition, where API keys and the built-in MCP server require a license.

## Tools

### Writing

- **`create_page`**: creates a page from Markdown (native `pages/create` endpoint) and optionally nests it under a parent page. Returns the page metadata, not the content.
- **`update_page`**: changes the title and/or the content of a page, in place (same page ID and history). `operation`: `replace` (default) replaces the whole content, `append` / `prepend` add Markdown at the end / beginning of the page without resending the rest.
- **`upload_file`**: uploads a local file (image, PDF, document…) to a page and returns the `content` that displays it (an image, or an attachment block for other files), to be put in the page with `update_page` (for instance `append`). Optional `DOCMOST_UPLOAD_ROOTS` limits the directories it may read.
- **`move_page`**: moves a page under another parent or to the root of its space.
- **`delete_page` / `delete_pages`**: delete one or several pages (they go to the Docmost trash).

### Reading

- **`search`**: full-text search, optionally within one space.
- **`get_workspace`**, **`list_spaces`**, **`list_groups`**: workspace, spaces and groups.
- **`list_pages`**: pages of a space, most recently updated first.
- **`get_page`**: metadata and content of a page as Markdown, in the same syntax as `create_page` (the content can be edited and sent back as is). A `warnings` list tells when part of the page could not be expressed faithfully.
- **`list_attachments`**: files uploaded to a page, with the `content` that displays each of them.

### Markdown syntax

The Markdown is converted **by Docmost itself** (`format: "markdown"` on `pages/create`, `pages/update` and `pages/info`, Docmost 0.97), with the editor's full schema. The connector only adds what Docmost's Markdown cannot express (`src/lib/`):

| Element | Syntax |
|---|---|
| Callout | `:::info` (or `success`, `warning`, `danger`) … `:::` |
| Task list | `- [ ]` / `- [x]` |
| Collapsible block | `<details><summary>Title</summary>…</details>` |
| Math | `$…$`, `$$…$$`, plain LaTeX (the connector handles Docmost's escaping) |
| Footnote | `text[^1]` … `[^1]: note` |
| Line break in a table cell | `<br>` |
| Internal link | `[text](/s/<space-slug>/p/<page-slug>)` (sent with `data-internal="true"`) |
| Page mention | `[@Title](mention:page:<pageId>:<slugId>)` |
| User mention | `[@Name](mention:user:<userId>)` |
| Image | `![alt](src)`, or `<img src="/api/files/<id>/<name>" … data-attachment-id="<id>">` as returned by `upload_file` / `get_page` (keeps width, alignment and file link) |
| Attachment block | `<div data-type="attachment" data-attachment-url="…" data-attachment-name="…" …></div>` as returned by `upload_file` / `get_page` |
| Tabs | see below |

Tabs are written as HTML around Markdown (blank lines around each tab's content are required):

```html
<div data-type="tabs">
<div data-type="tab"><div data-type="tabLabel">First tab</div><div data-type="tabPanel">

Markdown content of the first tab

</div></div>
<div data-type="tab"><div data-type="tabLabel">Second tab</div><div data-type="tabPanel">

Markdown content of the second tab

</div></div>
</div>
```

## What changed in this fork

Checked against Docmost 0.97.0 (Community Edition) with Node.js 22.

| Tool | Problem in the original | Fix |
|---|---|---|
| `search` | Always failed with `items.map is not a function`: recent Docmost returns `{ data: { items: [...] } }`. | Both response shapes are accepted. |
| `create_page` | Pages were created through the import API: the requested title was replaced by the first heading of the content, or by the file name with underscores. | Native `pages/create` with Markdown content: exact title, body intact. |
| `update_page` | Content was rebuilt locally with a partial editor schema and sent over real-time collaboration (WebSocket): tables, callouts and task states were lost, and the change was only saved after about 10 s. | Native `pages/update` with Markdown content, converted by Docmost: every block type is kept and the change is readable immediately. New `append` / `prepend` operations. |
| `get_page` | Local conversion of the editor JSON: invalid tables, mentions reduced to `@Title` without the page ID. | Docmost's own Markdown export, plus mentions rebuilt with their ID and line breaks restored in table cells. |
| (all) | 18 runtime dependencies (Tiptap, Hocuspocus, Yjs, jsdom…). | 3 dependencies: MCP SDK, axios, zod. |
| `upload_file`, `list_attachments` | No way to add images or files. | New tools on Docmost's `files/upload` and `pages/attachments` endpoints. |
| `get_page` | Docmost's export loses an image's width, alignment and file link, turns attachment blocks into links and tabs into headings, and doubles the backslashes of formulas: a page read and written back was damaged. | Images, attachment blocks and tabs rebuilt from the stored document; formulas taken from the stored document. |
| `create_page`, `update_page` | Docmost applies Markdown escapes to formulas (`\,` became `,`) and stores `&`, `<`, `>` of a formula as HTML entities. | Formulas escaped before sending; formulas containing `&`, `<` or `>` are set back to the written text through the JSON format right after the write. |

## Known limitations

- Requires a Docmost version whose `pages/create`, `pages/update` and `pages/info` accept `format` (checked on 0.97.0). These endpoints belong to Docmost's internal API: replay the tests after each Docmost upgrade.
- Docmost's own Markdown import collapses repeated spaces inside inline code, and adds a space between inline math and the punctuation that follows it. The content is stable after the first write.
- Internal links are stored with `target="_blank"` (Docmost's default for links).
- Mentions are rebuilt in `get_page` by matching their label in the Markdown, using the text just before them as an anchor (a label repeated right next to the mention was checked to be placed correctly).
- Formulas containing `&`, `<` or `>` take a second write (JSON format), done only once the first one is saved (the page's `updatedAt` has changed, up to 3 s); otherwise a warning is returned. A user editing the same page at that very moment could lose their last keystrokes.
- The end of a group of tabs is found from the block that follows it. When it is ambiguous, the tabs are left as `####` headings and `get_page` returns a warning: do not write such a page back as is.
- Only images and attachment blocks are rebuilt: embedded PDF viewers, videos, audio, diagrams (draw.io, Excalidraw) and embeds are still exported by Docmost as plain links (not tested).
- Uploaded files cannot be deleted by a space member: Docmost reserves it to space admins. Deleting a page does not delete its files.
- Docmost limits logins (HTTP 429 "Too many requests" after several logins within a minute): avoid restarting the server in a loop.
- Authentication is done once, at startup, with the account's password. The token is not renewed: restart the server when it expires.
- There is no way to restrict the tools. **The role of the Docmost account is the only safeguard**: use a dedicated account with the *member* role and write access to the spaces that need it only. In Docmost, the default group *Everyone* is *writer* on the default space: change it if the account must not write there.
- `npm test` covers the Markdown adjustments only; the tools themselves were tested by hand on a test instance.

## Installation

Tested with Node.js 22 (no minimum version has been verified).

```bash
npm ci --ignore-scripts
npm run build
```

`--ignore-scripts` is recommended: none of the dependencies needs an install script.

## Configuration

Environment variables:

- `DOCMOST_API_URL`: URL of the Docmost API, e.g. `https://docs.example.com/api`.
- `DOCMOST_EMAIL`: e-mail of the account.
- `DOCMOST_PASSWORD`: password of the account.
- `DOCMOST_UPLOAD_ROOTS` (optional): directories, separated by `:`, that `upload_file` may read from. Without it, any file readable by the server's user can be uploaded.

To keep the password out of the MCP configuration, [`examples/launcher.sh`](examples/launcher.sh) reads it from a file (mode 600) given in `DOCMOST_PASSWORD_FILE`.

### Claude Code / Claude Desktop / any MCP client

```json
{
  "mcpServers": {
    "docmost": {
      "command": "node",
      "args": ["/path/to/docmost-mcp/build/index.js"],
      "env": {
        "DOCMOST_API_URL": "https://docs.example.com/api",
        "DOCMOST_EMAIL": "mcp-service@example.com",
        "DOCMOST_PASSWORD": "change-me"
      }
    }
  }
}
```

For a server with a private certificate authority, set `NODE_EXTRA_CA_CERTS` to the CA certificate file.

## Development

```bash
npm run watch   # rebuild on change
npm run build
npm test        # build, then run the tests of the Markdown adjustments (test/*.test.mjs)
```

## License

MIT. See [LICENSE](LICENSE).
