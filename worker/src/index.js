/**
 * Lucky Draw API — Cloudflare Worker
 *
 * Required Worker secrets:
 *   APPS_SCRIPT_URL  Google Apps Script Web App /exec URL
 *
 * Required Worker variables:
 *   ALLOWED_ORIGIN  Exact public website origin, e.g. https://example.web.app
 *
 * Optional binding:
 *   API_RATE_LIMITER  Cloudflare Rate Limiting binding (see README notes)
 *
 * Browser compatibility:
 *   Existing pages send POST requests as text/plain;charset=UTF-8.
 *   This Worker intentionally continues to accept that content type.
 */

const ALLOWED_ACTIONS = new Set([
  "register",
  "recover",
  "drawNext",
  "markDraw",
  "drawStatus",
  "testLogging",
  "getDiagnostics"
]);

const ADMIN_ACTIONS = new Set([
  "drawNext",
  "markDraw",
  "drawStatus",
  "testLogging",
  "getDiagnostics"
]);

const MAX_BODY_BYTES = 20_000;
const UPSTREAM_TIMEOUT_MS = 30_000;
const MAX_NAME_LENGTH = 100;
const MAX_COURSE_LENGTH = 100;
const MAX_PIN_LENGTH = 128;

function jsonResponse(data, status, corsHeaders, requestId) {
  return new Response(JSON.stringify({
    ...data,
    requestId
  }), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=UTF-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function errorResponse(message, status, corsHeaders, requestId) {
  return jsonResponse({ success: false, message }, status, corsHeaders, requestId);
}

function getCorsHeaders(origin, allowedOrigin) {
  return {
    "Access-Control-Allow-Origin": origin || allowedOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function validateBody(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    typeof body.action !== "string" ||
    !ALLOWED_ACTIONS.has(body.action)
  ) {
    return "Invalid request action.";
  }

  if (body.action === "register") {
    const payload = body.payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return "Invalid registration payload.";
    }

    if (
      typeof payload.name !== "string" ||
      typeof payload.courseName !== "string" ||
      !payload.name.trim() ||
      !payload.courseName.trim() ||
      payload.name.trim().length > MAX_NAME_LENGTH ||
      payload.courseName.trim().length > MAX_COURSE_LENGTH
    ) {
      return "Please provide a valid name and course name.";
    }
  }

  if (body.action === "recover") {
    if (!body.payload || typeof body.payload !== "object" || Array.isArray(body.payload)) {
      return "Invalid recovery payload.";
    }
  }

  if (ADMIN_ACTIONS.has(body.action)) {
    if (
      typeof body.pin !== "string" ||
      !body.pin.trim() ||
      body.pin.length > MAX_PIN_LENGTH
    ) {
      return "Organiser authentication is required.";
    }
  }

  if (body.action === "markDraw") {
    if (
      !Number.isInteger(Number(body.drawRow)) ||
      Number(body.drawRow) < 2 ||
      !["Present", "Absent"].includes(body.result)
    ) {
      return "Invalid draw decision.";
    }
  }

  return null;
}

async function applyRateLimit(request, env) {
  // Optional Cloudflare Rate Limiting binding. Configure API_RATE_LIMITER
  // in the Worker settings/wrangler.toml to activate it.
  if (!env.API_RATE_LIMITER) return true;

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const result = await env.API_RATE_LIMITER.limit({ key: ip });
  return result.success;
}

export default {
  async fetch(request, env) {
    const requestId = crypto.randomUUID();
    const configuredOrigin = String(env.ALLOWED_ORIGIN || "").trim().replace(/\/+$/, "");

    if (!configuredOrigin) {
      return new Response("API is not configured.", { status: 500 });
    }

    let configuredUrl;
    try {
      configuredUrl = new URL(configuredOrigin);
      if (
        configuredUrl.protocol !== "https:" ||
        configuredUrl.origin !== configuredOrigin ||
        configuredUrl.pathname !== "/" ||
        configuredUrl.search ||
        configuredUrl.hash
      ) throw new Error("ALLOWED_ORIGIN must be an HTTPS origin without a path");
    } catch {
      return new Response("API origin configuration is invalid.", { status: 500 });
    }

    const originHeader = request.headers.get("Origin");
    const origin = originHeader ? originHeader.replace(/\/+$/, "") : "";

    // CORS is a browser boundary, not authentication. Direct HTTP clients
    // can forge Origin, so admin actions still require backend PIN checks.
    if (origin && origin !== configuredOrigin) {
      return new Response("Origin not allowed.", {
        status: 403,
        headers: { "Cache-Control": "no-store" }
      });
    }

    const corsHeaders = getCorsHeaders(origin, configuredOrigin);

    if (request.method === "OPTIONS") {
      if (!origin) {
        return new Response(null, { status: 400 });
      }
      return new Response(null, {
        status: 204,
        headers: corsHeaders
      });
    }

    if (request.method === "GET") {
      return jsonResponse({
        success: true,
        message: "Lucky Draw API is running."
      }, 200, corsHeaders, requestId);
    }

    if (request.method !== "POST") {
      return errorResponse("Method not allowed.", 405, corsHeaders, requestId);
    }

    if (!env.APPS_SCRIPT_URL) {
      console.error("Missing APPS_SCRIPT_URL. Request ID:", requestId);
      return errorResponse("The registration server is not configured.", 500, corsHeaders, requestId);
    }

    let upstreamUrl;
    try {
      upstreamUrl = new URL(env.APPS_SCRIPT_URL);
      if (upstreamUrl.protocol !== "https:" || upstreamUrl.hostname !== "script.google.com") {
        throw new Error("Unexpected Apps Script URL host");
      }
    } catch {
      console.error("Invalid APPS_SCRIPT_URL configuration. Request ID:", requestId);
      return errorResponse("The registration server configuration is invalid.", 500, corsHeaders, requestId);
    }

    const contentLength = Number(request.headers.get("Content-Length") || 0);
    if (contentLength > MAX_BODY_BYTES) {
      return errorResponse("Request is too large.", 413, corsHeaders, requestId);
    }

    let bodyText;
    try {
      bodyText = await request.text();
    } catch {
      return errorResponse("Could not read request body.", 400, corsHeaders, requestId);
    }

    if (!bodyText || new TextEncoder().encode(bodyText).byteLength > MAX_BODY_BYTES) {
      return errorResponse("Invalid request size.", 400, corsHeaders, requestId);
    }

    let body;
    try {
      body = JSON.parse(bodyText);
    } catch {
      return errorResponse("Invalid JSON request.", 400, corsHeaders, requestId);
    }

    const validationError = validateBody(body);
    if (validationError) {
      return errorResponse(validationError, 400, corsHeaders, requestId);
    }

    try {
      const allowed = await applyRateLimit(request, env);
      if (!allowed) {
        return errorResponse("Too many requests. Please wait and try again.", 429, corsHeaders, requestId);
      }
    } catch (error) {
      // Fail closed if a configured rate limiter is unavailable.
      console.error("Rate limiter error. Request ID:", requestId);
      return errorResponse("The API is temporarily unavailable. Please try again.", 503, corsHeaders, requestId);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort("Upstream timeout"), UPSTREAM_TIMEOUT_MS);

    try {
      const upstream = await fetch(upstreamUrl.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "Accept": "application/json"
        },
        body: bodyText,
        redirect: "follow",
        signal: controller.signal
      });

      const responseText = await upstream.text();

      let result;
      try {
        result = JSON.parse(responseText);
      } catch {
        console.error("Apps Script returned non-JSON. Request ID:", requestId, "Status:", upstream.status);
        return errorResponse("The registration server returned an invalid response.", 502, corsHeaders, requestId);
      }

      if (!upstream.ok) {
        console.error("Apps Script HTTP failure. Request ID:", requestId, "Status:", upstream.status);
        return errorResponse("The registration server could not complete the request.", 502, corsHeaders, requestId);
      }

      if (!result || typeof result !== "object" || Array.isArray(result)) {
        return errorResponse("The registration server returned an unexpected response.", 502, corsHeaders, requestId);
      }

      return jsonResponse(result, 200, corsHeaders, requestId);

    } catch (error) {
      const timedOut = error && (error.name === "AbortError" || String(error.message || "").includes("timeout"));
      console.error(
        timedOut ? "Apps Script request timed out. Request ID:" : "Apps Script network error. Request ID:",
        requestId
      );

      return errorResponse(
        timedOut
          ? "The registration server took too long to respond. Check your registration status before retrying."
          : "Could not contact the registration server. Check your registration status before retrying.",
        502,
        corsHeaders,
        requestId
      );
    } finally {
      clearTimeout(timeout);
    }
  }
};