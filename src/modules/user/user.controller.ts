import type { Request, Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { ApiError } from "../../lib/ApiError.js";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { Notification } from "../notification/notification.model.js";
import { User } from "./user.model.js";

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
  image: z.string().trim().max(500).optional(),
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

/**
 * GET /api/users — admin user management list.
 * ?q searches name/email/phone, ?role filters, ?banned=true filters banned.
 */
export const getUsers = asyncHandler(async (req: Request, res: Response) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const role = typeof req.query.role === "string" ? req.query.role.trim() : "";
  const bannedOnly = req.query.banned === "true";

  const filter: Record<string, unknown> = {};
  if (role) {
    if (!["admin", "user", "seller"].includes(role)) {
      throw ApiError.badRequest("Invalid role filter.");
    }
    filter.role = role;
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
