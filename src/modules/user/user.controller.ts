import type { Request, Response } from "express";
import { asyncHandler } from "../../lib/asyncHandler.js";

/** Returns the authenticated user's profile from the verified JWT session. */
export const getMe = asyncHandler(async (req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    user: req.user,
  });
});
