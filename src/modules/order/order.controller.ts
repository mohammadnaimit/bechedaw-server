import type { Request, Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { ApiError } from "../../lib/ApiError.js";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { emailUser } from "../../lib/email.js";
import env from "../../config/env.js";
import { Notification } from "../notification/notification.model.js";
import { Listing } from "../listing/listing.model.js";
import { Payment } from "../payment/payment.model.js";
import { Review } from "../review/review.model.js";
import { User } from "../user/user.model.js";
import { Order, ORDER_STATUSES } from "./order.model.js";

const createOrderSchema = z.object({
  listingId: z.string().regex(/^[0-9a-f]{24}$/, "Invalid listing."),
  shippingAddress: z.string().trim().min(5, "Enter a complete shipping address.").max(300),
});

const statusSchema = z.object({
  status: z.enum(ORDER_STATUSES, {
    errorMap: () => ({ message: "Invalid order status." }),
  }),
});

const ACTIVE_PAID_STATUSES = ["confirmed", "shipped", "delivered"];

function sellerIdString(order: { sellerId: unknown }): string {
  const s = order.sellerId as { _id?: unknown } | unknown;
  return String(typeof s === "object" && s && "_id" in (s as object) ? (s as { _id: unknown })._id : s);
}

function buyerIdString(order: { buyerId: unknown }): string {
  const b = order.buyerId as { _id?: unknown } | unknown;
  return String(typeof b === "object" && b && "_id" in (b as object) ? (b as { _id: unknown })._id : b);
}

/**
 * POST /api/orders — buyer places an order for an approved listing.
 * The amount is ALWAYS copied server-side from the listing price; the
 * client never supplies it (doc requirement).
 */
export const createOrder = asyncHandler(async (req: Request, res: Response) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    throw ApiError.badRequest(parsed.error.issues[0]?.message ?? "Invalid order data.");
  }
  const { listingId, shippingAddress } = parsed.data;
  const buyerId = req.user!.id;

  const listing = await Listing.findById(listingId);
  if (!listing) throw ApiError.notFound("Listing not found.");
  if (!["approved", "active"].includes(listing.status)) {
    throw ApiError.conflict("This listing is not available for purchase.");
  }
  if (String(listing.sellerId) === buyerId) {
    throw ApiError.forbidden("You cannot buy your own listing.");
  }

  // One unit per listing: an active paid order means it is already sold.
  const sold = await Order.countDocuments({
    listingId: listing._id,
    paymentStatus: "paid",
    status: { $in: ACTIVE_PAID_STATUSES },
  });
  if (sold > 0) throw ApiError.conflict("This listing has already been sold.");

  // Reuse the buyer's open unpaid order instead of creating duplicates.
  const existing = await Order.findOne({
    listingId: listing._id,
    buyerId,
    status: "pending",
    paymentStatus: "unpaid",
  });
  if (existing) {
    return res.status(200).json({ success: true, order: existing, reused: true });
  }

  const order = await Order.create({
    buyerId,
    sellerId: listing.sellerId,
    listingId: listing._id,
    amount: listing.price, // server-side copy — never from the client
    listingTitle: listing.title,
    listingImage: listing.images[0] ?? "",
    listingPrice: listing.price,
    status: "pending",
    paymentStatus: "unpaid",
    shippingAddress,
    statusHistory: [{ status: "pending", at: new Date(), by: "buyer" }],
  });

  await Notification.create({
    userId: listing.sellerId,
    type: "order_placed",
    title: "New order received",
    message: `A buyer ordered "${listing.title}" (Tk ${listing.price.toLocaleString()}).`,
    link: "/dashboard/seller/sales",
  });

  // Optional e-mail copy of the order confirmation (skipped when SMTP is off).
  void emailUser(
    listing.sellerId,
    "New order received - Bechedaw",
    `A buyer ordered "${listing.title}" (Tk ${listing.price.toLocaleString()}).\n\nOpen My Sales to ship it: ${env.CLIENT_URL}/dashboard/seller/sales`,
  );

  res.status(201).json({ success: true, order });
});

/** GET /api/orders/mine — orders placed by the signed-in buyer. */
export const getMyOrders = asyncHandler(async (req: Request, res: Response) => {
  const filter: Record<string, unknown> = { buyerId: req.user!.id };
  const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
  if (status) {
    if (!ORDER_STATUSES.includes(status as (typeof ORDER_STATUSES)[number])) {
      throw ApiError.badRequest("Invalid status filter.");
    }
    filter.status = status;
  }

  const orders = await Order.find(filter)
    .sort({ createdAt: -1 })
    .populate("sellerId", "name image businessName")
    .lean();

  res.json({ success: true, orders });
});

/** GET /api/orders/sales — orders received on the seller's listings. */
export const getSalesOrders = asyncHandler(async (req: Request, res: Response) => {
  const filter: Record<string, unknown> = { sellerId: req.user!.id };
  const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
  if (status) {
    if (!ORDER_STATUSES.includes(status as (typeof ORDER_STATUSES)[number])) {
      throw ApiError.badRequest("Invalid status filter.");
    }
    filter.status = status;
  }

  const orders = await Order.find(filter)
    .sort({ createdAt: -1 })
    .populate("buyerId", "name image")
    .lean();

  res.json({ success: true, orders });
});

/** Escapes user input before it goes into a $regex. */
function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * GET /api/orders — admin: every order.
 * Filters: ?status=, ?paymentStatus=, ?from=YYYY-MM-DD, ?to=YYYY-MM-DD,
 * ?q= (order id, listing title, or buyer/seller name or email).
 */
