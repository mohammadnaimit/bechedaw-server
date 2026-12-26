import { Schema, model, type InferSchemaType } from "mongoose";

export const LISTING_CONDITIONS = ["new", "like-new", "used", "refurbished"] as const;
export const LISTING_STATUSES = ["pending", "approved", "rejected", "sold", "active"] as const;

/**
 * Product listings created by sellers.
 * A listing must be approved by an admin (status = approved) before it is
 * visible on the public marketplace.
 */
const listingSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 140 },
    description: { type: String, required: true, trim: true, maxlength: 4000 },
    images: {
      type: [String],
      validate: [(v: string[]) => v.length > 0, "At least one image is required"],
    },
    price: { type: Number, required: true, min: 0 },
    categoryId: { type: Schema.Types.ObjectId, ref: "Category", required: true },
    condition: { type: String, enum: LISTING_CONDITIONS, required: true },
    location: { type: String, required: true, trim: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    status: {
      type: String,
      enum: LISTING_STATUSES,
      default: "pending",
      index: true,
    },
    isFeatured: { type: Boolean, default: false, index: true },
    views: { type: Number, default: 0, min: 0 },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

// Public marketplace browse queries
listingSchema.index({ status: 1, createdAt: -1 });
listingSchema.index({ status: 1, price: 1 });
listingSchema.index({ categoryId: 1, status: 1 });
// Search by title/description (used by Challenge 2 search)
listingSchema.index({ title: "text", description: "text" });

export type ListingDocument = InferSchemaType<typeof listingSchema>;

export const Listing = model("Listing", listingSchema);
