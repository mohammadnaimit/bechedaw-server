import { Schema, model, type InferSchemaType } from "mongoose";

export const APPLICATION_STATUSES = ["pending", "approved", "rejected"] as const;

/**
 * Seller registration requests awaiting admin approval.
 * Keeps the approval workflow clean and auditable — separate from users.
 */
const sellerApplicationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    businessName: { type: String, required: true, trim: true },
    businessDescription: { type: String, required: true, trim: true, maxlength: 2000 },
    nidOrDocument: { type: String, default: "" }, // uploaded NID / document URL
    status: {
      type: String,
      enum: APPLICATION_STATUSES,
      default: "pending",
      index: true,
    },
    reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    rejectionReason: { type: String, default: "", trim: true },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

// One open application per user at a time
sellerApplicationSchema.index(
  { userId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: "pending" } },
);

export type SellerApplicationDocument = InferSchemaType<typeof sellerApplicationSchema>;

export const SellerApplication = model("SellerApplication", sellerApplicationSchema);