export const getAllOrders = asyncHandler(async (req: Request, res: Response) => {
  const filter: Record<string, unknown> = {};
  const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
  const paymentStatus =
    typeof req.query.paymentStatus === "string" ? req.query.paymentStatus.trim() : "";
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const from = typeof req.query.from === "string" ? req.query.from.trim() : "";
  const to = typeof req.query.to === "string" ? req.query.to.trim() : "";

  if (status) {
    if (!ORDER_STATUSES.includes(status as (typeof ORDER_STATUSES)[number])) {
      throw ApiError.badRequest("Invalid status filter.");
    }
    filter.status = status;
  }
  if (paymentStatus) {
    if (!["unpaid", "paid", "failed", "refunded"].includes(paymentStatus)) {
      throw ApiError.badRequest("Invalid payment status filter.");
    }
    filter.paymentStatus = paymentStatus;
  }

  if (from || to) {
    const range: Record<string, Date> = {};
    if (from) {
      const start = new Date(from);
      if (Number.isNaN(start.getTime())) throw ApiError.badRequest("Invalid 'from' date.");
      range.$gte = start;
    }
    if (to) {
      const end = new Date(to);
      if (Number.isNaN(end.getTime())) throw ApiError.badRequest("Invalid 'to' date.");
      end.setHours(23, 59, 59, 999);
      range.$lte = end;
    }
    filter.createdAt = range;
  }

  if (q) {
    const regex = new RegExp(escapeRegex(q), "i");
    const or: Record<string, unknown>[] = [{ listingTitle: regex }];
    if (Types.ObjectId.isValid(q)) or.push({ _id: new Types.ObjectId(q) });

    // "Search by order ID or user": match buyer / seller names and emails.
    const matchingUsers = await User.find({ $or: [{ name: regex }, { email: regex }] })
      .select("_id")
      .limit(50)
      .lean();
    if (matchingUsers.length > 0) {
      const ids = matchingUsers.map((u) => u._id);
      or.push({ buyerId: { $in: ids } }, { sellerId: { $in: ids } });
    }
    filter.$or = or;
  }

  const orders = await Order.find(filter)
    .sort({ createdAt: -1 })
    .limit(300)
    .populate("buyerId", "name email")
    .populate("sellerId", "name email")
    .lean();

  res.json({ success: true, orders });
});

/** GET /api/orders/:id — buyer, seller or admin only. */
export const getOrder = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id;
  if (!Types.ObjectId.isValid(id)) throw ApiError.notFound("Order not found.");

  const order = await Order.findById(id)
    .populate("buyerId", "name email image phone")
    .populate("sellerId", "name email image businessName phone")
    .lean();
  if (!order) throw ApiError.notFound("Order not found.");

  const user = req.user!;
  const isBuyer = buyerIdString(order) === user.id;
  const isSeller = sellerIdString(order) === user.id;
  if (!isBuyer && !isSeller && user.role !== "admin") {
    throw ApiError.forbidden("You do not have access to this order.");
  }

  // Payment history + review support the order details page (timeline, receipt).
  const [payments, review] = await Promise.all([
    Payment.find({ orderId: order._id }).sort({ createdAt: -1 }).lean(),
    Review.findOne({ orderId: order._id }).lean(),
  ]);

  res.json({ success: true, order, payments, review });
});

/**
 * PATCH /api/orders/:id/status — status flow control.
 *  seller: confirmed → shipped → delivered
 *  buyer : pending (unpaid) → cancelled, shipped → delivered
 *  admin : any transition (incl. refunded, which also refunds payments)
 */
export const updateOrderStatus = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id;
  if (!Types.ObjectId.isValid(id)) throw ApiError.notFound("Order not found.");

  const parsed = statusSchema.safeParse(req.body);
  if (!parsed.success) {
    throw ApiError.badRequest(parsed.error.issues[0]?.message ?? "Invalid status.");
  }
  const newStatus = parsed.data.status;

  const order = await Order.findById(id);
  if (!order) throw ApiError.notFound("Order not found.");

  const user = req.user!;
  const isBuyer = String(order.buyerId) === user.id;
  const isSeller = String(order.sellerId) === user.id;
  const isAdmin = user.role === "admin";

  if (!isBuyer && !isSeller && !isAdmin) {
    throw ApiError.forbidden("You do not have access to this order.");
  }

  if (!isAdmin) {
    const allowed =
      (isSeller &&
        ((order.status === "confirmed" && newStatus === "shipped") ||
          (order.status === "shipped" && newStatus === "delivered"))) ||
      (isBuyer &&
        ((order.status === "pending" &&
          newStatus === "cancelled" &&
          order.paymentStatus === "unpaid") ||
          (order.status === "shipped" && newStatus === "delivered")));

    if (!allowed) {
      throw ApiError.forbidden(
        `A ${isSeller ? "seller" : "buyer"} cannot move this order from "${order.status}" to "${newStatus}".`,
      );
    }
  }

  const previousStatus = order.status;
  order.status = newStatus;

  if (newStatus === "refunded") {
    order.paymentStatus = "refunded";
    await Payment.updateMany({ orderId: order._id, status: "paid" }, { status: "refunded" });
  }

  if (newStatus !== previousStatus) {
    const actor = isAdmin ? "admin" : isSeller ? "seller" : "buyer";
    order.statusHistory.push({ status: newStatus, at: new Date(), by: actor });
  }

  await order.save();

  if (newStatus !== previousStatus) {
    const targets = isAdmin
      ? [order.buyerId, order.sellerId]
      : [isSeller ? order.buyerId : order.sellerId];

    await Notification.insertMany(
      targets.map((userId) => ({
        userId,
        type: "order_status_changed",
        title: `Order ${newStatus}`,
        message: `Order for "${order.listingTitle}" is now "${newStatus}".`,
        link: isSeller ? "/dashboard/seller/sales" : "/dashboard/user/orders",
      })),
    );
  }

  res.json({ success: true, order });
});
