import type { Request, Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { ApiError } from "../../lib/ApiError.js";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { emailUser } from "../../lib/email.js";
import { Notification } from "../notification/notification.model.js";
import { User } from "../user/user.model.js";
import { APPLICATION_STATUSES, SellerApplication } from "./sellerApplication.model.js";

const applicationFields = z.object({
  businessName: z.string().trim().min(2, "Business name is required.").max(80),
  businessDescription: z
    .string()
    .trim()
    .min(20, "Describe your business in at least 20 characters.")
    .max(2000),
});

const reviewBody = z.object({
  decision: z.enum(["approved", "rejected"]),
  rejectionReason: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => v ?? ""),
});

const objectId = (value: string) => {
  if (!Types.ObjectId.isValid(value)) throw ApiError.notFound("Application not found.");
  return value;
};

/**
 * POST /api/seller-applications — "Become a Seller" upgrade flow.
 * Multipart form: businessName, businessDescription, document (file).
 */
export const submitApplication = asyncHandler(async (req: Request, res: Response) => {
  const user = req.user!;

  if (user.role === "seller") {
    throw ApiError.conflict("You already have a seller account.");
  }

  const existing = await SellerApplication.findOne({ userId: user.id, status: "pending" });
  if (existing) {
    throw ApiError.conflict("You already have an application awaiting review.");
  }

  const parsed = applicationFields.safeParse({
    businessName: req.body.businessName,
    businessDescription: req.body.businessDescription,
  });
  if (!parsed.success) {
    throw ApiError.badRequest(parsed.error.issues[0]?.message ?? "Invalid application data.");
  }

  const file = req.file;
  if (!file) {
    throw ApiError.badRequest("Please upload your NID or supporting document.");
  }

  const application = await SellerApplication.create({
    userId: user.id,
    businessName: parsed.data.businessName,
    businessDescription: parsed.data.businessDescription,
    nidOrDocument: `/uploads/${file.filename}`,
    status: "pending",
  });

  res.status(201).json({ success: true, application });
});

/** GET /api/seller-applications/me — the signed-in user's latest application. */
export const getMyApplication = asyncHandler(async (req: Request, res: Response) => {
  const application = await SellerApplication.findOne({ userId: req.user!.id })
    .sort({ createdAt: -1 })
    .lean();

  res.json({ success: true, application });
});

/** GET /api/seller-applications — admin list, filterable by ?status= */
export const getApplications = asyncHandler(async (req: Request, res: Response) => {
  const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
  const filter: Record<string, unknown> = {};

  if (status) {
    if (!APPLICATION_STATUSES.includes(status as (typeof APPLICATION_STATUSES)[number])) {
      throw ApiError.badRequest("Invalid status filter.");
    }
    filter.status = status;
  }

  const applications = await SellerApplication.find(filter)
    .sort({ createdAt: -1 })
    .populate("userId", "name email phone address image role sellerStatus")
    .lean();

  res.json({ success: true, applications });
});

/**
 * PATCH /api/seller-applications/:id — admin review.
 * Approve → user becomes seller (role=seller, sellerStatus=approved).
 * Reject  → user stays a buyer, receives a notification with the reason.
 */
export const reviewApplication = asyncHandler(async (req: Request, res: Response) => {
  const id = objectId(req.params.id);

  const parsed = reviewBody.safeParse(req.body);
  if (!parsed.success) {
    throw ApiError.badRequest(parsed.error.issues[0]?.message ?? "Invalid review data.");
  }
  const { decision, rejectionReason } = parsed.data;

  const application = await SellerApplication.findById(id);
  if (!application) throw ApiError.notFound("Application not found.");
  if (application.status !== "pending") {
    throw ApiError.conflict("This application has already been reviewed.");
  }
  if (decision === "rejected" && !rejectionReason) {
    throw ApiError.badRequest("A rejection reason is required.");
  }

  application.status = decision;
  application.reviewedBy = new Types.ObjectId(req.user!.id);
  application.reviewedAt = new Date();
  application.rejectionReason = rejectionReason;
  await application.save();

  if (decision === "approved") {
    // Promote the user and carry the business profile over.
    await User.findByIdAndUpdate(application.userId, {
      role: "seller",
      sellerStatus: "approved",
      businessName: application.businessName,
      businessDescription: application.businessDescription,
    });
  }

  await Notification.create({
    userId: application.userId,
    type: decision === "approved" ? "seller_application_approved" : "seller_application_rejected",
    title:
      decision === "approved" ? "Seller application approved" : "Seller application rejected",
    message:
      decision === "approved"
        ? "Congratulations! You can now create listings from your seller dashboard."
        : `Your seller application was rejected: ${rejectionReason}`,
    link: decision === "approved" ? "/dashboard/seller" : "/dashboard/user/become-seller",
  });

  void emailUser(
    application.userId,
    decision === "approved"
      ? "Seller application approved - Bechedaw"
      : "Seller application rejected - Bechedaw",
    decision === "approved"
      ? "Congratulations! You can now create listings from your seller dashboard."
      : `Your seller application was rejected: ${rejectionReason}`,
  );

  res.json({ success: true, application });
});
