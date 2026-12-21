import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
let browser: Window;
beforeEach(() => {
  browser = new Window({
    url: "https://example.org/docs/mcp.html?utm_source=guide",
    settings: {
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      disableIframePageLoading: true,
      navigation: { disableMainFrameNavigation: true },
    },
  });
  vi.useFakeTimers();
});
afterEach(async () => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await browser.happyDOM.abort();
});

describe("site tracker wiring", () => {
  const demo = { path: "/demo/?tab=accounts", page: "/demo" };
  async function boot(
    options: {
      owner?: boolean;
      gpc?: boolean;
      webdriver?: boolean;
      page?: string;
      path?: string;
      framed?: boolean;
    } = {},
  ) {
    if (options.path) {
      browser.history.replaceState(null, "", options.path);
    }
    if (options.framed) {
      Object.defineProperty(browser, "top", { value: {} });
    }
    const bodies: Blob[] = [];
    const sendBeacon = vi.fn((_url: string, body: Blob) => {
      bodies.push(body);
      return true;
    });
    browser.document.body.innerHTML =
      '<script data-telemetry-page></script><h2 id="intro">Intro</h2><a id="outbound" href="https://external.invalid/">Read more</a><input id="message"><button id="theme">Dark</button>';
    browser.document.querySelector("script")?.setAttribute("data-telemetry-page", options.page ?? "/docs/mcp.html");
    browser.document.addEventListener("click", (event) => event.preventDefault());
    vi.stubGlobal("fetch", vi.fn());
    if (options.owner) {
      browser.localStorage.setItem("openportfolio.owner", "1");
    }
    vi.stubGlobal("window", browser);
    vi.stubGlobal("document", browser.document);
    vi.stubGlobal("location", browser.location);
    vi.stubGlobal("navigator", {
      language: "en",
      userAgent: "Mozilla/5.0 Safari/605",
      webdriver: options.webdriver ?? false,
      globalPrivacyControl: options.gpc ?? false,
      sendBeacon,
    });
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => callback());
    const reached: Array<() => void> = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private callback: (entries: { isIntersecting: boolean; target: Element }[]) => void) {}
        observe(target: Element) {
          reached.push(() => this.callback([{ isIntersecting: true, target }]));
        }
      },
    );
    vi.resetModules();
    await import("../telemetry.js");
    return { bodies, sendBeacon, reached };
  }

  it.each([
    { owner: true },
    { gpc: true },
    { webdriver: true },
    demo,
    { ...demo, framed: true },
    { ...demo, page: "" },
    { path: "/demo/missing.js", page: "/" },
    { path: "/demo/index.html", page: "/docs/mcp.html" },
    { path: "/missing", page: "/" },
    { path: "/docs/missing", page: "/" },
    { framed: true },
  ])("opts out before storing identifiers for %j", async (options) => {
    const { sendBeacon } = await boot(options);
    vi.advanceTimersByTime(30_000);
    browser.dispatchEvent(new browser.Event("pagehide"));
    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(browser.sessionStorage.getItem("openportfolio.session")).toBeNull();
    expect(browser.localStorage.getItem("openportfolio.visitor")).toBeNull();
  });

  it("skips tracking when the top window is inaccessible", async () => {
    Object.defineProperty(browser, "top", {
      get() {
        throw new Error("Access denied");
      },
    });
    const { sendBeacon } = await boot(demo);
    browser.dispatchEvent(new browser.Event("pagehide"));
    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["/docs/mcp.html", "/docs/mcp", "/docs/mcp/"])("tracks the docs alias %s under one page ID", async (path) => {
    const { bodies } = await boot({ path });
    vi.advanceTimersByTime(15_000);
    expect(bodies).toHaveLength(1);
    expect(JSON.parse(await bodies[0].text()).articleId).toBe("/docs/mcp.html");
  });

  it("opts out on the owner=1 visit and preserves the rest of the URL", async () => {
    const { sendBeacon } = await boot({ path: "/docs/mcp.html?utm_source=guide&owner=1&tab=examples#intro" });
    browser.dispatchEvent(new browser.Event("pagehide"));
    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(browser.localStorage.getItem("openportfolio.owner")).toBe("1");
    expect(browser.location.href).toBe("https://example.org/docs/mcp.html?utm_source=guide&tab=examples#intro");
  });

  it("does not count the owner=1 visit even where storage refuses the marker", async () => {
    vi.spyOn(browser.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage disabled");
    });
    const { sendBeacon } = await boot({ path: "/?owner=1" });
    browser.dispatchEvent(new browser.Event("pagehide"));
    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(browser.location.href).toBe("https://example.org/");
  });

  it("clears the owner marker with owner=0 so later visits track again", async () => {
    await boot({ owner: true, path: "/docs/mcp.html?owner=0#intro" });
    browser.dispatchEvent(new browser.Event("pagehide"));
    expect(browser.localStorage.getItem("openportfolio.owner")).toBeNull();
    expect(browser.location.href).toBe("https://example.org/docs/mcp.html#intro");

    const { sendBeacon } = await boot();
    browser.dispatchEvent(new browser.Event("pagehide"));
    expect(sendBeacon).toHaveBeenCalledWith("/api/track", expect.any(Blob));
  });

  it("tracks docs engagement without input values or copied text", async () => {
    const { bodies, reached, sendBeacon } = await boot();
    const input = browser.document.querySelector("input");
    if (input) {
      input.value = "PRIVATE MESSAGE";
      input.click();
    }
    for (const id of ["outbound", "theme"]) {
      browser.document
        .getElementById(id)
        ?.dispatchEvent(new browser.MouseEvent("click", { bubbles: true, cancelable: true }));
    }
    for (const mark of reached) {
      mark();
    }
    const selectionText = browser.document.createElement("p");
    selectionText.textContent = "PRIVATE COPIED TEXT";
    browser.document.body.append(selectionText);
    const range = browser.document.createRange();
    range.selectNodeContents(selectionText);
    browser.getSelection().addRange(range);
    browser.document.dispatchEvent(new browser.Event("copy"));
    Object.defineProperty(browser, "scrollY", { value: 1000, configurable: true });
    Object.defineProperty(browser.document.documentElement, "scrollHeight", {
      value: 2000,
      configurable: true,
    });
    browser.dispatchEvent(new browser.Event("scroll"));
    vi.advanceTimersByTime(15_000);
    browser.dispatchEvent(new browser.Event("pagehide"));
    expect(sendBeacon).toHaveBeenCalledWith("/api/track", expect.any(Blob));
    expect(fetch).not.toHaveBeenCalled();
    expect(browser.document.cookie).toBe("");
    const batches = [];
    for (const body of bodies) {
      batches.push(JSON.parse(await body.text()));
    }
    const events: { type: string; value?: number; meta: { utm?: object } }[] = batches.flatMap((batch) => batch.events);
    expect(events.map((event) => event.type)).toEqual(
      expect.arrayContaining(["pageview", "section", "scroll", "outbound", "click", "copy", "exit"]),
    );
    expect(events.filter((event) => event.type === "outbound")).toHaveLength(1);
    expect(events.find((event) => event.type === "pageview")?.meta.utm).toEqual({ source: "guide" });
    expect(batches[0].articleId).toBe("/docs/mcp.html");
    expect(batches.at(-1).activeMs).toBe(15_000);
    expect(JSON.stringify(batches)).not.toContain("PRIVATE MESSAGE");
    expect(JSON.stringify(batches)).not.toContain("PRIVATE COPIED TEXT");
    expect(events.find((event) => event.type === "copy")?.value).toBe("PRIVATE COPIED TEXT".length);
    expect(browser.sessionStorage.getItem("openportfolio.session")).toBeTruthy();
    expect(browser.localStorage.getItem("openportfolio.visitor")).toBeTruthy();
    expect(batches[0].visitorId).toBe(browser.localStorage.getItem("openportfolio.visitor"));
    expect(batches[0].sessionId).toBe(browser.sessionStorage.getItem("openportfolio.session"));
  });
});
