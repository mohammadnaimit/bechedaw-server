import { GoogleGenAI, Type } from "@google/genai";
import { z } from "zod";
import env from "../../config/env.js";
import { Category } from "../category/category.model.js";
import { Listing } from "../listing/listing.model.js";
import { Review } from "../review/review.model.js";
import {
  buildSystemInstruction,
  type PromptCategory,
  type PromptListing,
} from "./ai.prompt.js";

/* ------------------------------------------------------------------ */
/* Types + errors                                                      */
/* ------------------------------------------------------------------ */

export type AssistantErrorCode =
  | "not_configured"
  | "timeout"
  | "busy"
  | "invalid_response"
  | "upstream";

/** Internal failure; the controller maps codes to safe client messages. */
export class AssistantError extends Error {
  code: AssistantErrorCode;

  constructor(code: AssistantErrorCode, message: string) {
    super(message);
    this.name = "AssistantError";
    this.code = code;
    Object.setPrototypeOf(this, AssistantError.prototype);
  }
}

export interface AssistantHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

/** Compact, public card returned to the chat UI for each recommendation. */
export interface AssistantListingCard {
  _id: string;
  title: string;
  price: number;
  condition: string;
  location: string;
  images: string[];
  status: string;
  isFeatured: boolean;
  categoryName: string;
}

export interface AssistantResult {
  reply: string;
  listings: AssistantListingCard[];
}

/* ------------------------------------------------------------------ */
/* Configuration                                                       */
/* ------------------------------------------------------------------ */

const MAX_RECOMMENDATIONS = 4;
const MAX_CONTEXT_LISTINGS = 60;
const DESCRIPTION_LIMIT = 400;
const GEMINI_TIMEOUT_MS = 25_000;

/** Structured output schema — Gemini returns { reply, listingIds }. */
const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    reply: {
      type: Type.STRING,
      description: "The answer shown to the shopper (plain text, concise).",
    },
    listingIds: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        "Ids copied exactly from AVAILABLE_LISTINGS that are recommended in reply (0-4 ids, [] if none).",
    },
  },
  required: ["reply", "listingIds"],
  propertyOrdering: ["reply", "listingIds"],
};

const modelReplySchema = z.object({
  reply: z.string().trim().min(1).max(6000),
  listingIds: z.array(z.string()).max(20).default([]),
});

/* ------------------------------------------------------------------ */
/* SDK client (lazy so the server can start without a key)            */
/* ------------------------------------------------------------------ */

let aiClient: GoogleGenAI | null = null;

function getClient(): GoogleGenAI {
  if (!env.GEMINI_API_KEY) {
    throw new AssistantError("not_configured", "GEMINI_API_KEY is not configured.");
  }
  if (!aiClient) aiClient = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  return aiClient;
}

/* ------------------------------------------------------------------ */
/* Safe platform data                                                  */
/* ------------------------------------------------------------------ */

interface CategoryLean {
  _id: unknown;
  name: string;
  description?: string;
}

interface ListingLean {
  _id: unknown;
  title: string;
  description?: string;
  price: number;
  condition: string;
  location: string;
  images?: string[];
  status: string;
  isFeatured?: boolean;
  views?: number;
  sellerId?: { _id?: unknown; name?: string; businessName?: string } | string | null;
  categoryId?: { _id?: unknown; name?: string } | string | null;
}

