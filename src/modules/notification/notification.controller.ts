import type { Request, Response } from "express";
import { Types } from "mongoose";
import { ApiError } from "../../lib/ApiError.js";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { Notification } from "./notification.model.js";

const objectId = (value: string) => {
  if (!Types.ObjectId.isValid(value)) throw ApiError.notFound("Notification not found.");
  return value;
};

/**
 * GET /api/notifications — the signed-in user's inbox.
 * ?unread=true narrows to unread only, ?page/?limit paginate.
 */
export const getNotifications = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const unreadOnly = req.query.unread === "true";
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));

  const filter: Record<string, unknown> = { userId };
  if (unreadOnly) filter.isRead = false;

  const [notifications, total, unreadCount] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ userId, isRead: false }),
  ]);

  res.json({
    success: true,
    notifications,
    unreadCount,
    pagination: { total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) },
  });
});

/** GET /api/notifications/unread-count — cheap poll for the navbar badge. */
export const getUnreadCount = asyncHandler(async (req: Request, res: Response) => {
  const count = await Notification.countDocuments({ userId: req.user!.id, isRead: false });
  res.json({ success: true, count });
});

/** PATCH /api/notifications/:id/read — mark one as read. */
export const markAsRead = asyncHandler(async (req: Request, res: Response) => {
  const id = objectId(req.params.id);
  const notification = await Notification.findOneAndUpdate(
    { _id: id, userId: req.user!.id },
    { $set: { isRead: true } },
    { new: true },
  );
  if (!notification) throw ApiError.notFound("Notification not found.");
  res.json({ success: true, notification });
});

/** PATCH /api/notifications/read-all — clear the whole badge. */
export const markAllAsRead = asyncHandler(async (req: Request, res: Response) => {
  const result = await Notification.updateMany(
    { userId: req.user!.id, isRead: false },
    { $set: { isRead: true } },
  );
  res.json({ success: true, modified: result.modifiedCount });
});

/** DELETE /api/notifications/:id — remove one (own notifications only). */
export const deleteNotification = asyncHandler(async (req: Request, res: Response) => {
  const id = objectId(req.params.id);
  const notification = await Notification.findOneAndDelete({ _id: id, userId: req.user!.id });
  if (!notification) throw ApiError.notFound("Notification not found.");
  res.json({ success: true, message: "Notification deleted." });
});
