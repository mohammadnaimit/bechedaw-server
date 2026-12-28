import type { Request, Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { ApiError } from "../../lib/ApiError.js";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { emailUser } from "../../lib/email.js";
import { Notification } from "../notification/notification.model.js";
import { Order } from "../order/order.model.js";
import { Category } from "../category/category.model.js";
import { Listing, LISTING_CONDITIONS, LISTING_STATUSES } from "./listing.model.js";

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

const listingInput = z.object({
  title: z.string().trim().min(5, "Title must be at least 5 characters.").max(140),
  description: z.string().trim().min(20, "Description must be at least 20 characters.").max(4000),
  images: z
    .array(z.string().trim().min(1).max(500))
    .min(1, "At least one image is required.")
    .max(8, "You can upload at most 8 images."),
  price: z
    .number({ invalid_type_error: "Price must be a number." })
    .positive("Price must be greater than 0.")
    .max(100_000_000, "Price looks unrealistic."),
  categoryId: z.string().regex(/^[0-9a-f]{24}$/, "Invalid category."),
  condition: z.enum(LISTING_CONDITIONS, {
    errorMap: () => ({ message: "Condition must be new, like-new, used or refurbished." }),
  }),
  location: z.string().trim().min(2, "Location is required.").max(120),
});

const objectId = (value: string, message = "Not found.") => {
  if (!Types.ObjectId.isValid(value)) throw ApiError.notFound(message);
  return value;
};

/** Escapes user input before it goes into a $regex (prevents ReDoS/injection). */
function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* ------------------------------------------------------------------ */
/* Public marketplace                                                  */
/* ------------------------------------------------------------------ */

/**
 * GET /api/listings — Challenge 2: server-side search, filtering, sorting
 * and pagination over MongoDB query operators.
 *
 * Query params:
 *   q          search title + description
 *   categoryId filter by category
 *   minPrice / maxPrice   price range
 *   condition  one of new | like-new | used | refurbished
 *   location   partial match (case-insensitive)
 *   sort       newest | price_asc | price_desc | popular
 *   page / limit          pagination (default 12 per page)
 *   status     admin-only: override the visible status filter
 */
export const getListings = asyncHandler(async (req: Request, res: Response) => {
  const isAdmin = req.user?.role === "admin";

  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const categoryId = typeof req.query.categoryId === "string" ? req.query.categoryId.trim() : "";
  const condition = typeof req.query.condition === "string" ? req.query.condition.trim() : "";
  const location = typeof req.query.location === "string" ? req.query.location.trim() : "";
  const sortParam = typeof req.query.sort === "string" ? req.query.sort : "newest";
  const statusParam = typeof req.query.status === "string" ? req.query.status.trim() : "";

  const minPrice = req.query.minPrice !== undefined ? Number(req.query.minPrice) : undefined;
  const maxPrice = req.query.maxPrice !== undefined ? Number(req.query.maxPrice) : undefined;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 12));

  if (minPrice !== undefined && Number.isNaN(minPrice)) throw ApiError.badRequest("minPrice must be a number.");
  if (maxPrice !== undefined && Number.isNaN(maxPrice)) throw ApiError.badRequest("maxPrice must be a number.");

  const filter: Record<string, unknown> = {};

  // Visibility: visitors only ever see approved/active listings.
  if (isAdmin && statusParam) {
    if (statusParam === "all") {
      // no status filter — admin wants every listing
    } else if (LISTING_STATUSES.includes(statusParam as (typeof LISTING_STATUSES)[number])) {
      filter.status = statusParam;
    } else {
      throw ApiError.badRequest("Invalid status filter.");
    }
  } else {
    filter.status = { $in: ["approved", "active"] };
  }

  if (q) {
    const regex = new RegExp(escapeRegex(q), "i");
    filter.$or = [{ title: regex }, { description: regex }];
  }
  if (categoryId) {
    filter.categoryId = objectId(categoryId, "Category not found.");
  }
  if (condition) {
    if (!LISTING_CONDITIONS.includes(condition as (typeof LISTING_CONDITIONS)[number])) {
      throw ApiError.badRequest("Invalid condition filter.");
    }
    filter.condition = condition;
  }
  if (location) filter.location = { $regex: escapeRegex(location), $options: "i" };
  if (minPrice !== undefined || maxPrice !== undefined) {
    filter.price = {};
    if (minPrice !== undefined) (filter.price as Record<string, number>).$gte = minPrice;
    if (maxPrice !== undefined) (filter.price as Record<string, number>).$lte = maxPrice;
  }

  const sort: Record<string, 1 | -1> =
    sortParam === "price_asc"
      ? { price: 1 }
      : sortParam === "price_desc"
        ? { price: -1 }
        : sortParam === "popular"
          ? { views: -1, createdAt: -1 }
          : { createdAt: -1 }; // newest (default)

  const [items, total] = await Promise.all([
    Listing.find(filter)
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("categoryId", "name image")
      .populate("sellerId", "name image businessName address")
      .lean(),
    Listing.countDocuments(filter),
  ]);

  res.json({
    success: true,
    listings: items,
    pagination: {
      total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit)),
    },
  });
});

