"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createTmdbImageProxyHandler, sanitizeTmdbImagePath } = require("../tmdbImageProxy");

function createMockRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: null,
    set(key, value) {
      headers[String(key).toLowerCase()] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    },
  };
}

test("sanitizeTmdbImagePath accepts bounded TMDB image paths and downscales original to w1280", () => {
  assert.equal(sanitizeTmdbImagePath("/w500/abcDEF_123-4.jpg"), "/w500/abcDEF_123-4.jpg");
  assert.equal(sanitizeTmdbImagePath("/original/heroBackdrop123.png"), "/w1280/heroBackdrop123.png");
  assert.equal(sanitizeTmdbImagePath("/w185/logo_99.webp"), "/w185/logo_99.webp");
  assert.equal(sanitizeTmdbImagePath("/h632/portrait_1.jpg"), "/h632/portrait_1.jpg");

  for (const bad of [
    "",
    "/../secret.jpg",
    "/w500/../../etc/passwd.jpg",
    "/w9999/poster.jpg",
    "/w500/xss.svg",
    "/w500/poster.jpg?foo=1",
    "https://evil.example/poster.jpg",
    "/w500/a.jpg",
  ]) {
    assert.equal(sanitizeTmdbImagePath(bad), null, `Must reject: ${bad}`);
  }
});

test("tmdbImageProxy serves cached raster images and rejects disallowed origins or non-images", async () => {
  const fetched = [];
  const sampleBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]).buffer;
  const handler = createTmdbImageProxyHandler({
    fetchImpl: async (url, init) => {
      fetched.push({ url, init });
      if (url.includes("missing")) {
        return { ok: false, status: 404, headers: new Headers() };
      }
      if (url.includes("badtype")) {
        return { ok: true, status: 200, headers: new Headers({ "content-type": "text/html" }), arrayBuffer: async () => sampleBytes };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "image/jpeg; charset=binary", "content-length": "4" }),
        arrayBuffer: async () => sampleBytes,
      };
    },
  });

  // Valid request without Origin (plain <img>) with original -> w1280 downscale
  const resOk = createMockRes();
  await handler({ method: "GET", headers: {}, query: { path: "/original/poster1234.jpg" } }, resOk);
  assert.equal(resOk.statusCode, 200);
  assert.equal(fetched[0].url, "https://image.tmdb.org/t/p/w1280/poster1234.jpg");
  assert.equal(fetched[0].init.redirect, "error");
  assert.equal(resOk.headers["content-type"], "image/jpeg");
  assert.equal(resOk.headers["cache-control"], "public, max-age=604800, immutable");
  assert.equal(resOk.headers["cross-origin-resource-policy"], "cross-origin");
  assert.equal(Buffer.isBuffer(resOk.body), true);
  assert.equal(resOk.body.byteLength, 4);

  // Disallowed third-party Origin rejected
  const resCors = createMockRes();
  await handler({ method: "GET", headers: { origin: "https://evil.example" }, query: { path: "/w500/poster1234.jpg" } }, resCors);
  assert.equal(resCors.statusCode, 403);

  // Upstream 404 propagated cleanly
  const res404 = createMockRes();
  await handler({ method: "GET", headers: {}, query: { path: "/w500/missing1234.jpg" } }, res404);
  assert.equal(res404.statusCode, 404);

  // Non-image upstream content-type rejected
  const resBad = createMockRes();
  await handler({ method: "GET", headers: {}, query: { path: "/w500/badtype1234.jpg" } }, resBad);
  assert.equal(resBad.statusCode, 502);
});
