import { Schema, model, type InferSchemaType } from "mongoose";

export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
] as const;

export const PAYMENT_STATUSES = ["unpaid", "paid", "failed", "refunded"] as const;

/** One entry of the order timeline (pending → confirmed → shipped → delivered …). */
const statusEventSchema = new Schema(
  {
    status: { type: String, enum: ORDER_STATUSES, required: true },
    at: { type: Date, default: Date.now },
    by: { type: String, default: "" }, // buyer | seller | admin | stripe
  },
  { _id: false },
);

/**
 * Purchase orders placed by buyers.
 * Order status (logistics) and paymentStatus (money) are tracked separately.
 */
const orderSchema = new Schema(
  {
    buyerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    listingId: { type: Schema.Types.ObjectId, ref: "Listing", required: true, index: true },
    amount: { type: Number, required: true, min: 0 }, // always copied server-side from listing.price
    /**
     * Snapshot of the listing at purchase time. Keeps order history intact
     * even when the seller later deletes the listing (doc requirement:
     * "Deleting a listing with existing orders must not affect historical
     * records").
     */
    listingTitle: { type: String, default: "" },
    listingImage: { type: String, default: "" },
    listingPrice: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ORDER_STATUSES,
      default: "pending",
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: "unpaid",
      index: true,
    },
    shippingAddress: { type: String, required: true, trim: true },
    /** Ordered timeline of status changes (older orders may not have it). */
    statusHistory: { type: [statusEventSchema], default: [] },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

orderSchema.index({ createdAt: -1 });
orderSchema.index({ buyerId: 1, createdAt: -1 });
orderSchema.index({ sellerId: 1, createdAt: -1 });

export type OrderDocument = InferSchemaType<typeof orderSchema>;

export const Order = model("Order", orderSchema);
