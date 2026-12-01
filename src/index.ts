import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import axios, { AxiosInstance } from "axios";
import { z } from "zod";
import {
  filterWorkspace,
  filterSpace,
  filterGroup,
  filterPage,
  filterSearchResult,
} from "./lib/filters.js";
import { readFileSync, promises as fsp } from "fs";
import { fileURLToPath } from "url";
import { basename, dirname, extname, join, resolve, sep } from "path";
import { performLogin } from "./lib/auth-utils.js";
import {
  fixStoredMath,
  MathItem,
  prepareContent,
  restoreMarkdownFromDocmost,
} from "./lib/docmost-markdown.js";
import { fileSnippet } from "./lib/files.js";

export type ContentOperation = "replace" | "append" | "prepend";

// Read version from package.json
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const packageJson = JSON.parse(
  readFileSync(join(__dirname, "../package.json"), "utf-8"),
);
const VERSION = packageJson.version;

const API_URL = process.env.DOCMOST_API_URL;
const EMAIL = process.env.DOCMOST_EMAIL;
const PASSWORD = process.env.DOCMOST_PASSWORD;
// Optional: directories (separated by ':') that upload_file may read from.
const UPLOAD_ROOTS = (process.env.DOCMOST_UPLOAD_ROOTS || "")
  .split(":")
  .map((p) => p.trim())
  .filter(Boolean)
  .map((p) => resolve(p));

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".json": "application/json",
  ".zip": "application/zip",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".odt": "application/vnd.oasis.opendocument.text",
  ".ods": "application/vnd.oasis.opendocument.spreadsheet",
  ".mp4": "video/mp4",
  ".mp3": "audio/mpeg",
};

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Path of a Docmost file URL, without the server address (as the editor writes it). */
function filePath(url: string): string {
  try {
    return new URL(url, "http://localhost").pathname;
  } catch {
    return url;
  }
}

function describeFile(f: any) {
  const path = filePath(f.url || `/api/files/${f.id}/${f.fileName}`);
  return {
    id: f.id,
    fileName: f.fileName,
    mimeType: f.mimeType,
    fileSize: f.fileSize,
    pageId: f.pageId,
    createdAt: f.createdAt,
    path,
    content: fileSnippet({ ...f, path }),
  };
}

if (!API_URL || !EMAIL || !PASSWORD) {
  console.error(
    "Error: DOCMOST_API_URL, DOCMOST_EMAIL, and DOCMOST_PASSWORD environment variables are required.",
  );
  process.exit(1);
}

class DocmostClient {
  // ... [Client Implementation stays exactly the same] ...
  private client: AxiosInstance;
  private token: string | null = null;

  constructor(baseURL: string) {
    this.client = axios.create({
      baseURL,
      headers: {
        "Content-Type": "application/json",
      },
    });
  }

  async login() {
    if (!EMAIL || !PASSWORD) {
      throw new Error("Missing Credentials (DOCMOST_EMAIL, DOCMOST_PASSWORD)");
    }
    // baseURL is already set in this.client
    const baseURL = this.client.defaults.baseURL || "";

    // Use shared auth utility
    this.token = await performLogin(baseURL, EMAIL, PASSWORD);
    this.client.defaults.headers.common["Authorization"] =
      `Bearer ${this.token}`;
  }

  async ensureAuthenticated() {
    if (!this.token) {
      await this.login();
    }
  }

  /**
   * Generic pagination handler for Docmost API endpoints
   * @param endpoint - The API endpoint path (e.g., "/spaces", "/pages/recent")
   * @param basePayload - Base payload object to send with each request
   * @param limit - Items per page (min: 1, max: 100, default: 100)
   * @returns All items collected from all pages
   */
  async paginateAll<T = any>(
    endpoint: string,
    basePayload: Record<string, any> = {},
    limit: number = 100,
  ): Promise<T[]> {
    await this.ensureAuthenticated();

    // Clamp limit between 1 and 100
    const clampedLimit = Math.max(1, Math.min(100, limit));

    let page = 1;
    let allItems: T[] = [];
    let hasNextPage = true;

    while (hasNextPage) {
      const response = await this.client.post(endpoint, {
        ...basePayload,
        limit: clampedLimit,
        page,
      });

      const data = response.data;

      // Handle both direct data.items and data.data.items structures
      const items = data.data?.items || data.items || [];
      const meta = data.data?.meta || data.meta;

      allItems = allItems.concat(items);
      hasNextPage = meta?.hasNextPage || false;
      page++;
    }

    return allItems;
  }