/** GET /api/listings/featured — dynamic home-page section. */
export const getFeaturedListings = asyncHandler(async (req: Request, res: Response) => {
  const limit = Math.min(24, Math.max(1, Number(req.query.limit) || 8));

  const listings = await Listing.find({ status: { $in: ["approved", "active"] }, isFeatured: true })
    .sort({ views: -1, createdAt: -1 })
    .limit(limit)
    .populate("categoryId", "name image")
    .populate("sellerId", "name image businessName address")
    .lean();

  res.json({ success: true, listings });
});

/** GET /api/listings/mine — the signed-in seller's own listings. */
export const getMyListings = asyncHandler(async (req: Request, res: Response) => {
  const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
  const filter: Record<string, unknown> = { sellerId: req.user!.id };

  if (status) {
    if (!LISTING_STATUSES.includes(status as (typeof LISTING_STATUSES)[number])) {
      throw ApiError.badRequest("Invalid status filter.");
    }
    filter.status = status;
  }

  const listings = await Listing.find(filter)
    .sort({ createdAt: -1 })
    .populate("categoryId", "name")
    .lean();

  res.json({ success: true, listings });
});

/**
 * GET /api/listings/:id — public detail page.
 * Increments the view counter (used by the "popular" sort).
 */
export const getListing = asyncHandler(async (req: Request, res: Response) => {
  const id = objectId(req.params.id, "Listing not found.");

  const listing = await Listing.findById(id)
    .populate("categoryId", "name image description")
    .populate("sellerId", "name image businessName businessDescription address sellerStatus createdAt")
    .lean();

  if (!listing) throw ApiError.notFound("Listing not found.");

  const visible = ["approved", "active", "sold"].includes(listing.status);
  const ownerOrAdmin =
    req.user &&
    (req.user.role === "admin" ||
      String((listing.sellerId as { _id?: unknown })?._id ?? listing.sellerId) === req.user.id);

  if (!visible && !ownerOrAdmin) {
    throw ApiError.notFound("Listing not found.");
  }

  // Count views from visitors (not the seller/admin checking their own page).
  if (!ownerOrAdmin) {
    await Listing.updateOne({ _id: id }, { $inc: { views: 1 } });
    listing.views = (listing.views ?? 0) + 1;
  }

  res.json({ success: true, listing });
});

/* ------------------------------------------------------------------ */
/* Seller CRUD (approved sellers only)                                 */
/* ------------------------------------------------------------------ */

async function assertCategoryExists(categoryId: string) {
  const category = await Category.findById(categoryId).select("_id").lean();
  if (!category) throw ApiError.badRequest("Selected category does not exist.");
}

/** POST /api/listings — creates a listing in `pending` state. */
export const createListing = asyncHandler(async (req: Request, res: Response) => {
  const parsed = listingInput.safeParse(req.body);
  if (!parsed.success) {
    throw ApiError.badRequest(parsed.error.issues[0]?.message ?? "Invalid listing data.");
  }

  await assertCategoryExists(parsed.data.categoryId);

  const listing = await Listing.create({
    ...parsed.data,
    sellerId: req.user!.id,
    status: "pending",
    views: 0,
    isFeatured: false,
  });

  res.status(201).json({ success: true, listing });
});

/**
 * PATCH /api/listings/:id — owner or admin edit.
 * Price cannot change while paid/active orders exist (price manipulation guard).
 */
