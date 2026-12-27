import type { Request, Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { ApiError } from "../../lib/ApiError.js";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { Notification } from "../notification/notification.model.js";
import { Order } from "../order/order.model.js";
import { Review } from "./review.model.js";

const reviewInput = z.object({
  rating: z
    .number({ invalid_type_error: "Rating must be a number." })
    .int("Rating must be a whole number.")
    .min(1, "Rating must be between 1 and 5.")
    .max(5, "Rating must be between 1 and 5."),
  comment: z.string().trim().max(1000, "Comment is too long.").default(""),
});

const objectId = (value: string, message = "Not found.") => {
  if (!Types.ObjectId.isValid(value)) throw ApiError.notFound(message);
  return value;
};

/**
 * POST /api/reviews — buyer reviews a DELIVERED order.
 * The unique index on orderId guarantees exactly one review per order
 * (doc requirement), and we double-check here for a friendly 409.
 */
export const createReview = asyncHandler(async (req: Request, res: Response) => {
  const orderId = objectId(req.body?.orderId, "Order not found.");
  const parsed = reviewInput.safeParse(req.body);
  if (!parsed.success) {
    throw ApiError.badRequest(parsed.error.issues[0]?.message ?? "Invalid review data.");
  }

  const order = await Order.findById(orderId);
  if (!order) throw ApiError.notFound("Order not found.");
  if (String(order.buyerId) !== req.user!.id) {
    throw ApiError.forbidden("You can only review your own orders.");
  }
  if (order.status !== "delivered") {
    throw ApiError.conflict("You can review an order only after it is delivered.");
  }

  const existing = await Review.findOne({ orderId: order._id });
  if (existing) throw ApiError.conflict("You have already reviewed this order.");

  const review = await Review.create({
    orderId: order._id,
    reviewerId: req.user!.id,
    sellerId: order.sellerId,
    listingId: order.listingId,
    rating: parsed.data.rating,
    comment: parsed.data.comment,
  });

  await Notification.create({
    userId: order.sellerId,
    type: "review_received",
    title: "New review received",
    message: `You got ${parsed.data.rating}★ for "${order.listingTitle}".`,
    link: "/dashboard/seller",
  });

  res.status(201).json({ success: true, review });
});

/** GET /api/reviews/mine — reviews the signed-in buyer wrote. */
export const getMyReviews = asyncHandler(async (req: Request, res: Response) => {
  const reviews = await Review.find({ reviewerId: req.user!.id })
    .sort({ createdAt: -1 })
    .populate("listingId", "title images")
    .populate("sellerId", "name businessName image")
    .lean();

  res.json({ success: true, reviews });
});

/**
 * GET /api/reviews/seller/:sellerId — public trust profile.
 * Aggregation pipeline (Challenge 4): average rating, star breakdown and
 * total count in a single $group stage.
 */
export const getSellerReviews = asyncHandler(async (req: Request, res: Response) => {
  const sellerId = objectId(req.params.sellerId, "Seller not found.");
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));

  const [summary, reviews, total] = await Promise.all([
    Review.aggregate([
      { $match: { sellerId: new Types.ObjectId(sellerId) } },
      {
        $group: {
          _id: "$sellerId",
          averageRating: { $avg: "$rating" },
          totalReviews: { $sum: 1 },
          stars: {
            $push: {
              rating: "$rating",
            },
          },
        },
      },
      {
        $project: {
          _id: 0,
          averageRating: { $round: ["$averageRating", 2] },
          totalReviews: 1,
          breakdown: {
            5: { $size: { $filter: { input: "$stars", cond: { $eq: ["$$this.rating", 5] } } } },
            4: { $size: { $filter: { input: "$stars", cond: { $eq: ["$$this.rating", 4] } } } },
            3: { $size: { $filter: { input: "$stars", cond: { $eq: ["$$this.rating", 3] } } } },
            2: { $size: { $filter: { input: "$stars", cond: { $eq: ["$$this.rating", 2] } } } },
            1: { $size: { $filter: { input: "$stars", cond: { $eq: ["$$this.rating", 1] } } } },
          },
        },
      },
    ]),
    Review.find({ sellerId })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("reviewerId", "name image")
      .populate("listingId", "title images")
      .lean(),
    Review.countDocuments({ sellerId }),
  ]);

  res.json({
    success: true,
    summary: summary[0] ?? { averageRating: 0, totalReviews: 0, breakdown: {} },
    reviews,
    pagination: { total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) },
  });
});

/** GET /api/reviews/listing/:listingId — public reviews of one listing. */
export const getListingReviews = asyncHandler(async (req: Request, res: Response) => {
  const listingId = objectId(req.params.listingId, "Listing not found.");

  const reviews = await Review.find({ listingId })
    .sort({ createdAt: -1 })
    .populate("reviewerId", "name image")
    .lean();

  res.json({ success: true, reviews });
});

/**
 * GET /api/reviews/featured — public testimonials for the home page.
 * Recent 4–5 star reviews that include a written comment.
 */
export const getFeaturedReviews = asyncHandler(async (_req: Request, res: Response) => {
  const reviews = await Review.find({ rating: { $gte: 4 }, comment: { $ne: "" } })
    .sort({ createdAt: -1 })
    .limit(6)
    .populate("reviewerId", "name image address")
    .populate("listingId", "title images")
    .populate("sellerId", "name businessName")
    .lean();

  res.json({ success: true, reviews });
});

/** GET /api/reviews — admin moderation list. */
export const getAllReviews = asyncHandler(async (req: Request, res: Response) => {
  const reviews = await Review.find()
    .sort({ createdAt: -1 })
    .limit(100)
    .populate("reviewerId", "name email")
    .populate("sellerId", "name businessName")
    .populate("listingId", "title")
    .lean();

  res.json({ success: true, reviews });
});

/** DELETE /api/reviews/:id — admin removes abusive reviews. */
export const deleteReview = asyncHandler(async (req: Request, res: Response) => {
  const id = objectId(req.params.id, "Review not found.");
  const review = await Review.findByIdAndDelete(id);
  if (!review) throw ApiError.notFound("Review not found.");
  res.json({ success: true, message: "Review removed." });
});
