// Turn each AI provider's error answer into one honest shape: what kind of problem it is, the provider's
// own words, and when to try again. Nothing is guessed: the exact message is always kept.
//   kind: "limited" (quota or rate limit), "busy" (overloaded or temporary server trouble),
//         "invalid" (key refused), "missing" (model not found or retired), "offline" (no connection),
//         "bad-request", "cutoff" (answer too long), "refused", "stopped", "local" (terminal tool problem), "other"

export class AIError extends Error {
  constructor(message, fields = {}) { super(message); Object.assign(this, { kind: "other", status: 0, code: "", providerMessage: "", retryAfter: null, daily: false, model: "", provider: "" }, fields); }
}

const secs = (v) => { if (v == null) return null; const m = String(v).match(/([\d.]+)\s*s?/); return m ? Math.ceil(parseFloat(m[1])) : null; };
const headerRetry = (headers) => { const v = headers?.get?.("retry-after") ?? headers?.["retry-after"]; return v == null ? null : /^\d+$/.test(String(v)) ? Number(v) : null; };

// Plain words for each kind; the provider's own message is shown next to these.
export function explain(e) {
  const wait = e.retryAfter ? ` Try again in about ${e.retryAfter} s.` : "";
  switch (e.kind) {
    case "limited": return e.daily ? "The daily free limit for this model is used up. It resets tomorrow; another model may still work." : `Too many requests for now (rate limit).${wait || " Wait a minute and try again."}`;
    case "busy": return `The AI service is overloaded right now. This is on the provider's side.${wait}`;
    case "invalid": return "The API key was refused. Check it on the AI page.";
    case "missing": return `The model “${e.model}” is not available to this key. Choose another model on the AI page.`;
    case "offline": return "No connection to the AI service. Check your internet connection.";
    case "cutoff": return "The answer was cut off because it was too long. Raise “Longest answer” on the AI page.";
    case "refused": return "The model declined this request.";
    case "stopped": return "Stopped.";
    case "local": return e.message;
    case "bad-request": return "The AI service refused the request as written.";
    default: return e.message;
  }
}

// Google Gemini: {error: {code, message, status, details: [QuotaFailure, RetryInfo, ...]}}
export function parseGemini(status, data, headers, model = "") {
  const err = data?.error || {};
  const details = err.details || [];
  const quota = details.find((d) => /QuotaFailure/.test(d["@type"] || ""));
  const retry = details.find((d) => /RetryInfo/.test(d["@type"] || ""));
  const quotaIds = (quota?.violations || []).map((v) => v.quotaId || v.quotaMetric || "").join(" ");
  const daily = /PerDay/i.test(quotaIds) || /\b(per day|daily)\b/i.test(err.message || "");
  const code = err.status || "";
  let kind = "other";
  if (status === 429 || code === "RESOURCE_EXHAUSTED") kind = "limited";
  else if (status === 503 || status === 500 || status === 502 || status === 504 || code === "UNAVAILABLE" || code === "INTERNAL") kind = "busy";
  else if (status === 401 || status === 403 || code === "PERMISSION_DENIED" || code === "UNAUTHENTICATED" || /API key not valid/i.test(err.message || "")) kind = "invalid";
  else if (status === 404 || code === "NOT_FOUND") kind = "missing";
  else if (status === 400) kind = "bad-request";
  // Google sometimes says the exact limit ("quotaValue"): keep it, so the app can show the real number
  const limit = Number((quota?.violations || []).map((v) => v.quotaValue).find((v) => Number(v) > 0)) || null;
  const e = new AIError("", { kind, status, code, providerMessage: err.message || `HTTP ${status}`, retryAfter: secs(retry?.retryDelay) ?? headerRetry(headers), daily, model, provider: "gemini", quotaIds, limit });
  e.message = explain(e);
  return e;
}

// Anthropic: {type: "error", error: {type, message}}; 529 = overloaded.
export function parseAnthropic(status, data, headers, model = "") {
  const t = data?.error?.type || data?.type || "";
  const kind = t === "rate_limit_error" || status === 429 ? "limited" : t === "overloaded_error" || status === 529 || status >= 500 ? "busy" : t === "authentication_error" || t === "permission_error" || status === 401 || status === 403 ? "invalid" : t === "not_found_error" || status === 404 ? "missing" : status === 400 ? "bad-request" : "other";
  const e = new AIError("", { kind, status, code: t, providerMessage: data?.error?.message || data?.message || `HTTP ${status}`, retryAfter: headerRetry(headers), model, provider: "anthropic" });
  e.message = explain(e);
  return e;
}

// OpenAI and OpenAI-style services: {error: {message, type, code}}
export function parseOpenAI(status, data, headers, model = "", provider = "openai") {
  const er = data?.error || {};
  const code = er.code || er.type || "";
  const kind = code === "insufficient_quota" ? "limited" : status === 429 || code === "rate_limit_exceeded" ? "limited" : status >= 500 ? "busy" : status === 401 || code === "invalid_api_key" ? "invalid" : status === 404 || code === "model_not_found" ? "missing" : status === 400 ? "bad-request" : "other";
  const e = new AIError("", { kind, status, code, providerMessage: er.message || data?.message || `HTTP ${status}`, retryAfter: headerRetry(headers), daily: code === "insufficient_quota", model, provider });
  e.message = explain(e);
  return e;
}

// A request that got no answer in time: "busy", so a course build tries the part again at the end.
export const TIMEOUT_SEC = 300;
export const timedOut = (provider = "") => new AIError(`No answer after ${TIMEOUT_SEC / 60} minutes. The AI service may be busy or the answer very long; it is tried again.`, { kind: "busy", timeout: true, provider, providerMessage: `no answer within ${TIMEOUT_SEC} s` });
// The caller's stop signal plus a time limit. timedOut() says whether the time limit fired.
export function withTimeout(signal, sec = TIMEOUT_SEC) {
  if (typeof AbortSignal === "undefined" || !AbortSignal.timeout) return { signal, timedOut: () => false };
  const t = AbortSignal.timeout(sec * 1000);
  const both = signal && AbortSignal.any ? AbortSignal.any([signal, t]) : signal || t;
  return { signal: both, timedOut: () => t.aborted && !signal?.aborted };
}
export function network(error, provider = "") {
  if (error?.name === "AbortError") return new AIError("Stopped.", { kind: "stopped", provider });
  const off = typeof navigator !== "undefined" && navigator.onLine === false;
  const e = new AIError("", { kind: "offline", providerMessage: off ? "This computer is offline." : String(error?.message || error), provider });
  e.message = off ? explain(e) : "Could not reach the AI service (no answer, or the browser blocked it). Check your connection, the address, or for Ollama that it allows this site.";
  return e;
}
// Should we wait and retry the same model?
export const retryable = (e, attempt) => (e.kind === "busy" && !e.timeout && attempt < 2) || (e.kind === "limited" && !e.daily && attempt < 1 && (e.retryAfter == null || e.retryAfter <= 30));
// Should we move to a fallback model?
export const switchable = (e) => e.kind === "busy" || e.kind === "missing" || e.kind === "limited";