  async getWorkspace() {
    await this.ensureAuthenticated();
    const response = await this.client.post("/workspace/info", {});
    return {
      data: filterWorkspace(response.data.data),
      success: response.data.success,
    };
  }

  async getSpaces() {
    const spaces = await this.paginateAll("/spaces", {});
    return spaces.map((space) => filterSpace(space));
  }

  async getGroups() {
    const groups = await this.paginateAll("/groups", {});
    return groups.map((group) => filterGroup(group));
  }

  async listPages(spaceId?: string) {
    const payload = spaceId ? { spaceId } : {};
    const pages = await this.paginateAll("/pages/recent", payload);
    return pages.map((page) => filterPage(page));
  }

  async listSidebarPages(spaceId: string, pageId: string) {
    await this.ensureAuthenticated();
    const response = await this.client.post("/pages/sidebar-pages", {
      spaceId,
      pageId,
      page: 1,
    });
    return response.data?.data?.items || [];
  }

  /**
   * Get a page with its content as Markdown.
   *
   * The Markdown is produced by Docmost itself (`format: "markdown"`, available
   * since Docmost 0.97), then adjusted for what that export cannot express
   * (mentions, line breaks in table cells), using the stored ProseMirror JSON.
   */
  async getPage(pageId: string) {
    await this.ensureAuthenticated();
    const [mdResponse, jsonResponse] = await Promise.all([
      this.client.post("/pages/info", { pageId, format: "markdown" }),
      this.client.post("/pages/info", { pageId }),
    ]);
    const resultData = mdResponse.data.data;
    const warnings: string[] = [];
    const content = restoreMarkdownFromDocmost(
      typeof resultData.content === "string" ? resultData.content : "",
      jsonResponse.data?.data?.content,
      warnings,
    );

    // Always fetch subpages to provide context to the agent
    let subpages: any[] = [];
    try {
      subpages = await this.listSidebarPages(resultData.spaceId, pageId);
    } catch (e: any) {
      console.error("Failed to fetch subpages:", e?.message || e);
    }

    return {
      data: filterPage(resultData, content, subpages),
      success: mdResponse.data.success,
      ...(warnings.length && { warnings }),
    };
  }

  /**
   * Docmost stores '&', '<' and '>' of a formula as HTML entities, whatever the
   * input format. When the written formulas contain one of them, the stored
   * math nodes are set back to the written text through the JSON format.
   *
   * The stored document is read again first: for an update, only once its
   * `updatedAt` has moved past `previousUpdatedAt`, so that a document not yet
   * saved (page open in a browser...) is never written back over the update.
   */
  private async fixMath(
    pageId: string,
    math: MathItem[],
    operation: ContentOperation,
    previousUpdatedAt?: string,
  ): Promise<string[]> {
    let info: any = null;
    for (let attempt = 0; attempt < 15; attempt++) {
      const response = await this.client.post("/pages/info", { pageId });
      info = response.data?.data;
      if (!previousUpdatedAt || new Date(info?.updatedAt) > new Date(previousUpdatedAt)) break;
      info = null;
      await sleep(200);
    }
    if (!info?.content) {
      return ["Math formulas containing '&', '<' or '>' could not be checked (page not saved yet): Docmost may show them as '&amp;', '&lt;', '&gt;'. Read the page and write it again."];
    }
    const result = fixStoredMath(info.content, math, operation);
    if (result.warning) return [result.warning];
    if (result.changed) {
      await this.client.post("/pages/update", {
        pageId,
        content: info.content,
        format: "json",
        operation: "replace",
      });
    }
    return [];
  }

