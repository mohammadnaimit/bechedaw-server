import { Types } from "mongoose";
import { ApiError } from "../../lib/ApiError.js";
import { Notification } from "../notification/notification.model.js";
import { Listing } from "../listing/listing.model.js";
import { Message, conversationRoom, type MessageDocument } from "./message.model.js";

/* ------------------------------------------------------------------ */
/* Shared types                                                        */
/* ------------------------------------------------------------------ */

export type ChatParticipant = "buyer" | "seller";

export type ConversationContext = {
  listingId: Types.ObjectId;
  buyerId: Types.ObjectId;
  sellerId: Types.ObjectId;
  listing: {
    _id: Types.ObjectId;
    title: string;
    price: number;
    images: string[];
    status: string;
  };
};

export type PopulatedMessage = MessageDocument & {
  senderId: { _id: Types.ObjectId; name: string; image: string } | Types.ObjectId;
};

const objectId = (value: string, what: string) => {
  if (!Types.ObjectId.isValid(value)) throw ApiError.badRequest(`Invalid ${what}.`);
  return new Types.ObjectId(value);
};

/* ------------------------------------------------------------------ */
/* Conversation resolution                                             */
/* ------------------------------------------------------------------ */

/**
 * Resolves the (listing, buyer, seller) triple for a chat and enforces the
 * basic rules: the listing must exist and nobody messages themselves.
 * `viewerId` must be either the buyer or the listing's seller.
 */
export async function resolveConversation(
  listingId: string,
  viewerId: string,
  expectedBuyerId?: string,
): Promise<ConversationContext> {
  const lid = objectId(listingId, "listing id");
  const viewer = objectId(viewerId, "user id");

  const listing = await Listing.findById(lid)
    .select("title price images status sellerId")
    .lean();
  if (!listing) throw ApiError.notFound("Listing not found.");

  const sellerId = listing.sellerId as Types.ObjectId;

  // The buyer side is whoever opened the conversation; REST callers may pin
  // it (e.g. a seller replying in a specific thread).
  const buyerId = expectedBuyerId
    ? objectId(expectedBuyerId, "buyer id")
    : String(sellerId) === String(viewer)
      ? null
      : viewer;

  if (!buyerId) {
    // Viewer is the seller but no buyer was supplied.
    throw ApiError.badRequest("Choose which buyer you want to message.");
  }

  // Nobody ever chats with themselves — covers a seller opening a thread
  // without a buyer id and a seller passing their own id as the buyer.
  if (String(buyerId) === String(sellerId)) {
    throw ApiError.badRequest("You cannot message yourself about your own listing.");
  }

  if (String(viewer) !== String(buyerId) && String(viewer) !== String(sellerId)) {
    throw ApiError.forbidden("You are not part of this conversation.");
  }

  return {
    listingId: lid,
    buyerId,
    sellerId,
    listing: {
      _id: listing._id as Types.ObjectId,
      title: listing.title,
      price: listing.price,
      images: listing.images ?? [],
      status: listing.status,
    },
  };
}

/** True when `userId` may read/write this conversation. */
export async function assertParticipant(ctx: ConversationContext, userId: string): Promise<void> {
  if (String(ctx.buyerId) !== userId && String(ctx.sellerId) !== userId) {
    throw ApiError.forbidden("You are not part of this conversation.");
  }
}

/* ------------------------------------------------------------------ */
/* Sending / reading                                                   */
/* ------------------------------------------------------------------ */

export type CreateMessageInput = {
  listingId: string;
  buyerId: string;
  senderId: string;
  text: string;
};

/**
 * Validates and stores one message, then notifies the other participant.
 * Returns the saved message. Used by both the REST route and the socket.
 */
export async function createMessage(input: CreateMessageInput): Promise<MessageDocument> {
  const text = input.text.trim();
  if (!text) throw ApiError.badRequest("Message cannot be empty.");
  if (text.length > 2000) throw ApiError.badRequest("Message is too long (max 2000 characters).");

  const ctx = await resolveConversation(input.listingId, input.senderId, input.buyerId);
  await assertParticipant(ctx, input.senderId);

  const recipientId =
    String(ctx.buyerId) === input.senderId ? ctx.sellerId : ctx.buyerId;

  const message = await Message.create({
    listingId: ctx.listingId,
    buyerId: ctx.buyerId,
    sellerId: ctx.sellerId,
    senderId: new Types.ObjectId(input.senderId),
    text,
    readAt: null,
  });

  await Notification.create({
    userId: recipientId,
    type: "new_message",
    title: "New message",
    message: `You have a new message about "${ctx.listing.title}".`,
    link: `/dashboard/messages?listing=${ctx.listingId}&buyer=${ctx.buyerId}`,
  });

  return message;
}

/** Marks messages the viewer has received as read. Returns how many. */
export async function markConversationRead(
  listingId: string,
  buyerId: string,
  viewerId: string,
): Promise<number> {
  const ctx = await resolveConversation(listingId, viewerId, buyerId);
  await assertParticipant(ctx, viewerId);

  const result = await Message.updateMany(
    {
      listingId: ctx.listingId,
      buyerId: ctx.buyerId,
      senderId: { $ne: new Types.ObjectId(viewerId) },
      readAt: null,
    },
    { $set: { readAt: new Date() } },
  );
  return result.modifiedCount;
}

