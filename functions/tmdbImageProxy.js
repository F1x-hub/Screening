"use strict";

const TMDB_IMAGE_ORIGIN = "https://image.tmdb.org";
const ALLOWED_SIZES = new Set([
  "w92",
  "w154",
  "w185",
  "w300",
  "w342",
  "w500",
  "w780",
  "w1280",
  "h632",
  "original",
]);
const PATH_PATTERN = /^\/([a-z0-9]+)\/([A-Za-z0-9_-]{4,128}\.(?:jpg|jpeg|png|webp))$/i;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const CACHE_CONTROL_VALUE = "public, max-age=604800, immutable";
const DEFAULT_TIMEOUT_MS = 10000;

/**
 * Validates and normalizes a TMDB image path (`/w500/abc.jpg`).
 * Rewrites `original` to `w1280` to keep egress bounded.
 * @param {string} rawPath
 * @returns {string|null}
 */
function sanitizeTmdbImagePath(rawPath) {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.length > 200) return null;
  const match = PATH_PATTERN.exec(trimmed);
  if (!match) return null;
  const rawSize = match[1].toLowerCase();
  if (!ALLOWED_SIZES.has(rawSize)) return null;
  const normalizedSize = rawSize === "original" ? "w1280" : rawSize;
  const filename = match[2];
  return `/${normalizedSize}/${filename}`;
}

function setImageCors(req, res) {
  const origin = req.headers?.origin;
  if (!origin) {
    res.set("Cross-Origin-Resource-Policy", "cross-origin");
    return true;
  }
  if (origin.startsWith("chrome-extension://") || origin.startsWith("http://localhost")) {
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Vary", "Origin");
    res.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.set("Cross-Origin-Resource-Policy", "cross-origin");
    return true;
  }
  return false;
}

function createTmdbImageProxyHandler({
  fetchImpl = (...args) => fetch(...args),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBytes = MAX_IMAGE_BYTES,
  logger = console,
} = {}) {
  return async (req, res) => {
    if (!setImageCors(req, res)) {
      res.status(403).json({ error: "Origin is not allowed" });
      return;
    }

    if (req.method === "OPTIONS") {
      res.status(204).send("");
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.status(405).json({ error: "Only GET and HEAD requests are supported" });
      return;
    }

    const rawPath = typeof req.query?.path === "string"
      ? req.query.path
      : (typeof req.path === "string" ? req.path : "");
    const safePath = sanitizeTmdbImagePath(rawPath);
    if (!safePath) {
      res.status(400).json({ error: "Invalid TMDB image path" });
      return;
    }

    const upstreamUrl = `${TMDB_IMAGE_ORIGIN}/t/p${safePath}`;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      const upstream = await fetchImpl(upstreamUrl, {
        method: req.method,
        redirect: "error",
        headers: {
          Accept: "image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8",
        },
        ...(controller ? { signal: controller.signal } : {}),
      });

      if (!upstream.ok) {
        const status = upstream.status === 404 ? 404 : 502;
        res.set("Cache-Control", status === 404 ? "public, max-age=3600" : "no-store");
        res.status(status).json({ error: `Upstream image status ${upstream.status}` });
        return;
      }

      const contentType = String(upstream.headers?.get?.("content-type") || "").split(";")[0].trim().toLowerCase();
      if (!contentType.startsWith("image/") || contentType.includes("svg")) {
        res.status(502).json({ error: "Upstream did not return a raster image" });
        return;
      }

      const contentLengthHeader = Number(upstream.headers?.get?.("content-length"));
      if (Number.isFinite(contentLengthHeader) && contentLengthHeader > maxBytes) {
        res.status(413).json({ error: "Image exceeds maximum allowed size" });
        return;
      }

      res.set("Content-Type", contentType);
      res.set("Cache-Control", CACHE_CONTROL_VALUE);
      res.set("X-Content-Type-Options", "nosniff");

      if (req.method === "HEAD") {
        if (Number.isFinite(contentLengthHeader) && contentLengthHeader >= 0) {
          res.set("Content-Length", String(contentLengthHeader));
        }
        res.status(200).send("");
        return;
      }

      const arrayBuffer = await upstream.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (buffer.byteLength > maxBytes) {
        res.status(413).json({ error: "Image exceeds maximum allowed size" });
        return;
      }

      res.set("Content-Length", String(buffer.byteLength));
      res.status(200).send(buffer);
    } catch (error) {
      const status = error?.name === "AbortError" ? 504 : 502;
      logger.warn?.("[tmdbImageProxy] Upstream image fetch failed", {
        path: safePath,
        code: error?.code || error?.name || null,
      });
      res.set("Cache-Control", "no-store");
      res.status(status).json({ error: "TMDB image upstream failed" });
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}

module.exports = {
  createTmdbImageProxyHandler,
  sanitizeTmdbImagePath,
};
