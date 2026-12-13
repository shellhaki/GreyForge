import { sep } from "node:path";
import { chromium, type Page } from "playwright";

export interface LaunchOptions {
  viewport?: { width: number; height: number };
  headless?: boolean;
}

export interface LaunchedPage {
  page: Page;
  consoleErrors: string[];
  pageErrors: string[];
  close: () => Promise<void>;
}

export interface ServedDir {
  url: string;
  close: () => void;
}

function formatConsoleError(text: string, url: string, line: number): string {
  return `${text} (${url}:${line})`;
}

function formatPageError(error: Error): string {
  const lines = (error.stack ?? error.message).split("\n").slice(0, 2);
  return lines.join(" ").trim();
}

export async function launchPage(url: string, options: LaunchOptions = {}): Promise<LaunchedPage> {
  const browser = await chromium.launch({ headless: options.headless ?? true });
  try {
    const context = await browser.newContext(
      options.viewport === undefined ? {} : { viewport: options.viewport },
    );
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") {
        const location = message.location();
        consoleErrors.push(formatConsoleError(message.text(), location.url, location.lineNumber));
      }
    });
    page.on("pageerror", (error) => {
      pageErrors.push(formatPageError(error));
    });
    await page.goto(url, { waitUntil: "load" });
    return {
      page,
      consoleErrors,
      pageErrors,
      close: () => closeQuietly(context, browser),
    };
  } catch (error) {
    await browser.close().catch(() => undefined);
    throw error;
  }
}

async function closeQuietly(
  context: { close: () => Promise<unknown> },
  browser: { close: () => Promise<unknown> },
): Promise<void> {
  await context.close().catch(() => undefined);
  await browser.close().catch(() => undefined);
}

// Maps a request path into the served root. ".." segments pop but can never
// escape the root, so traversal attempts just 404 instead of reading outside.
function resolveInside(root: string, requestPath: string): string {
  const suffixed = requestPath.endsWith("/") ? `${requestPath}index.html` : requestPath;
  const kept: string[] = [];
  for (const part of suffixed.split("/")) {
    if (part === "" || part === ".") {
      continue;
    }
    if (part === "..") {
      kept.pop();
      continue;
    }
    kept.push(part);
  }
  return [root, ...kept].join(sep);
}

export function serveDir(root: string): ServedDir {
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const pathname = decodeURIComponent(new URL(request.url).pathname);
      const file = Bun.file(resolveInside(root, pathname));
      if (!(await file.exists())) {
        return new Response("Not found", { status: 404 });
      }
      return new Response(file);
    },
  });
  return {
    url: `http://localhost:${server.port}`,
    close: () => {
      server.stop();
    },
  };
}
