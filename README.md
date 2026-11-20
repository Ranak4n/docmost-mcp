# Docmost MCP Server

**English** · [Français](README.fr.md)

A Model Context Protocol (MCP) server for [Docmost](https://docmost.com/), enabling AI agents to search, read, create, modify and organize documentation pages and spaces.

This is a fork of [MrMartiniMo/docmost-mcp](https://github.com/MrMartiniMo/docmost-mcp) (MIT, © Moritz Krause) with fixes for recent Docmost versions. See [What changed in this fork](#what-changed-in-this-fork).

It talks to Docmost with an e-mail and a password, so it also works with the Community Edition, where API keys and the built-in MCP server require a license.

## Tools

### Writing

- **`create_page`**: creates a page from Markdown (through Docmost's import API) and optionally nests it under a parent page.
- **`update_page`**: replaces the content and/or the title of a page, in place (same page ID and history), through real-time collaboration (WebSocket).
- **`move_page`**: moves a page under another parent or to the root of its space.
- **`delete_page` / `delete_pages`**: delete one or several pages (they go to the Docmost trash).

### Reading

- **`search`**: full-text search, optionally within one space.
- **`get_workspace`**, **`list_spaces`**, **`list_groups`**: workspace, spaces and groups.
- **`list_pages`**: pages of a space, most recently updated first.
- **`get_page`**: metadata and content of a page, converted to Markdown.

## What changed in this fork

Checked against Docmost 0.97.0 (Community Edition) with Node.js 22.

| Tool | Problem in the original | Fix |
|---|---|---|
| `search` | Always failed with `items.map is not a function`: recent Docmost returns `{ data: { items: [...] } }`. | Both response shapes are accepted. |
| `create_page` | The requested title was replaced by the first heading of the content (which was also removed from the body), or by the file name with underscores instead of spaces. | The page gets exactly the requested title and the body is left intact. |
| `get_page` | Tables were returned without the `\| --- \|` separator row (not a valid Markdown table). | A separator row is written; cells stay on one line. |
| `update_page` | Tables were silently dropped (no table node in the schema). | Tables are kept (`@tiptap/extension-table`, pinned to 3.18.0). |
| `update_page` | Callouts were written as plain `:::info` text and the checked state of task items was lost. | Docmost `callout`, `taskList` and `taskItem` nodes are in the schema and the Markdown parser (`src/lib/markdown-to-html.ts`) produces them. |
| `update_page` | Each read/update round trip added a blank line at the end of every code block. | The extra newline is removed. |

## Known limitations

- Callouts (`:::info`, `:::success`, `:::warning`, `:::danger`) and task lists (`- [ ]` / `- [x]`) are kept by `update_page` (Docmost `callout` / `taskList` / `taskItem` nodes). Mentions and internal page links can be **read** (mentions as `@Title`) but are not rebuilt by `update_page`; mentions lose the target page ID when read. Tested on Docmost 0.97.0: create, update, read-back round trip stable.
- `update_page` persists after Docmost's debounce (about 10 s): a `get_page` right after the call can still return the old content. The server process keeps the WebSocket open for 15 s after answering, so it must stay running.
- `update_page` replaces the whole content of the page. Docmost's own formatting that has no Markdown equivalent is lost.
- Authentication is done once, at startup, with the account's password. The token is not renewed: restart the server when it expires.
- There is no way to restrict the tools. **The role of the Docmost account is the only safeguard**: use a dedicated account with the *member* role and write access to the spaces that need it only. In Docmost, the default group *Everyone* is *writer* on the default space: change it if the account must not write there.
- Tested by hand on a test instance, there is no automated test suite.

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
```

## License

MIT. See [LICENSE](LICENSE).
