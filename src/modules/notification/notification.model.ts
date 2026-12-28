import { Schema, model, type InferSchemaType } from "mongoose";

export const NOTIFICATION_TYPES = [
  "listing_approved",
  "listing_rejected",
  "seller_application_approved",
  "seller_application_rejected",
  "order_placed",
  "payment_success",
  "order_status_changed",
  "review_received",
  "user_banned",
  "new_message",
  "system",
] as const;

/**
 * In-app notifications for all stakeholders (8th collection).
 * Drives the "Notify sellers when listing approved", "Notify users when
 * seller application decided" and order status update requirements.
 */
const notificationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    type: { type: String, enum: NOTIFICATION_TYPES, default: "system" },
    title: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    isRead: { type: Boolean, default: false, index: true },
    // Optional deep link target, e.g. /dashboard/seller/listings/123
    link: { type: String, default: "" },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

notificationSchema.index({ userId: 1, createdAt: -1 });

export type NotificationDocument = InferSchemaType<typeof notificationSchema>;

export const Notification = model("Notification", notificationSchema);
