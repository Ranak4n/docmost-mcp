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
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { performLogin } from "./lib/auth-utils.js";
import {
  prepareMarkdownForDocmost,
  restoreMarkdownFromDocmost,
} from "./lib/docmost-markdown.js";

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
    const content = restoreMarkdownFromDocmost(
      typeof resultData.content === "string" ? resultData.content : "",
      jsonResponse.data?.data?.content,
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
    };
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
    const response = await this.client.post("/pages/create", {
      spaceId,
      title: (title || "").replace(/\s+/g, " ").trim(),
      ...(parentPageId && { parentPageId }),
      ...(content && {
        content: prepareMarkdownForDocmost(content),
        format: "markdown",
      }),
    });
    const page = response.data.data;
    // The content is not echoed back, to keep tool results small.
    return { data: filterPage(page), success: response.data.success };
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
    const response = await this.client.post("/pages/update", {
      pageId,
      ...(title && { title }),
      ...(content !== undefined && {
        content: prepareMarkdownForDocmost(content),
        format: "markdown",
        operation,
      }),
    });
    const page = response.data.data;
    return {
      success: response.data.success,
      pageId,
      title: page?.title,
      updatedAt: page?.updatedAt,
      ...(content !== undefined && { operation }),
    };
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
  "task lists '- [x]', '<details><summary>…</summary>…</details>', math '$…$' / '$$…$$', '<br>' in table cells, " +
  "internal links '[text](/s/<space-slug>/p/<page-slug>)', page mentions '[@Title](mention:page:<pageId>:<slugId>)'. " +
  "Do not repeat the title as a heading in the content.";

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
