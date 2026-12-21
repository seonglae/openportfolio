import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { expect, it } from "vitest";
import { TRACKED_PAGES } from "../convex/telemetry.ts";
import { pageIdFromPath, SITE_PATHS } from "../telemetry-core.js";

const SITE_ROOT = fileURLToPath(new URL("../", import.meta.url));
const SOURCE_DIRECTORIES = new Set(["convex", "functions", "test", "node_modules", "__pycache__"]);

function htmlFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || SOURCE_DIRECTORIES.has(entry.name) || entry.name === "demo") {
      continue;
    }
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...htmlFiles(path));
    } else if (entry.name.endsWith(".html")) {
      files.push(path);
    }
  }
  return files;
}

// Read the deployed files independently of either allowlist so a forgotten or
// removed page fails on a clean checkout without a site build.
it("tracks exactly the static HTML pages outside the demo", () => {
  const pages = htmlFiles(SITE_ROOT)
    .map(
      (file) =>
        "/" +
        relative(SITE_ROOT, file)
          .split(sep)
          .join("/")
          .replace(/index\.html$/, ""),
    )
    .sort();
  expect([...TRACKED_PAGES].sort()).toEqual(pages);
  expect([...SITE_PATHS].sort()).toEqual(pages);
  for (const page of pages) {
    expect(pageIdFromPath(page)).toBe(page);
    expect(pageIdFromPath(page.replace(/\.html$/, ""))).toBe(page);
  }
});

it("loads one beacon on each page using the same ID as its canonical URL", async () => {
  const browser = new Window({ settings: { disableJavaScriptEvaluation: true } });
  try {
    for (const file of htmlFiles(SITE_ROOT)) {
      const document = new browser.DOMParser().parseFromString(readFileSync(file, "utf8"), "text/html");
      const scripts = document.querySelectorAll('script[src="/telemetry.js"]');
      expect(scripts, file).toHaveLength(1);
      const script = scripts[0];
      expect(script.getAttribute("type"), file).toBe("module");
      const declared = script.getAttribute("data-telemetry-page");
      expect(TRACKED_PAGES.has(declared ?? ""), file).toBe(true);
      const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute("href");
      expect(canonical, file).toBeTruthy();
      expect(pageIdFromPath(new URL(canonical ?? "").pathname), file).toBe(declared);
      if (file.startsWith(join(SITE_ROOT, "docs") + sep)) {
        const headings = document.querySelectorAll("h2, h3");
        expect(headings.length, file).toBeGreaterThan(0);
        for (const heading of headings) {
          expect(heading.id, file).toBeTruthy();
          expect(
            [...document.querySelectorAll("[id]")].filter((node) => node.id === heading.id),
            file,
          ).toHaveLength(1);
        }
      }
    }
  } finally {
    await browser.happyDOM.abort();
  }
});

it("keeps the demo build and its routes untracked", () => {
  expect(readFileSync(new URL("../demo/index.html", import.meta.url), "utf8")).not.toContain("/telemetry.js");
  for (const path of ["/demo", "/demo/", "/demo/index.html", "/demo/missing.js"]) {
    expect(pageIdFromPath(path)).toBeNull();
    expect(TRACKED_PAGES.has(path)).toBe(false);
  }
});
