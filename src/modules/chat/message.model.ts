import { Schema, model, type InferSchemaType, type Types } from "mongoose";

/**
 * Real-time buyer ↔ seller chat (optional "Real-Time Messaging" feature).
 *
 * One conversation = one (listingId, buyerId) pair; the seller is derived
 * from the listing. Messages are kept in a single flat collection so the
 * unread counts and conversation lists can be produced with one aggregation.
 */
const messageSchema = new Schema(
  {
    listingId: { type: Schema.Types.ObjectId, ref: "Listing", required: true, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    senderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    text: { type: String, required: true, trim: true, maxlength: 2000 },
    // Set once the *other* participant has read the message.
    readAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

messageSchema.index({ listingId: 1, buyerId: 1, createdAt: 1 });
messageSchema.index({ sellerId: 1, readAt: 1 });
messageSchema.index({ buyerId: 1, readAt: 1 });

export type MessageDocument = InferSchemaType<typeof messageSchema> & {
  _id: Types.ObjectId;
};

export const Message = model("Message", messageSchema);

/** Stable room name shared by both participants' sockets. */
export function conversationRoom(listingId: string, buyerId: string): string {
  return `c_${listingId}_${buyerId}`;
}
