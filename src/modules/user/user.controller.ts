import type { Request, Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { ApiError } from "../../lib/ApiError.js";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { Listing } from "../listing/listing.model.js";
import { Notification } from "../notification/notification.model.js";
import { Order } from "../order/order.model.js";
import { Review } from "../review/review.model.js";
import { User, SELLER_STATUSES } from "./user.model.js";

/** Returns the authenticated user's profile from the verified JWT session. */
export const getMe = asyncHandler(async (req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    user: req.user,
  });
});

const profileUpdate = z.object({
  name: z.string().trim().min(2, "Name is too short.").max(80).optional(),
  phone: z.string().trim().max(30).optional(),
  address: z.string().trim().max(300).optional(),
  image: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === "" || /^https?:\/\/\S+$/i.test(v), "Profile image must be a valid http(s) URL.")
    .optional(),
  businessName: z.string().trim().max(80).optional(),
  businessDescription: z.string().trim().max(2000).optional(),
});

/**
 * PATCH /api/users/me — profile editing from the dashboard.
 * Role, sellerStatus and ban state are deliberately NOT accepted here;
 * those are only ever changed by admin actions / the application flow.
 */
export const updateMe = asyncHandler(async (req: Request, res: Response) => {
  const parsed = profileUpdate.safeParse(req.body);
  if (!parsed.success) {
    throw ApiError.badRequest(parsed.error.issues[0]?.message ?? "Invalid profile data.");
  }
  if (Object.keys(parsed.data).length === 0) {
    throw ApiError.badRequest("Nothing to update.");
  }

  const user = await User.findByIdAndUpdate(req.user!.id, parsed.data, {
    new: true,
    runValidators: true,
  }).select("-__v");
  if (!user) throw ApiError.notFound("User not found.");

  res.json({ success: true, user });
});

/* ------------------------------------------------------------------ */
/* Wishlist (buyer "Save for later")                                   */
/* ------------------------------------------------------------------ */

/**
 * GET /api/users/me/wishlist — saved listings, most recently saved first.
 * The stored array grows by push, so reversing it gives "newest saved first".
 */
export const getMyWishlist = asyncHandler(async (req: Request, res: Response) => {
  const me = await User.findById(req.user!.id).select("wishlist").lean();
  const ids = (me?.wishlist ?? []).map((id) => String(id));
  if (ids.length === 0) {
    return res.json({ success: true, wishlist: [] });
  }

  const listings = await Listing.find({ _id: { $in: ids } })
    .populate("categoryId", "name image")
    .populate("sellerId", "name image businessName address")
    .lean();

  const byId = new Map(listings.map((listing) => [String(listing._id), listing]));
  const ordered = [...ids]
    .reverse()
    .map((id) => byId.get(id))
    .filter((listing): listing is NonNullable<typeof listing> => Boolean(listing));

  res.json({ success: true, wishlist: ordered });
});

/**
 * POST /api/users/me/wishlist/:listingId — toggle a listing in the wishlist.
 * Returns { wishlisted: true } after adding and { wishlisted: false } after
 * removing so the client can update its heart icon without a second call.
 */
export const toggleWishlist = asyncHandler(async (req: Request, res: Response) => {
  const listingId = req.params.listingId;
  if (!Types.ObjectId.isValid(listingId)) throw ApiError.notFound("Listing not found.");

  const listing = await Listing.findById(listingId).select("_id").lean();
  if (!listing) throw ApiError.notFound("Listing not found.");

  const me = await User.findById(req.user!.id).select("wishlist").lean();
  const current = (me?.wishlist ?? []).map((id) => String(id));
  const exists = current.includes(listingId);
  const objectId = new Types.ObjectId(listingId);

  await User.updateOne(
    { _id: req.user!.id },
    exists ? { $pull: { wishlist: objectId } } : { $addToSet: { wishlist: objectId } },
  );

  const wishlist = exists ? current.filter((id) => id !== listingId) : [...current, listingId];
  res.json({ success: true, wishlisted: !exists, wishlist });
});

/* ------------------------------------------------------------------ */
/* Admin user management                                               */
/* ------------------------------------------------------------------ */

/**
 * GET /api/users — admin user management list.
 * ?q searches name/email/phone, ?role filters, ?banned=true filters banned,
 * ?sellerStatus=pending|approved|rejected filters sellers by approval state.
 */
export const getUsers = asyncHandler(async (req: Request, res: Response) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const role = typeof req.query.role === "string" ? req.query.role.trim() : "";
  const sellerStatus =
    typeof req.query.sellerStatus === "string" ? req.query.sellerStatus.trim() : "";
  const bannedOnly = req.query.banned === "true";

  const filter: Record<string, unknown> = {};
  if (role) {
    if (!["admin", "user", "seller"].includes(role)) {
      throw ApiError.badRequest("Invalid role filter.");
    }
    filter.role = role;
  }
  if (sellerStatus) {
    if (!SELLER_STATUSES.includes(sellerStatus as (typeof SELLER_STATUSES)[number])) {
      throw ApiError.badRequest("Invalid seller status filter.");
    }
    filter.sellerStatus = sellerStatus;
  }
  if (bannedOnly) filter.isBanned = true;
  if (q) {
    const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [{ name: regex }, { email: regex }, { phone: regex }];
  }

  const users = await User.find(filter)
    .sort({ createdAt: -1 })
    .limit(200)
    .select("name email image phone address role sellerStatus businessName isBanned createdAt")
    .lean();

  res.json({ success: true, users });
});

const banBody = z.object({ isBanned: z.boolean() });

/**
 * PATCH /api/users/:id/ban — admin bans or unbans an account.
 * Admins cannot ban themselves, and banned users are rejected on every
 * authenticated request by the auth middleware.
 */
