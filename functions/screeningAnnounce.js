const BOT_URL = "https://movie-preview-bot.vercel.app/api/schedule";
const PING_TIMEOUT_MS = 8000;
const SEND_TIMEOUT_MS = 40000; // the bot uploads the poster to Telegram before it answers

function fail(statusCode, code, message) {
  return Object.assign(new Error(message), { statusCode, code });
}

/**
 * Passes the announcement of a screening on to the Telegram bot. Only an administrator may send one, and
 * the bot's secret stays in Secret Manager: the extension never sees it.
 * GET answers whether the bot is there, POST sends { movie, scheduledAt, rawDateStr, stampImage? }.
 */
function createScreeningAnnounceHandler({
  getBotSecret,
  verifyAdminRequest,
  setCors,
  fetchImpl = (...args) => fetch(...args),
  logger = console,
} = {}) {
  if ([getBotSecret, verifyAdminRequest, setCors].some((part) => typeof part !== "function")) {
    throw new Error("Screening announcement dependencies are not configured");
  }

  async function askBot(options, timeoutMs) {
    try {
      return await fetchImpl(BOT_URL, { ...options, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      logger.error?.("[screeningAnnounce] The bot did not answer", { code: error?.name || null });
      throw fail(502, "BOT_UNAVAILABLE", "The bot did not answer");
    }
  }

  async function announce(body) {
    const { movie, scheduledAt, rawDateStr, stampImage } = body || {};
    if (!movie?.name || !Number.isFinite(scheduledAt)) throw fail(400, "INVALID_ANNOUNCEMENT", "A film and its time are required");

    const response = await askBot({
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getBotSecret()}` },
      body: JSON.stringify({ movie, scheduledAt, rawDateStr, ...(stampImage ? { stampImage } : {}) }),
    }, SEND_TIMEOUT_MS);
    if (response.ok) return;
    logger.error?.("[screeningAnnounce] The bot refused", { status: response.status });
    if (response.status === 401) throw fail(502, "BOT_SECRET_REJECTED", "The bot does not know this secret");
    const answer = await response.json().catch(() => null);
    throw fail(502, "BOT_REFUSED", typeof answer?.error === "string" ? answer.error : "The bot refused the announcement");
  }

  return async (req, res) => {
    if (!setCors(req, res)) {
      res.status(403).json({ error: { code: "ORIGIN_DENIED", message: "Origin is not allowed" } });
      return;
    }
    if (req.method === "OPTIONS") {
      res.status(204).send("");
      return;
    }
    try {
      if (req.method !== "GET" && req.method !== "POST") throw fail(405, "METHOD_NOT_ALLOWED", "Only GET and POST are supported");
      await verifyAdminRequest(req);
      if (!getBotSecret()) throw fail(503, "NOT_CONFIGURED", "The bot's secret is not set");
      if (req.method === "POST") await announce(req.body);
      else if (!(await askBot({ method: "GET" }, PING_TIMEOUT_MS)).ok) throw fail(502, "BOT_UNAVAILABLE", "The bot did not answer");
      res.set("Cache-Control", "no-store");
      res.status(200).json({ data: { ok: true } });
    } catch (error) {
      const known = Number.isInteger(error?.statusCode);
      const code = error?.statusCode === 401 ? "AUTH_REQUIRED" : error?.statusCode === 403 ? "ADMIN_REQUIRED" : error?.code;
      if (!known) logger.error?.("[screeningAnnounce] Failed", { code: error?.code || error?.name || null });
      res.status(known ? error.statusCode : 500).json({
        error: { code: known ? code : "ANNOUNCE_FAILED", message: known ? error.message : "The announcement failed" },
      });
    }
  };
}

module.exports = { createScreeningAnnounceHandler };