  /**
   * Create a new page with title and Markdown content, through the native
   * `pages/create` endpoint (Docmost converts the Markdown with its own editor
   * schema, so the title is kept verbatim and every block type is supported).
   */
  async createPage(
    title: string,
    content: string,
    spaceId: string,
    parentPageId?: string,
  ) {
    await this.ensureAuthenticated();
    const prepared = prepareContent(content || "");
    const response = await this.client.post("/pages/create", {
      spaceId,
      title: (title || "").replace(/\s+/g, " ").trim(),
      ...(parentPageId && { parentPageId }),
      ...(content && {
        content: prepared.markdown,
        format: "markdown",
      }),
    });
    const page = response.data.data;
    // The content is stored by pages/create itself: no need to wait for it.
    const delicate = prepared.math.filter((m) => /[&<>]/.test(m.latex));
    const warnings = delicate.length
      ? await this.fixMath(page.id, prepared.math, "replace")
      : [];
    // The content is not echoed back, to keep tool results small.
    return {
      data: filterPage(page),
      success: response.data.success,
      ...(warnings.length && { warnings }),
    };
  }

  /**
   * Update a page's title and/or content through the native `pages/update`
   * endpoint. `operation` replaces the whole content (default) or adds the
   * Markdown at the end (`append`) or at the beginning (`prepend`) of the page.
   */
  async updatePage(
    pageId: string,
    content?: string,
    title?: string,
    operation: ContentOperation = "replace",
  ) {
    await this.ensureAuthenticated();
    if (content === undefined && !title) {
      throw new Error("Nothing to update: provide content and/or title.");
    }
    const prepared = prepareContent(content ?? "");
    const delicate =
      content !== undefined && prepared.math.some((m) => /[&<>]/.test(m.latex));
    const previousUpdatedAt = delicate
      ? (await this.client.post("/pages/info", { pageId })).data?.data?.updatedAt
      : undefined;
    const response = await this.client.post("/pages/update", {
      pageId,
      ...(title && { title }),
      ...(content !== undefined && {
        content: prepared.markdown,
        format: "markdown",
        operation,
      }),
    });
    const page = response.data.data;
    const warnings = delicate
      ? await this.fixMath(pageId, prepared.math, operation, previousUpdatedAt)
      : [];
    return {
      success: response.data.success,
      pageId,
      title: page?.title,
      updatedAt: page?.updatedAt,
      ...(content !== undefined && { operation }),
      ...(warnings.length && { warnings }),
    };
  }

  /**
   * Upload a local file to a page (POST /files/upload, multipart). Docmost
   * requires edit rights on the page. The file is only stored: the returned
   * `content` (image or attachment block) must then be put in the page.
   */
  async uploadFile(pageId: string, localPath: string, fileName?: string) {
    await this.ensureAuthenticated();
    const real = await fsp.realpath(localPath);
    if (
      UPLOAD_ROOTS.length &&
      !UPLOAD_ROOTS.some((root) => real === root || real.startsWith(root + sep))
    ) {
      throw new Error(
        `Upload refused: ${real} is outside DOCMOST_UPLOAD_ROOTS (${UPLOAD_ROOTS.join(", ")}).`,
      );
    }
    const stat = await fsp.stat(real);
    if (!stat.isFile()) throw new Error(`Not a regular file: ${real}`);
    const name = (fileName || basename(real)).trim();
    const type = MIME_TYPES[extname(name).toLowerCase()] || "application/octet-stream";

    const form = new FormData();
    // Docmost reads the fields sent before the file only: pageId comes first.
    form.append("pageId", pageId);
    form.append("file", new Blob([await fsp.readFile(real)], { type }), name);
    const response = await this.client.post("/files/upload", form, {
      headers: { "Content-Type": "multipart/form-data" },
      maxBodyLength: Infinity,
    });
    const file = response.data?.data ?? response.data;
    return describeFile(file);
  }

  /** Files uploaded to a page, with the content that displays each of them. */
  async listAttachments(pageId: string) {
    const files = await this.paginateAll("/pages/attachments", { pageId });
    return files.map((f) => describeFile(f));
  }

  async search(query: string, spaceId?: string) {
    await this.ensureAuthenticated();
    const response = await this.client.post("/search", {
      query,
      spaceId,
    });

    // Older Docmost versions return the results directly as an array in `data`,
    // recent ones (checked on 0.97) wrap them in `data.items`. Accept both.
    const payload = response.data?.data;
    const items = Array.isArray(payload) ? payload : payload?.items || [];
    const filteredItems = items.map((item: any) => filterSearchResult(item));

    return {
      items: filteredItems,
      success: response.data?.success || false,
    };
  }