export const updateListing = asyncHandler(async (req: Request, res: Response) => {
  const id = objectId(req.params.id, "Listing not found.");
  const listing = await Listing.findById(id);
  if (!listing) throw ApiError.notFound("Listing not found.");

  const isAdmin = req.user!.role === "admin";
  if (String(listing.sellerId) !== req.user!.id && !isAdmin) {
    throw ApiError.forbidden("You can only edit your own listings.");
  }

  const parsed = listingInput.partial().safeParse(req.body);
  if (!parsed.success) {
    throw ApiError.badRequest(parsed.error.issues[0]?.message ?? "Invalid listing data.");
  }
  const updates = parsed.data;

  if (updates.categoryId) await assertCategoryExists(updates.categoryId);

  if (updates.price !== undefined && updates.price !== listing.price) {
    const activeOrders = await Order.countDocuments({
      listingId: listing._id,
      paymentStatus: "paid",
      status: { $in: ["confirmed", "shipped", "delivered"] },
    });
    if (activeOrders > 0) {
      throw ApiError.conflict(
        "This listing has active paid orders — the price can no longer be changed.",
      );
    }
  }

  // Sellers may never change moderation status through the edit endpoint.
  delete (updates as Record<string, unknown>).status;
  delete (updates as Record<string, unknown>).isFeatured;

  Object.assign(listing, updates);
  await listing.save();

  res.json({ success: true, listing });
});

/**
 * DELETE /api/listings/:id — owner or admin.
 * Existing orders keep their own snapshot of title/image/price, so
 * historical order records are never affected (doc requirement).
 */
export const deleteListing = asyncHandler(async (req: Request, res: Response) => {
  const id = objectId(req.params.id, "Listing not found.");
  const listing = await Listing.findById(id);
  if (!listing) throw ApiError.notFound("Listing not found.");

  const isAdmin = req.user!.role === "admin";
  if (String(listing.sellerId) !== req.user!.id && !isAdmin) {
    throw ApiError.forbidden("You can only delete your own listings.");
  }

  await listing.deleteOne();
  res.json({ success: true, message: "Listing deleted." });
});

/* ------------------------------------------------------------------ */
/* Admin moderation                                                    */
/* ------------------------------------------------------------------ */

/**
 * PATCH /api/listings/:id/moderate — admin only.
 * Body: { status?: "approved" | "rejected", isFeatured?: boolean }
 * Notifies the seller on approval/rejection (doc notification requirement).
 */
export const moderateListing = asyncHandler(async (req: Request, res: Response) => {
  const id = objectId(req.params.id, "Listing not found.");
  const listing = await Listing.findById(id);
  if (!listing) throw ApiError.notFound("Listing not found.");

  const body = z
    .object({
      status: z.enum(["approved", "rejected"]).optional(),
      isFeatured: z.boolean().optional(),
      reason: z.string().trim().max(500).optional(),
    })
    .safeParse(req.body);

  if (!body.success || (body.data.status === undefined && body.data.isFeatured === undefined)) {
    throw ApiError.badRequest("Provide status (approved/rejected) and/or isFeatured.");
  }

  const previousStatus = listing.status;

  if (body.data.status) listing.status = body.data.status;
  if (body.data.isFeatured !== undefined) listing.isFeatured = body.data.isFeatured;
  await listing.save();

  if (body.data.status && body.data.status !== previousStatus) {
    const approved = body.data.status === "approved";
    await Notification.create({
      userId: listing.sellerId,
      type: approved ? "listing_approved" : "listing_rejected",
      title: approved ? "Listing approved" : "Listing needs work",
      message: approved
        ? `Your listing "${listing.title}" is now live on the marketplace.`
        : `Your listing "${listing.title}" was rejected.${body.data.reason ? ` Reason: ${body.data.reason}` : " Please review the feedback and update it."}`,
      link: "/dashboard/seller/listings",
    });

    void emailUser(
      listing.sellerId,
      approved ? "Listing approved - Bechedaw" : "Listing needs work - Bechedaw",
      approved
        ? `Your listing "${listing.title}" is now live on the marketplace.`
        : `Your listing "${listing.title}" was rejected.${body.data.reason ? ` Reason: ${body.data.reason}` : " Please review the feedback and update it."}`,
    );
  }

  res.json({ success: true, listing });
});
