import type { Request, Response } from "express";
import { z } from "zod";
import { ApiError } from "../../lib/ApiError.js";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { askBechedawAssistant, AssistantError } from "./ai.service.js";

/* ------------------------------------------------------------------ */
/* Request validation                                                  */
/* ------------------------------------------------------------------ */

const chatSchema = z
  .object({
    messages: z
      .array(
        z.object({
          role: z.enum(["user", "assistant"]),
          content: z
            .string()
            .trim()
            .min(1, "Message cannot be empty.")
            .max(1200, "Message is too long (maximum 1200 characters)."),
        }),
      )
      .min(1, "Send a message to get started.")
      .max(12, "This conversation is too long — start a new chat."),
  })
  .refine((data) => data.messages[data.messages.length - 1]?.role === "user", {
    message: "The last message must be from the user.",
  })
  .refine(
    (data) => data.messages.reduce((total, message) => total + message.content.length, 0) <= 6000,
    { message: "This conversation is too long — start a new chat." },
  );

/* ------------------------------------------------------------------ */
/* Lightweight in-memory rate limit (protects the Gemini quota)        */
/* ------------------------------------------------------------------ */

const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX = 20;
const rateHits = new Map<string, number[]>();

function checkRateLimit(key: string): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const now = Date.now();
  const recent = (rateHits.get(key) ?? []).filter((time) => now - time < RATE_LIMIT_WINDOW_MS);

  if (recent.length >= RATE_LIMIT_MAX) {
    rateHits.set(key, recent);
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((recent[0] + RATE_LIMIT_WINDOW_MS - now) / 1000)),
    };
  }

  recent.push(now);
  rateHits.set(key, recent);

  // Opportunistic cleanup so the map cannot grow without bound.
  if (rateHits.size > 2000) {
    for (const [hitsKey, timestamps] of rateHits) {
      if (!timestamps.some((time) => now - time < RATE_LIMIT_WINDOW_MS)) {
        rateHits.delete(hitsKey);
      }
    }
  }

  return { allowed: true };
}

/* ------------------------------------------------------------------ */
/* Error mapping — never leak provider details or secrets to clients   */
/* ------------------------------------------------------------------ */

function toApiError(err: AssistantError): ApiError {
  switch (err.code) {
    case "not_configured":
      return new ApiError(503, "The AI assistant is not configured yet. Please try again later.");
    case "timeout":
      return new ApiError(504, "The assistant took too long to respond. Please try again.");
    case "busy":
      return new ApiError(503, "The assistant is busy right now. Please try again in a moment.");
    case "invalid_response":
      return new ApiError(
        502,
        "The assistant returned an incomplete answer. Please try rephrasing your question.",
      );
    default:
      return new ApiError(502, "The assistant could not answer right now. Please try again.");
  }
}

/* ------------------------------------------------------------------ */
/* POST /api/ai/chat                                                   */
/* ------------------------------------------------------------------ */

/**
 * Challenge 1 — Bechedaw Assistant chat endpoint.
 * Accepts the recent conversation history, calls Gemini server-side with
 * live platform data and returns { reply, listings } where `listings` are
 * verified, currently available listings from the database.
 */
export const chat = asyncHandler(async (req: Request, res: Response) => {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    throw ApiError.badRequest(parsed.error.issues[0]?.message ?? "Invalid chat request.");
  }

  const limit = checkRateLimit(req.ip ?? "unknown");
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfterSec));
    throw new ApiError(
      429,
      "You're sending messages too quickly. Please wait a moment and try again.",
    );
  }

  try {
    const result = await askBechedawAssistant(parsed.data.messages);
    res.json({ success: true, reply: result.reply, listings: result.listings });
  } catch (err) {
    if (err instanceof AssistantError) throw toApiError(err);
    console.error("AI assistant error:", err);
    throw new ApiError(502, "The assistant could not answer right now. Please try again.");
  }
});
