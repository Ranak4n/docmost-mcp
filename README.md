# Docmost MCP Server

**English** · [Français](README.fr.md)

A Model Context Protocol (MCP) server for [Docmost](https://docmost.com/), enabling AI agents to search, read, create, modify and organize documentation pages and spaces.

This is a fork of [MrMartiniMo/docmost-mcp](https://github.com/MrMartiniMo/docmost-mcp) (MIT, © Moritz Krause) with fixes for recent Docmost versions. See [What changed in this fork](#what-changed-in-this-fork).

It talks to Docmost with an e-mail and a password, so it also works with the Community Edition, where API keys and the built-in MCP server require a license.

## Tools

### Writing

- **`create_page`**: creates a page from Markdown (native `pages/create` endpoint) and optionally nests it under a parent page. Returns the page metadata, not the content.
- **`update_page`**: changes the title and/or the content of a page, in place (same page ID and history). `operation`: `replace` (default) replaces the whole content, `append` / `prepend` add Markdown at the end / beginning of the page without resending the rest.
- **`move_page`**: moves a page under another parent or to the root of its space.
- **`delete_page` / `delete_pages`**: delete one or several pages (they go to the Docmost trash).

### Reading

- **`search`**: full-text search, optionally within one space.
- **`get_workspace`**, **`list_spaces`**, **`list_groups`**: workspace, spaces and groups.
- **`list_pages`**: pages of a space, most recently updated first.
- **`get_page`**: metadata and content of a page as Markdown, in the same syntax as `create_page` (the content can be edited and sent back as is).

### Markdown syntax

The Markdown is converted **by Docmost itself** (`format: "markdown"` on `pages/create`, `pages/update` and `pages/info`, Docmost 0.97), with the editor's full schema. The connector only adds what Docmost's Markdown cannot express (`src/lib/docmost-markdown.ts`):

| Element | Syntax |
|---|---|
| Callout | `:::info` (or `success`, `warning`, `danger`) … `:::` |
| Task list | `- [ ]` / `- [x]` |
| Collapsible block | `<details><summary>Title</summary>…</details>` |
| Math | `$…$`, `$$…$$` |
| Line break in a table cell | `<br>` |
| Internal link | `[text](/s/<space-slug>/p/<page-slug>)` (sent with `data-internal="true"`) |
| Page mention | `[@Title](mention:page:<pageId>:<slugId>)` |
| User mention | `[@Name](mention:user:<userId>)` |

## What changed in this fork

Checked against Docmost 0.97.0 (Community Edition) with Node.js 22.

| Tool | Problem in the original | Fix |
|---|---|---|
| `search` | Always failed with `items.map is not a function`: recent Docmost returns `{ data: { items: [...] } }`. | Both response shapes are accepted. |
| `create_page` | Pages were created through the import API: the requested title was replaced by the first heading of the content, or by the file name with underscores. | Native `pages/create` with Markdown content: exact title, body intact. |
| `update_page` | Content was rebuilt locally with a partial editor schema and sent over real-time collaboration (WebSocket): tables, callouts and task states were lost, and the change was only saved after about 10 s. | Native `pages/update` with Markdown content, converted by Docmost: every block type is kept and the change is readable immediately. New `append` / `prepend` operations. |
| `get_page` | Local conversion of the editor JSON: invalid tables, mentions reduced to `@Title` without the page ID. | Docmost's own Markdown export, plus mentions rebuilt with their ID and line breaks restored in table cells. |
| (all) | 18 runtime dependencies (Tiptap, Hocuspocus, Yjs, jsdom…). | 3 dependencies: MCP SDK, axios, zod. |

## Known limitations

- Requires a Docmost version whose `pages/create`, `pages/update` and `pages/info` accept `format` (checked on 0.97.0). These endpoints belong to Docmost's internal API: replay the tests after each Docmost upgrade.
- Docmost's own Markdown import collapses repeated spaces inside inline code, and adds a space between inline math and the punctuation that follows it. The content is stable after the first write.
- Internal links are stored with `target="_blank"` (Docmost's default for links).
- Mentions are rebuilt in `get_page` by matching their label in the Markdown, using the text just before them as an anchor: a label repeated right next to the mention could be matched at the wrong place.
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
npm test        # build, then run the tests of the Markdown adjustments
```

## License

MIT. See [LICENSE](LICENSE).