interface SellerRating {
  averageRating: number;
  totalReviews: number;
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Loads only public, safe-to-expose platform data:
 *  - active categories (name + description)
 *  - approved/active listings (public product fields + public seller name)
 *  - aggregated seller ratings
 * Never selects emails, phone numbers, addresses, tokens or NID documents.
 */
async function loadPlatformContext(): Promise<{
  promptCategories: PromptCategory[];
  promptListings: PromptListing[];
  listingDocs: ListingLean[];
}> {
  const [categoryDocs, listingDocs, ratingRows] = await Promise.all([
    Category.find({ isActive: true })
      .sort({ name: 1 })
      .select("name description")
      .lean() as unknown as Promise<CategoryLean[]>,
    Listing.find({ status: { $in: ["approved", "active"] } })
      .sort({ isFeatured: -1, views: -1, createdAt: -1 })
      .limit(MAX_CONTEXT_LISTINGS)
      .select(
        "title description price condition location images status isFeatured views sellerId categoryId",
      )
      .populate("sellerId", "name businessName")
      .populate("categoryId", "name")
      .lean() as unknown as Promise<ListingLean[]>,
    Review.aggregate<{ _id: unknown; averageRating: number; totalReviews: number }>([
      {
        $group: {
          _id: "$sellerId",
          averageRating: { $avg: "$rating" },
          totalReviews: { $sum: 1 },
        },
      },
    ]),
  ]);

  const ratings = new Map<string, SellerRating>(
    ratingRows.map((row) => [
      String(row._id),
      { averageRating: round2(row.averageRating), totalReviews: row.totalReviews },
    ]),
  );

  const promptCategories: PromptCategory[] = categoryDocs.map((category) => ({
    id: String(category._id),
    name: category.name,
    description: truncate(category.description ?? "", 160),
  }));

  const promptListings: PromptListing[] = listingDocs.map((listing) => {
    const category =
      listing.categoryId && typeof listing.categoryId === "object"
        ? listing.categoryId
        : null;
    const seller =
      listing.sellerId && typeof listing.sellerId === "object" ? listing.sellerId : null;
    const sellerId = seller?._id ? String(seller._id) : "";
    const rating = sellerId ? ratings.get(sellerId) : undefined;

    return {
      id: String(listing._id),
      title: listing.title,
      price: listing.price,
      currency: "BDT",
      category: category?.name ?? "Other",
      condition: listing.condition,
      location: listing.location,
      seller: seller?.businessName || seller?.name || "Verified seller",
      sellerRating: rating ? rating.averageRating : null,
      sellerReviews: rating ? rating.totalReviews : 0,
      views: listing.views ?? 0,
      featured: Boolean(listing.isFeatured),
      description: truncate(listing.description ?? "", DESCRIPTION_LIMIT),
    };
  });

  return { promptCategories, promptListings, listingDocs };
}

/**
 * Maps model-returned ids to real, currently available listings (cards).
 * Unknown ids are silently dropped, so the model can never surface a listing
 * that does not exist or is no longer available. Exported for unit tests.
 */
export function pickRecommendedListings(
  wantedIds: string[],
  listingDocs: ListingLean[],
): AssistantListingCard[] {
  const byId = new Map(listingDocs.map((listing) => [String(listing._id), listing]));
  const seen = new Set<string>();
  const cards: AssistantListingCard[] = [];

  for (const rawId of wantedIds) {
    const id = rawId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const listing = byId.get(id);
    if (!listing) continue; // unknown or no longer available — never return it

    const category =
      listing.categoryId && typeof listing.categoryId === "object"
        ? listing.categoryId
        : null;

    cards.push({
      _id: id,
      title: listing.title,
      price: listing.price,
      condition: listing.condition,
      location: listing.location,
      images: (listing.images ?? []).slice(0, 1),
      status: listing.status,
      isFeatured: Boolean(listing.isFeatured),
      categoryName: category?.name ?? "",
    });

    if (cards.length >= MAX_RECOMMENDATIONS) break;
  }

  return cards;
}

/* ------------------------------------------------------------------ */
/* Gemini call                                                         */
/* ------------------------------------------------------------------ */

function mapGeminiError(err: unknown): AssistantError {
  if (err instanceof AssistantError) return err;

  const rawMessage = err instanceof Error ? err.message : String(err);
  const safeMessage = env.GEMINI_API_KEY
    ? rawMessage.split(env.GEMINI_API_KEY).join("[redacted]")
    : rawMessage;
  console.error("Gemini generateContent failed:", safeMessage.slice(0, 600));

  const name = err instanceof Error ? err.name : "";
  if (name === "TimeoutError" || name === "AbortError") {
    return new AssistantError("timeout", "Gemini request timed out.");
  }
  if (/\b429\b|RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMessage)) {
    return new AssistantError("busy", "Gemini rate limit reached.");
  }
  return new AssistantError("upstream", "Gemini request failed.");
}

/**
 * Answers a shopper message with Gemini using live platform data.
 * The API key never leaves the server; only safe public fields are sent.
 */
export async function askBechedawAssistant(
  messages: AssistantHistoryMessage[],
): Promise<AssistantResult> {
  const client = getClient();
  const { promptCategories, promptListings, listingDocs } = await loadPlatformContext();
  const systemInstruction = buildSystemInstruction(promptCategories, promptListings);

  // Start the conversation at the first user message (Gemini requires it).
  const firstUser = messages.findIndex((message) => message.role === "user");
  const history = firstUser > 0 ? messages.slice(firstUser) : messages;

  const contents = history.map((message) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [{ text: message.content }],
  }));

  let text: string | undefined;
  try {
    const response = await client.models.generateContent({
      model: env.GEMINI_MODEL,
      contents,
      config: {
        systemInstruction,
        temperature: 0.4,
        maxOutputTokens: 2048,
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
        abortSignal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      },
    });
    text = response.text;
  } catch (err) {
    throw mapGeminiError(err);
  }

  // Parse the structured JSON reply.
  const raw = (text ?? "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  if (!raw) {
    throw new AssistantError("invalid_response", "Gemini returned an empty response.");
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new AssistantError("invalid_response", "Gemini returned malformed JSON.");
  }

  const parsed = modelReplySchema.safeParse(json);
  if (!parsed.success) {
    throw new AssistantError("invalid_response", "Gemini response did not match the schema.");
  }

  return {
    reply: parsed.data.reply,
    listings: pickRecommendedListings(parsed.data.listingIds, listingDocs),
  };
}
