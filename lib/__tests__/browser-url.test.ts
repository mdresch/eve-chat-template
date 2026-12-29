import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  detectFrameBlockedHeaders,
  extractHtmlSnapshotExcerpt,
  getExternalIframeSandbox,
  isBlockedSsrfIp,
  isLocalPreviewUrl,
  navigateBrowserHistory,
  pushBrowserHistory,
  validateBrowserUrl,
} from "../canvas/browser-url.ts";
import { createDefaultArtifactContent } from "../canvas/types.ts";

describe("lib/canvas/browser-url", () => {
  test("validates safe URLs, normalizes bare domains, and blocks unsafe schemes", () => {
    assert.deepEqual(validateBrowserUrl("example.com"), {
      ok: true,
      url: "https://example.com/",
    });
    assert.equal(validateBrowserUrl("http://localhost:3000").ok, false);
    assert.deepEqual(
      validateBrowserUrl("http://localhost:3000", { allowLocalPreview: true }),
      { ok: true, url: "http://localhost:3000/" },
    );
    assert.equal(validateBrowserUrl("javascript:alert(1)").ok, false);
    assert.equal(validateBrowserUrl("data:text/html,hi").ok, false);
    assert.equal(validateBrowserUrl("file:///etc/passwd").ok, false);
    assert.equal(validateBrowserUrl("http://example.com").ok, false);
  });

  test("isBlockedSsrfIp blocks private, loopback, link-local, metadata, and IPv4-mapped IPv6", () => {
    assert.equal(isBlockedSsrfIp("127.0.0.1"), true);
    assert.equal(isBlockedSsrfIp("10.0.0.5"), true);
    assert.equal(isBlockedSsrfIp("172.16.0.1"), true);
    assert.equal(isBlockedSsrfIp("192.168.1.1"), true);
    assert.equal(isBlockedSsrfIp("169.254.169.254"), true);
    assert.equal(isBlockedSsrfIp("::1"), true);
    assert.equal(isBlockedSsrfIp("::ffff:169.254.169.254"), true);
    assert.equal(isBlockedSsrfIp("fc00::1"), true);
    assert.equal(isBlockedSsrfIp("fe80::1"), true);

    assert.equal(isBlockedSsrfIp("93.184.216.34"), false);
    assert.equal(isBlockedSsrfIp("1.1.1.1"), false);
    assert.equal(isBlockedSsrfIp("2606:2800:220:1:248:1893:25c8:1946"), false);
  });

  test("navigates browser history forward, back, and truncates forward stack on push", () => {
    const initial = createDefaultArtifactContent("browser", "Web");
    if (initial.kind !== "browser") throw new Error("expected browser");

    const step1 = pushBrowserHistory(initial, "https://one.example/");
    const step2 = pushBrowserHistory(step1, "https://two.example/");
    const back = navigateBrowserHistory(step2, -1);
    assert.equal(back.url, "https://one.example/");
    assert.equal(back.historyIndex, 0);

    const branched = pushBrowserHistory(back, "https://three.example/");
    assert.deepEqual(branched.history, [
      "https://one.example/",
      "https://three.example/",
    ]);
    assert.equal(branched.historyIndex, 1);
  });

  test("extracts snapshot excerpt and detects frame-blocking headers", () => {
    const html = `
      <html>
        <head><title>Hello &amp; World</title><script>evil()</script></head>
        <body>
          <h1>Heading</h1>
          <p>Readable paragraph with <a href="https://docs.example.com/guide">Docs</a>.</p>
          <ul><li>Item one</li></ul>
        </body>
      </html>
    `;
    const excerpt = extractHtmlSnapshotExcerpt(html, "https://example.com/");
    assert.equal(excerpt.title, "Hello & World");
    assert.ok(excerpt.excerptMarkdown.includes("# Heading"));
    assert.ok(excerpt.excerptMarkdown.includes("Readable paragraph"));
    assert.ok(!excerpt.excerptMarkdown.includes("evil()"));
    assert.equal(excerpt.links[0]?.href, "https://docs.example.com/guide");

    assert.equal(
      detectFrameBlockedHeaders(new Headers({ "x-frame-options": "DENY" })),
      true,
    );
    assert.equal(
      detectFrameBlockedHeaders(
        new Headers({ "content-security-policy": "frame-ancestors 'none'" }),
      ),
      true,
    );
    assert.equal(
      detectFrameBlockedHeaders(
        new Headers({
          "content-security-policy":
            "frame-ancestors 'self' https://*.salesforce.com",
        }),
      ),
      true,
    );
    assert.equal(
      detectFrameBlockedHeaders(
        new Headers({ "content-security-policy": "frame-ancestors *" }),
      ),
      false,
    );
    assert.equal(
      detectFrameBlockedHeaders(
        new Headers({ "x-frame-options": "ALLOW-FROM https://example.com" }),
      ),
      true,
    );
    assert.equal(detectFrameBlockedHeaders(new Headers({})), false);

    assert.equal(isLocalPreviewUrl("http://localhost:3000/test"), true);
    assert.equal(isLocalPreviewUrl("http://127.0.0.1:8080"), true);
    assert.equal(isLocalPreviewUrl("https://www.salesforce.com/"), false);
  });

  test("getExternalIframeSandbox enables allow-same-origin only for cross-origin URLs", () => {
    assert.ok(
      getExternalIframeSandbox(
        "https://www.microsoft.com/",
        "http://localhost:3000",
      ).includes("allow-same-origin"),
    );
    assert.ok(
      !getExternalIframeSandbox(
        "http://localhost:3000/chat/1",
        "http://localhost:3000",
      ).includes("allow-same-origin"),
    );
  });

  test("extractHtmlSnapshotExcerpt prioritizes main content over nav/header/footer chrome", () => {
    const html = `
      <html>
        <head><title>Corp</title><template><p>Hidden template</p></template></head>
        <body>
          <header><nav><li>Mega menu link</li><li>Second nav link</li></nav></header>
          <main>
            <h1>Welcome to Corp</h1>
            <p>This is the primary body content describing the flagship products, cloud services, and enterprise solutions available today.</p>
            <p>Additional details about availability and pricing.</p>
            <p>Duplicate line</p>
            <p>Duplicate line</p>
            <a href="https://corp.example.com/learn">Learn more</a>
          </main>
          <footer><p>Copyright notice</p></footer>
        </body>
      </html>
    `;
    const excerpt = extractHtmlSnapshotExcerpt(html, "https://corp.example.com/");
    assert.ok(excerpt.excerptMarkdown.includes("# Welcome to Corp"));
    assert.ok(excerpt.excerptMarkdown.includes("primary body content"));
    assert.ok(!excerpt.excerptMarkdown.includes("Mega menu link"));
    assert.ok(!excerpt.excerptMarkdown.includes("Copyright notice"));
    assert.ok(!excerpt.excerptMarkdown.includes("Hidden template"));
    assert.equal(
      excerpt.excerptMarkdown.match(/Duplicate line/g)?.length,
      1,
    );
    assert.equal(excerpt.links[0]?.href, "https://corp.example.com/learn");
  });
});
