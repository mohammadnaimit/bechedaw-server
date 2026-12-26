import { Schema, model, type InferSchemaType } from "mongoose";

/**
 * Buyer feedback for completed (delivered) orders.
 * orderId is unique -> exactly one review per order is possible.
 */
const reviewSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, unique: true },
    reviewerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    listingId: { type: Schema.Types.ObjectId, ref: "Listing", required: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, trim: true, maxlength: 1000, default: "" },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

// Seller trust score lookups
reviewSchema.index({ sellerId: 1, createdAt: -1 });

export type ReviewDocument = InferSchemaType<typeof reviewSchema>;

export const Review = model("Review", reviewSchema);