  async movePage(
    pageId: string,
    parentPageId: string | null,
    position?: string,
  ) {
    await this.ensureAuthenticated();
    // Docmost requires position >= 5 chars.
    const validPosition = position || "a00000";

    return this.client
      .post("/pages/move", {
        pageId,
        parentPageId,
        position: validPosition,
      })
      .then((res) => res.data);
  }

  async deletePage(pageId: string) {
    await this.ensureAuthenticated();
    return this.client
      .post("/pages/delete", { pageId })
      .then((res) => res.data);
  }

  async deletePages(pageIds: string[]) {
    await this.ensureAuthenticated();
    const promises = pageIds.map((id) =>
      this.client
        .post("/pages/delete", { pageId: id })
        .then(() => ({ id, success: true }))
        .catch((err: any) => ({ id, success: false, error: err.message })),
    );
    return Promise.all(promises);
  }
}

const docmostClient = new DocmostClient(API_URL);

// --- Modern McpServer Implementation ---

const server = new McpServer({
  name: "docmost-mcp",
  version: VERSION,
});

// Helper to format JSON responses
const jsonContent = (data: any) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
});

// Tool: list_workspaces
server.registerTool(
  "get_workspace",
  {
    description: "Get the current Docmost workspace",
  },
  async () => {
    const workspace = await docmostClient.getWorkspace();
    return jsonContent(workspace);
  },
);

// Tool: list_spaces
server.registerTool(
  "list_spaces",
  {
    description: "List all available spaces in Docmost",
  },
  async () => {
    const spaces = await docmostClient.getSpaces();
    return jsonContent(spaces);
  },
);

// Tool: list_groups
server.registerTool(
  "list_groups",
  {
    description: "List all available groups in Docmost",
  },
  async () => {
    const groups = await docmostClient.getGroups();
    return jsonContent(groups);
  },
);

// Tool: list_pages
server.registerTool(
  "list_pages",
  {
    description: "List pages in a space ordered by updatedAt (descending).",
    inputSchema: {
      spaceId: z.string().optional(),
    },
  },
  async ({ spaceId }) => {
    const result = await docmostClient.listPages(spaceId);
    return jsonContent(result);
  },
);

// Tool: get_page
server.registerTool(
  "get_page",
  {
    description:
      "Get details and content (Markdown, same syntax as create_page) of a specific page by ID. " +
      "The content can be edited and sent back to update_page as is.",
    inputSchema: {
      pageId: z.string(),
    },
  },
  async ({ pageId }) => {
    const page = await docmostClient.getPage(pageId);
    return jsonContent(page);
  },
);

const MARKDOWN_HELP =
  "Markdown (GitHub flavour) converted by Docmost itself. Also supported: callouts ':::info|success|warning|danger' ... ':::', " +
  "task lists '- [x]', '<details><summary>…</summary>…</details>', math '$…$' / '$$…$$' (plain LaTeX, no extra escaping), " +
  "'<br>' in table cells, footnotes '[^1]', internal links '[text](/s/<space-slug>/p/<page-slug>)', " +
  "page mentions '[@Title](mention:page:<pageId>:<slugId>)', images and attachment blocks as returned by upload_file " +
  "or get_page ('<img …>', '<div data-type=\"attachment\" …></div>'), and tabs as returned by get_page " +
  "('<div data-type=\"tabs\">' … '<div data-type=\"tabPanel\">', blank line, Markdown, blank line, '</div></div>' … '</div>'). " +
  "Keep the HTML of images, attachments and tabs as it is. Do not repeat the title as a heading in the content.";

// Tool: create_page
server.registerTool(
  "create_page",
  {
    description:
      "Create a new page with Markdown content, optionally under a parent page. Returns the page metadata (not the content).",
    inputSchema: {
      title: z.string().describe("Title of the page (kept verbatim)"),
      content: z.string().describe(MARKDOWN_HELP),
      spaceId: z.string(),
      parentPageId: z
        .string()
        .optional()
        .describe("Optional parent page ID to nest under"),
    },
  },
  async ({ title, content, spaceId, parentPageId }) => {
    const result = await docmostClient.createPage(
      title,
      content,
      spaceId,
      parentPageId,
    );
    return jsonContent(result);
  },
);