export const setUserBanned = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id;
  if (!Types.ObjectId.isValid(id)) throw ApiError.notFound("User not found.");
  if (id === req.user!.id) throw ApiError.badRequest("You cannot ban your own account.");

  const parsed = banBody.safeParse(req.body);
  if (!parsed.success) throw ApiError.badRequest("isBanned (boolean) is required.");

  const user = await User.findByIdAndUpdate(
    id,
    { $set: { isBanned: parsed.data.isBanned } },
    { new: true },
  ).select("name email role sellerStatus isBanned");
  if (!user) throw ApiError.notFound("User not found.");

  if (parsed.data.isBanned) {
    await Notification.create({
      userId: user._id,
      type: "user_banned",
      title: "Account suspended",
      message: "Your account has been suspended by an administrator. Contact support for help.",
      link: "/contact",
    });
  }

  res.json({ success: true, user });
});

/**
 * GET /api/users/:id — admin view of one account with its activity:
 * orders placed as a buyer, and for sellers their listings and sales summary.
 */
export const getUserDetails = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id;
  if (!Types.ObjectId.isValid(id)) throw ApiError.notFound("User not found.");

  const user = await User.findById(id).select("-__v").lean();
  if (!user) throw ApiError.notFound("User not found.");

  const sellerObjectId = new Types.ObjectId(id);
  const isSeller = user.role === "seller";

  const [orders, listings, salesSummary, ratingStats, recentSales] = await Promise.all([
    Order.find({ buyerId: id })
      .sort({ createdAt: -1 })
      .limit(20)
      .populate("sellerId", "name businessName")
      .lean(),
    isSeller
      ? Listing.find({ sellerId: id })
          .sort({ createdAt: -1 })
          .limit(20)
          .populate("categoryId", "name")
          .lean()
      : Promise.resolve([]),
    Order.aggregate([
      { $match: { sellerId: sellerObjectId } },
      {
        $group: {
          _id: null,
          totalSales: { $sum: 1 },
          revenue: {
            $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0] },
          },
          paidSales: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] } },
          pendingShipments: { $sum: { $cond: [{ $eq: ["$status", "confirmed"] }, 1, 0] } },
          delivered: { $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] } },
        },
      },
      { $project: { _id: 0 } },
    ]),
    Review.aggregate([
      { $match: { sellerId: sellerObjectId } },
      {
        $group: {
          _id: null,
          totalReviews: { $sum: 1 },
          averageRating: { $avg: "$rating" },
        },
      },
      { $project: { _id: 0, totalReviews: 1, averageRating: { $round: ["$avg", 2] } } },
    ]),
    isSeller
      ? Order.find({ sellerId: id })
          .sort({ createdAt: -1 })
          .limit(10)
          .populate("buyerId", "name email")
          .lean()
      : Promise.resolve([]),
  ]);

  res.json({
    success: true,
    user,
    orders,
    listings,
    sales: {
      ...(salesSummary[0] ?? {
        totalSales: 0,
        revenue: 0,
        paidSales: 0,
        pendingShipments: 0,
        delivered: 0,
      }),
      ...(ratingStats[0] ?? { totalReviews: 0, averageRating: 0 }),
      recentOrders: recentSales,
    },
  });
});

const sellerDecisionBody = z.object({
  decision: z.enum(["approved", "rejected"], {
    errorMap: () => ({ message: "Decision must be approved or rejected." }),
  }),
  reason: z
    .string()
    .trim()
    .max(500)
    .optional()
    .default(""),
});

/**
 * PATCH /api/users/:id/seller-status — admin approves or rejects a seller.
 *  - approved: promotes a buyer to an approved seller, or approves a pending
 *    seller-role account created during registration.
 *  - rejected: only for pending seller-role accounts (buyer applications are
 *    reviewed through /api/seller-applications/:id).
 */
export const setUserSellerStatus = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id;
  if (!Types.ObjectId.isValid(id)) throw ApiError.notFound("User not found.");
  if (id === req.user!.id) throw ApiError.badRequest("You cannot change your own seller status.");

  const parsed = sellerDecisionBody.safeParse(req.body);
  if (!parsed.success) {
    throw ApiError.badRequest(parsed.error.issues[0]?.message ?? "Invalid seller decision.");
  }

  const user = await User.findById(id);
  if (!user) throw ApiError.notFound("User not found.");
  if (user.role === "admin") {
    throw ApiError.badRequest("Admin accounts cannot be changed to sellers.");
  }

  const { decision, reason } = parsed.data;

  if (decision === "approved") {
    if (user.role === "seller" && user.sellerStatus === "approved") {
      throw ApiError.conflict("This seller is already approved.");
    }
    user.role = "seller";
    user.sellerStatus = "approved";
    await user.save();

    await Notification.create({
      userId: user._id,
      type: "seller_application_approved",
      title: "You are now a seller",
      message:
        "An administrator approved your seller account. You can start creating listings from your seller dashboard.",
      link: "/dashboard/seller",
    });
  } else {
    if (user.role !== "seller" || user.sellerStatus !== "pending") {
      throw ApiError.badRequest(
        "Only pending seller accounts can be rejected here. Review buyer seller applications instead.",
      );
    }
    user.sellerStatus = "rejected";
    await user.save();

    await Notification.create({
      userId: user._id,
      type: "seller_application_rejected",
      title: "Seller account not approved",
      message: `Your seller registration was rejected.${reason ? ` Reason: ${reason}` : ""} You can apply again from the Become a Seller page.`,
      link: "/dashboard/user/become-seller",
    });
  }

  res.json({
    success: true,
    user: {
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      sellerStatus: user.sellerStatus,
      isBanned: user.isBanned,
    },
  });
});
