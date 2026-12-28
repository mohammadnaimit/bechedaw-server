import type { Request, Response } from "express";
import { z } from "zod";
import { ApiError } from "../../lib/ApiError.js";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { emitConversationRead, emitMessageCreated } from "../../lib/socket.js";
import { User } from "../user/user.model.js";
import {
  assertParticipant,
  createMessage,
  listConversations,
  listMessages,
  markConversationRead,
  resolveConversation,
  unreadCount,
} from "./chat.service.js";

const openBody = z.object({
  listingId: z.string().trim().min(1),
});

const sendBody = z.object({
  listingId: z.string().trim().min(1),
  buyerId: z.string().trim().min(1),
  text: z.string().trim().min(1, "Message cannot be empty.").max(2000),
});

const listQuery = z.object({
  listingId: z.string().trim().min(1),
  buyerId: z.string().trim().min(1),
});

/* ------------------------------------------------------------------ */
/* Conversations                                                       */
/* ------------------------------------------------------------------ */

/**
 * POST /api/chat/conversations — opens (or returns) the conversation about a
 * listing for the signed-in user. Buyers pass the listing id; a seller
 * replying from the messages page passes their buyer's id too.
 */
export const openConversation = asyncHandler(async (req: Request, res: Response) => {
  const parsed = openBody.safeParse(req.body);
  if (!parsed.success) throw ApiError.badRequest(parsed.error.issues[0]?.message ?? "Invalid body.");

  const viewer = req.user!.id;
  const buyerId = typeof req.body?.buyerId === "string" ? req.body.buyerId : undefined;
  const ctx = await resolveConversation(parsed.data.listingId, viewer, buyerId);
  await assertParticipant(ctx, viewer);

  const [seller, buyer] = await Promise.all([
    User.findById(ctx.sellerId).select("name image businessName sellerStatus").lean(),
    User.findById(ctx.buyerId).select("name image").lean(),
  ]);

  res.json({
    success: true,
    conversation: {
      listingId: String(ctx.listingId),
      buyerId: String(ctx.buyerId),
      sellerId: String(ctx.sellerId),
      role: String(ctx.buyerId) === viewer ? ("buyer" as const) : ("seller" as const),
      listing: {
        _id: String(ctx.listing._id),
        title: ctx.listing.title,
        price: ctx.listing.price,
        images: ctx.listing.images,
        status: ctx.listing.status,
      },
      seller: seller
        ? {
            _id: String(seller._id),
            name: seller.name,
            image: seller.image ?? "",
            businessName: seller.businessName ?? "",
          }
        : null,
      buyer: buyer ? { _id: String(buyer._id), name: buyer.name, image: buyer.image ?? "" } : null,
    },
  });
});

/** GET /api/chat/conversations — every thread the viewer takes part in. */
export const getConversations = asyncHandler(async (req: Request, res: Response) => {
  const conversations = await listConversations(req.user!.id);
  res.json({ success: true, conversations });
});

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

/** GET /api/chat/messages?listingId=&buyerId= — full history, marked read. */
export const getMessages = asyncHandler(async (req: Request, res: Response) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) throw ApiError.badRequest("listingId and buyerId are required.");

  const viewer = req.user!.id;
  const { listingId, buyerId } = parsed.data;

  const messages = await listMessages(listingId, buyerId, viewer);
  const modified = await markConversationRead(listingId, buyerId, viewer);
  if (modified > 0) emitConversationRead(listingId, buyerId, viewer);

  res.json({ success: true, messages });
});

/** POST /api/chat/messages — sends one message (REST fallback for sockets). */
export const postMessage = asyncHandler(async (req: Request, res: Response) => {
  const parsed = sendBody.safeParse(req.body);
  if (!parsed.success) throw ApiError.badRequest(parsed.error.issues[0]?.message ?? "Invalid body.");

  const message = await createMessage({
    listingId: parsed.data.listingId,
    buyerId: parsed.data.buyerId,
    senderId: req.user!.id,
    text: parsed.data.text,
  });

  emitMessageCreated({
    listingId: String(message.listingId),
    buyerId: String(message.buyerId),
    sellerId: String(message.sellerId),
  });

  res.status(201).json({
    success: true,
    message: {
      _id: String(message._id),
      listingId: String(message.listingId),
      buyerId: String(message.buyerId),
      sellerId: String(message.sellerId),
      senderId: String(message.senderId),
      text: message.text,
      readAt: message.readAt ?? null,
      createdAt: message.createdAt,
    },
  });
});

/** GET /api/chat/unread-count — cheap poll for the messages badge. */
export const getUnreadCount = asyncHandler(async (req: Request, res: Response) => {
  const count = await unreadCount(req.user!.id);
  res.json({ success: true, count });
});
