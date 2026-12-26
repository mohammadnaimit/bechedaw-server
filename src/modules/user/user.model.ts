import { Schema, model, type InferSchemaType } from "mongoose";

/**
 * Users collection — shared with BetterAuth's `user` collection.
 *
 * BetterAuth (MongoDB adapter) owns authentication fields (email, image,
 * emailVerified) and stores the hashed password inside the `account`
 * collection. Application-specific fields below are registered as
 * BetterAuth additional fields so everything lives in ONE document.
 */
export const USER_ROLES = ["admin", "user", "seller"] as const;
export const SELLER_STATUSES = ["pending", "approved", "rejected"] as const;

const userSchema = new Schema(
  {
    // BetterAuth core fields
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    emailVerified: { type: Boolean, default: false },
    image: { type: String, default: "" },

    // Profile
    phone: { type: String, default: "", trim: true },
    address: { type: String, default: "", trim: true },

    // Role-based access control
    role: {
      type: String,
      enum: USER_ROLES,
      default: "user",
      index: true,
    },

    // Only meaningful when role = seller
    sellerStatus: {
      type: String,
      enum: SELLER_STATUSES,
      default: undefined,
      index: true,
    },

    // Seller business profile
    businessName: { type: String, default: "", trim: true },
    businessDescription: { type: String, default: "", trim: true },

    // Moderation
    isBanned: { type: Boolean, default: false, index: true },

    // Buyer wishlist — references listings
    wishlist: [{ type: Schema.Types.ObjectId, ref: "Listing", default: undefined }],
  },
  {
    timestamps: true,
    collection: "user", // same collection managed by BetterAuth
  },
);

// Fast login lookup + admin user search
userSchema.index({ name: "text", email: "text" });

export type UserDocument = InferSchemaType<typeof userSchema>;

export const User = model("User", userSchema);
