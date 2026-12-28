// DeepSeek over the provider key pool ("deepseek"): shared by the admin's AI judge
// (identityAiJudge.js) and the news digests (newsDigest.js).

const DEEPSEEK_API_URL = "https://api.deepseek.com";
const DEFAULT_MODEL = "deepseek-flash";

function createAiError(code, message, statusCode = 400) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

/**
 * `call(path, init)` tries the active keys in turn and resolves to the parsed answer; a
 * rejected or unpaid key is parked by the pool.
 */
function createDeepseekClient({ keyPool, fetchImpl = (...args) => fetch(...args), timeoutMs }) {
  if (!keyPool || typeof keyPool.getActiveKeys !== "function") {
    throw new Error("DeepSeek key pool is not configured");
  }
  return async function call(path, init) {
    const { keys } = await keyPool.getActiveKeys();
    if (!keys.length) {
      throw createAiError("AI_KEY_MISSING", "No active DeepSeek key", 409);
    }
    let lastError = null;
    for (const key of keys) {
      let response;
      try {
        response = await fetchImpl(`${DEEPSEEK_API_URL}${path}`, {
          ...init,
          headers: {
            Accept: "application/json",
            ...(init.body ? { "Content-Type": "application/json" } : {}),
            Authorization: `Bearer ${key.value}`,
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        lastError = createAiError(
          error?.name === "TimeoutError" ? "AI_TIMEOUT" : "AI_UNAVAILABLE",
          error?.name === "TimeoutError" ? "DeepSeek did not answer in time" : "DeepSeek is unavailable",
          502
        );
        continue;
      }
      if (response.status === 401 || response.status === 402 || response.status === 403) {
        keyPool.reportOutcome?.({ keyId: key.keyId, outcome: "rejected" });
        lastError = createAiError(
          response.status === 402 ? "AI_BALANCE_EMPTY" : "AI_KEY_REJECTED",
          response.status === 402 ? "DeepSeek balance is empty" : "DeepSeek rejected the key",
          402
        );
        continue;
      }
      if (response.status === 429) {
        throw createAiError("AI_RATE_LIMITED", "DeepSeek rate limit reached", 429);
      }
      if (!response.ok) {
        lastError = createAiError("AI_UNAVAILABLE", `DeepSeek answered ${response.status}`, 502);
        continue;
      }
      let payload;
      try {
        payload = await response.json();
      } catch {
        lastError = createAiError("AI_UNAVAILABLE", "DeepSeek answered with invalid JSON", 502);
        continue;
      }
      keyPool.reportOutcome?.({ keyId: key.keyId, outcome: "success" });
      return payload;
    }
    throw lastError || createAiError("AI_UNAVAILABLE", "DeepSeek is unavailable", 502);
  };
}

module.exports = { DEFAULT_MODEL, createAiError, createDeepseekClient };
