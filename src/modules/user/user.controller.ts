import type { Request, Response } from "express";
import { z } from "zod";
import { ApiError } from "../../lib/ApiError.js";
import { asyncHandler } from "../../lib/asyncHandler.js";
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
