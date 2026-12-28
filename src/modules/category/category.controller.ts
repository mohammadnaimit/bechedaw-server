import type { Request, Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { ApiError } from "../../lib/ApiError.js";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { Listing } from "../listing/listing.model.js";
import { Category } from "./category.model.js";

const categorySchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(500).default(""),
  image: z.string().trim().max(500).default(""),
  isActive: z.boolean().default(true),
});

const objectId = (value: string) => {
  if (!Types.ObjectId.isValid(value)) throw ApiError.notFound("Category not found.");
  return value;
};

/**
 * GET /api/categories
 * Public catalogue. Optionally includes listing counts (admin/dashboard use
 * via ?withCount=true). Only active categories are exposed to visitors.
 */
export const getCategories = asyncHandler(async (req: Request, res: Response) => {
  const withCount = req.query.withCount === "true";
  const includeInactive = req.query.includeInactive === "true";

  const filter = includeInactive ? {} : { isActive: true };

  if (!withCount) {
    const categories = await Category.find(filter).sort({ name: 1 }).lean();
    return res.json({ success: true, categories });
  }

  // Aggregation: category + number of publicly visible listings (Challenge 4
  // style $lookup/$group usage kept lightweight here).
  const categories = await Category.aggregate([
    { $match: filter },
    {
      $lookup: {
        from: "listings",
        localField: "_id",
        foreignField: "categoryId",
        as: "listings",
        pipeline: [{ $match: { status: { $in: ["approved", "active"] } } }, { $count: "count" }],
      },
    },
    {
      $addFields: {
        // $lookup returns an array; $listings.count is then an array of counts,
        // so $arrayElemAt needs the index argument (0) as its second operand.
        listingCount: { $ifNull: [{ $arrayElemAt: ["$listings.count", 0] }, 0] },
      },
    },
    { $project: { listings: 0 } },
    { $sort: { name: 1 } },
  ]);

  res.json({ success: true, categories });
});

/** GET /api/categories/:id — public category detail. */
export const getCategory = asyncHandler(async (req: Request, res: Response) => {
  const id = objectId(req.params.id);
  const category = await Category.findById(id).lean();
  if (!category) throw ApiError.notFound("Category not found.");
  res.json({ success: true, category });
});

/** POST /api/categories — admin only (authorize middleware). */
export const createCategory = asyncHandler(async (req: Request, res: Response) => {
  const parsed = categorySchema.safeParse(req.body);
  if (!parsed.success) {
    throw ApiError.badRequest(parsed.error.issues[0]?.message ?? "Invalid category data.");
  }

  const duplicate = await Category.findOne({ name: parsed.data.name });
  if (duplicate) throw ApiError.conflict("A category with this name already exists.");

  const category = await Category.create(parsed.data);
  res.status(201).json({ success: true, category });
});

/** PATCH /api/categories/:id — admin only. */
export const updateCategory = asyncHandler(async (req: Request, res: Response) => {
  const id = objectId(req.params.id);
  const parsed = categorySchema.partial().safeParse(req.body);
  if (!parsed.success) {
    throw ApiError.badRequest(parsed.error.issues[0]?.message ?? "Invalid category data.");
  }

  if (parsed.data.name) {
    const duplicate = await Category.findOne({ name: parsed.data.name, _id: { $ne: id } });
    if (duplicate) throw ApiError.conflict("A category with this name already exists.");
  }

  const category = await Category.findByIdAndUpdate(id, parsed.data, {
    new: true,
    runValidators: true,
  });
  if (!category) throw ApiError.notFound("Category not found.");
  res.json({ success: true, category });
});

/**
 * DELETE /api/categories/:id — admin only.
 * The doc requires: "Prevent deletion of categories that have listings attached."
 */
export const deleteCategory = asyncHandler(async (req: Request, res: Response) => {
  const id = objectId(req.params.id);

  const category = await Category.findById(id);
  if (!category) throw ApiError.notFound("Category not found.");

  const attachedListings = await Listing.countDocuments({ categoryId: category._id });
  if (attachedListings > 0) {
    throw ApiError.conflict(
      `This category has ${attachedListings} listing(s) attached. Remove or move them first.`,
    );
  }

  await category.deleteOne();
  res.json({ success: true, message: "Category deleted." });
});