/** Message history for one conversation, oldest first. */
export async function listMessages(
  listingId: string,
  buyerId: string,
  viewerId: string,
): Promise<PopulatedMessage[]> {
  const ctx = await resolveConversation(listingId, viewerId, buyerId);
  await assertParticipant(ctx, viewerId);

  return Message.find({ listingId: ctx.listingId, buyerId: ctx.buyerId })
    .sort({ createdAt: 1 })
    .populate("senderId", "name image")
    .lean<PopulatedMessage[]>();
}

/* ------------------------------------------------------------------ */
/* Conversation list + unread badge                                    */
/* ------------------------------------------------------------------ */

export type ConversationSummary = {
  listingId: string;
  buyerId: string;
  sellerId: string;
  lastText: string;
  lastAt: Date | null;
  lastSenderId: string | null;
  unread: number;
  listing: { _id: string; title: string; price: number; images: string[]; status: string } | null;
  otherParty: { _id: string; name: string; image: string; businessName?: string } | null;
  role: ChatParticipant;
};

/** Every conversation the viewer participates in, newest activity first. */
export async function listConversations(viewerId: string): Promise<ConversationSummary[]> {
  const me = new Types.ObjectId(viewerId);

  const rows = await Message.aggregate<
    {
      _id: { l: Types.ObjectId; b: Types.ObjectId };
      sellerId: Types.ObjectId;
      buyerId: Types.ObjectId;
      lastText: string;
      lastAt: Date;
      lastSenderId: Types.ObjectId;
      unread: number;
      listingId: Types.ObjectId;
      listing: { _id: Types.ObjectId; title: string; price: number; images: string[]; status: string } | null;
      buyer: { _id: Types.ObjectId; name: string; image: string } | null;
      seller: { _id: Types.ObjectId; name: string; image: string; businessName: string } | null;
    }>([
    { $match: { $or: [{ buyerId: me }, { sellerId: me }] } },
    { $sort: { createdAt: -1 } },
    {
      $group: {
        _id: { l: "$listingId", b: "$buyerId" },
        sellerId: { $first: "$sellerId" },
        buyerId: { $first: "$buyerId" },
        lastText: { $first: "$text" },
        lastAt: { $first: "$createdAt" },
        lastSenderId: { $first: "$senderId" },
        unread: {
          $sum: {
            $cond: [{ $and: [{ $ne: ["$senderId", me] }, { $eq: ["$readAt", null] }] }, 1, 0],
          },
        },
      },
    },
    { $sort: { lastAt: -1 } },
    {
      $lookup: {
        from: "listings",
        localField: "_id.l",
        foreignField: "_id",
        as: "listingDoc",
      },
    },
    { $unwind: { path: "$listingDoc", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: "user",
        localField: "buyerId",
        foreignField: "_id",
        as: "buyerDoc",
      },
    },
    { $unwind: { path: "$buyerDoc", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: "user",
        localField: "sellerId",
        foreignField: "_id",
        as: "sellerDoc",
      },
    },
    { $unwind: { path: "$sellerDoc", preserveNullAndEmptyArrays: true } },
    {
      $project: {
        sellerId: 1,
        buyerId: 1,
        lastText: 1,
        lastAt: 1,
        lastSenderId: 1,
        unread: 1,
        listingId: "$_id.l",
        listing: {
          _id: "$listingDoc._id",
          title: "$listingDoc.title",
          price: "$listingDoc.price",
          images: "$listingDoc.images",
          status: "$listingDoc.status",
        },
        buyer: { _id: "$buyerDoc._id", name: "$buyerDoc.name", image: "$buyerDoc.image" },
        seller: {
          _id: "$sellerDoc._id",
          name: "$sellerDoc.name",
          image: "$sellerDoc.image",
          businessName: "$sellerDoc.businessName",
        },
      },
    },
  ]);

  return rows.map((row) => {
    const isSeller = String(row.sellerId) === viewerId;
    const other = isSeller ? row.buyer : row.seller;
    return {
      listingId: String(row.listingId),
      buyerId: String(row.buyerId),
      sellerId: String(row.sellerId),
      lastText: row.lastText,
      lastAt: row.lastAt,
      lastSenderId: row.lastSenderId ? String(row.lastSenderId) : null,
      unread: row.unread,
      listing: row.listing
        ? {
            _id: String(row.listing._id),
            title: row.listing.title,
            price: row.listing.price,
            images: row.listing.images ?? [],
            status: row.listing.status,
          }
        : null,
      otherParty: other?._id
        ? {
            _id: String(other._id),
            name: other.name,
            image: other.image,
            businessName: isSeller ? "" : (row.seller?.businessName ?? ""),
          }
        : null,
      role: (isSeller ? "seller" : "buyer") as ChatParticipant,
    };
  });
}

/** Total unread messages across every conversation (navbar badge). */
export async function unreadCount(viewerId: string): Promise<number> {
  const me = new Types.ObjectId(viewerId);
  return Message.countDocuments({
    $or: [{ buyerId: me }, { sellerId: me }],
    senderId: { $ne: me },
    readAt: null,
  });
}

export { conversationRoom };