// Tool: update_page
server.registerTool(
  "update_page",
  {
    description:
      "Update a page's title and/or content in place (same page ID, history kept). " +
      "operation 'replace' (default) replaces the whole content; 'append' / 'prepend' only add the given Markdown " +
      "at the end / beginning, without resending the rest of the page (cheaper for logs and additions).",
    inputSchema: {
      pageId: z.string().describe("ID of the page to update"),
      content: z.string().optional().describe(MARKDOWN_HELP),
      title: z.string().optional().describe("Optional new title"),
      operation: z
        .enum(["replace", "append", "prepend"])
        .optional()
        .describe("How the content is applied (default: replace)"),
    },
  },
  async ({ pageId, content, title, operation }) => {
    const result = await docmostClient.updatePage(
      pageId,
      content,
      title,
      operation ?? "replace",
    );
    return jsonContent(result);
  },
);

// Tool: upload_file
server.registerTool(
  "upload_file",
  {
    description:
      "Upload a local file (image, PDF, document...) to a page. The file is only stored: put the returned 'content' " +
      "(an image, or an attachment block for other files) in the page with update_page (e.g. operation 'append'). " +
      "Files cannot be deleted by a space member (Docmost restricts it to space admins).",
    inputSchema: {
      pageId: z.string().describe("Page the file belongs to (edit rights required)"),
      filePath: z.string().describe("Path of the file on the machine running this MCP server"),
      fileName: z.string().optional().describe("Optional file name shown in Docmost (default: the file's name)"),
    },
  },
  async ({ pageId, filePath, fileName }) => {
    const result = await docmostClient.uploadFile(pageId, filePath, fileName);
    return jsonContent(result);
  },
);

// Tool: list_attachments
server.registerTool(
  "list_attachments",
  {
    description:
      "List the files uploaded to a page, with the 'content' (image or attachment block) that displays each of them.",
    inputSchema: {
      pageId: z.string(),
    },
  },
  async ({ pageId }) => {
    const result = await docmostClient.listAttachments(pageId);
    return jsonContent(result);
  },
);

// Tool: move_page
server.registerTool(
  "move_page",
  {
    description:
      "Move a page to a new parent (nesting) or root.",
    inputSchema: {
      pageId: z.string(),
      parentPageId: z
        .string()
        .nullable()
        .optional()
        .describe(
          "Target parent page ID. Pass 'null' or empty string to move to root.",
        ),
      position: z
        .string()
        .optional()
        .describe(
          "Optional position string (5-12 chars). Defaults to 'a00000' (end) if omitted.",
        ),
    },
  },
  async ({ pageId, parentPageId, position }) => {
    // Ensure parentPageId is null if string "null" or empty is passed, or undefined
    // Note: Zod handles type checking, but we double check for empty strings just in case
    const finalParentId =
      parentPageId === "" || parentPageId === "null" ? null : parentPageId;

    await docmostClient.movePage(pageId, finalParentId || null, position);
    return {
      content: [
        {
          type: "text",
          text: `Successfully moved page ${pageId} to parent ${finalParentId || "root"}`,
        },
      ],
    };
  },
);

// Tool: delete_page
server.registerTool(
  "delete_page",
  {
    description: "Delete a single page by ID.",
    inputSchema: {
      pageId: z.string(),
    },
  },
  async ({ pageId }) => {
    await docmostClient.deletePage(pageId);
    return {
      content: [{ type: "text", text: `Successfully deleted page ${pageId}` }],
    };
  },
);

// Tool: delete_pages
server.registerTool(
  "delete_pages",
  {
    description: "Delete multiple pages at once. Useful for cleanup.",
    inputSchema: {
      pageIds: z.array(z.string()),
    },
  },
  async ({ pageIds }) => {
    const results = await docmostClient.deletePages(pageIds);
    return jsonContent(results);
  },
);

// Tool: search
server.registerTool(
  "search",
  {
    description: "Search for pages and content.",
    inputSchema: {
      query: z.string().describe("Search query"),
      spaceId: z.string().optional().describe("Optional space ID to filter by"),
    },
  },
  async ({ query, spaceId }) => {
    const result = await docmostClient.search(query, spaceId);
    return jsonContent(result);
  },
);

async function run() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

run().catch((error) => {
  console.error("Fatal error running server:", error);
  process.exit(1);
});
