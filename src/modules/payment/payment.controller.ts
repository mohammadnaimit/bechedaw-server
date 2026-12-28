import type { Request, Response } from "express";
import type Stripe from "stripe";
import { ApiError } from "../../lib/ApiError.js";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { stripe, STRIPE_CURRENCY } from "../../lib/stripe.js";
import env from "../../config/env.js";
import { emailUser } from "../../lib/email.js";
import { Notification } from "../notification/notification.model.js";
import { Listing } from "../listing/listing.model.js";
import { Order } from "../order/order.model.js";
import { PAYMENT_RECORD_STATUSES, Payment } from "./payment.model.js";

/* ------------------------------------------------------------------ */
/* Checkout session creation                                           */
/* ------------------------------------------------------------------ */

/**
 * POST /api/payments/checkout — buyer pays a pending order.
 * Creates a Stripe Checkout session (hosted page). The amount comes from
 * the order document, which itself was copied from the listing server-side.
 */
export const createCheckoutSession = asyncHandler(async (req: Request, res: Response) => {
  const orderId = typeof req.body?.orderId === "string" ? req.body.orderId : "";
  if (!orderId) throw ApiError.badRequest("orderId is required.");

  const order = await Order.findById(orderId);
  if (!order) throw ApiError.notFound("Order not found.");
  if (String(order.buyerId) !== req.user!.id) {
    throw ApiError.forbidden("You can only pay for your own orders.");
  }
  if (order.paymentStatus === "paid") {
    throw ApiError.conflict("This order has already been paid.");
  }
  if (order.status === "cancelled" || order.status === "refunded") {
    throw ApiError.conflict("This order can no longer be paid.");
  }

  // Reuse the session of an earlier unpaid attempt when it is still open.
  const existingPayment = await Payment.findOne({
    orderId: order._id,
    status: "pending",
    transactionId: { $regex: "^cs_" },
  }).sort({ createdAt: -1 });

  const ordersReturnUrl = `${env.CLIENT_URL}/dashboard/user/orders`;

  if (existingPayment) {
    try {
      const session = await stripe.checkout.sessions.retrieve(existingPayment.transactionId);
      if (session.status === "open" && session.url) {
        // Stripe bakes the return URLs into the session at creation time. If
        // CLIENT_URL changed since then (e.g. another local port or a new
        // deploy domain), "Back" on the Stripe page would send the buyer to
        // the wrong origin — expire that session and create a fresh one.
        const urlsMatch =
          (session.success_url ?? "").startsWith(ordersReturnUrl) &&
          (session.cancel_url ?? "").startsWith(ordersReturnUrl);
        if (urlsMatch) {
          return res.json({ success: true, url: session.url, sessionId: session.id });
        }
        await stripe.checkout.sessions.expire(session.id).catch(() => undefined);
      }
    } catch {
      // Stale session — fall through and create a fresh one.
    }
  }

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer_email: req.user!.email,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: STRIPE_CURRENCY,
          unit_amount: Math.round(order.amount * 100), // BDT paisa
          product_data: {
            name: order.listingTitle || "Bechedaw order",
            description: `Order ${String(order._id)}`,
            ...(order.listingImage ? { images: [order.listingImage] } : {}),
          },
        },
      },
    ],
    metadata: { orderId: String(order._id), userId: req.user!.id },
    success_url: `${ordersReturnUrl}?payment=success&order=${order._id}`,
    cancel_url: `${ordersReturnUrl}?payment=cancelled&order=${order._id}`,
  });

  // Track the attempt as a pending payment record (transactionId = session id).
  await Payment.updateOne(
    { orderId: order._id, transactionId: session.id },
    {
      $setOnInsert: {
        orderId: order._id,
        transactionId: session.id,
        amount: order.amount,
        method: "stripe",
        status: "pending",
        gatewayResponse: null,
      },
    },
    { upsert: true },
  );

  res.json({ success: true, url: session.url, sessionId: session.id });
});

/* ------------------------------------------------------------------ */
/* Webhook — the only trusted source of payment truth                  */
/* ------------------------------------------------------------------ */

/**
 * POST /api/payments/webhook — Stripe pushes events here.
 * Signature verified with STRIPE_WEBHOOK_SECRET; the raw body is required,
 * so this route is registered with express.raw() BEFORE express.json().
 */
export const stripeWebhook = asyncHandler(async (req: Request, res: Response) => {
  const signature = req.headers["stripe-signature"];
  if (!signature || typeof signature !== "string") {
    throw ApiError.badRequest("Missing Stripe-Signature header.");
  }
  if (!env.STRIPE_WEBHOOK_SECRET) {
    throw ApiError.internal("STRIPE_WEBHOOK_SECRET is not configured.");
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body, signature, env.STRIPE_WEBHOOK_SECRET);
  } catch {
    throw ApiError.badRequest("Invalid webhook signature.");
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    await finalizePayment(session, event.id);
  }

  res.json({ received: true });
});

/**
 * Marks the order + payment as paid exactly once.
 * Idempotency: the unique partial index on (orderId, status=paid) means a
 * duplicate webhook can never create a second successful payment.
 */
async function finalizePayment(session: Stripe.Checkout.Session, eventId: string) {
  const orderId = session.metadata?.orderId;
  if (!orderId) return;

  const order = await Order.findById(orderId);
  if (!order) return;
  if (order.paymentStatus === "paid") return; // already processed

  const alreadyPaid = await Payment.findOne({ orderId: order._id, status: "paid" });
  if (alreadyPaid) return;

  // Payment record for this Stripe session (created at checkout time).
  const payment = await Payment.findOneAndUpdate(
    { orderId: order._id, transactionId: session.id },
    {
      $set: {
        status: "paid",
        amount: (session.amount_total ?? 0) / 100,
        gatewayResponse: { eventId, paymentIntent: session.payment_intent ?? null },
      },
    },
    { new: true },
  );

  if (!payment) {
    // Session created outside our API (defensive path) — still record it.
    try {
      await Payment.create({
        orderId: order._id,
        transactionId: session.id,
        amount: (session.amount_total ?? 0) / 100,
        method: "stripe",
        status: "paid",
        gatewayResponse: { eventId, paymentIntent: session.payment_intent ?? null },
      });
    } catch {
      return; // duplicate paid payment — another webhook won the race
    }
  }

  order.paymentStatus = "paid";
  order.status = "confirmed";
  order.statusHistory.push({ status: "confirmed", at: new Date(), by: "stripe" });
  await order.save();

  // Mark the listing sold (single-unit marketplace).
  await Listing.updateOne({ _id: order.listingId }, { $set: { status: "sold" } });

  await Notification.insertMany([
    {
      userId: order.sellerId,
      type: "payment_success",
      title: "Payment received",
      message: `Payment for "${order.listingTitle}" (Tk ${order.amount.toLocaleString()}) was confirmed. Ship the item!`,
      link: "/dashboard/seller/sales",
    },
    {
      userId: order.buyerId,
      type: "payment_success",
      title: "Payment successful",
      message: `You paid Tk ${order.amount.toLocaleString()} for "${order.listingTitle}".`,
      link: "/dashboard/user/orders",
    },
  ]);

  // Optional e-mail receipts (skipped when SMTP is not configured).
  void emailUser(
    order.buyerId,
    "Payment successful - Bechedaw",
    `You paid Tk ${order.amount.toLocaleString()} for "${order.listingTitle}".\n\nYour order is confirmed and the seller has been notified.`,
  );
  void emailUser(
    order.sellerId,
    "Payment received - Bechedaw",
    `Payment for "${order.listingTitle}" (Tk ${order.amount.toLocaleString()}) was confirmed. Ship the item!`,
  );
}

/* ------------------------------------------------------------------ */
/* Payment records (read-only)                                         */
/* ------------------------------------------------------------------ */

/** GET /api/payments/order/:orderId — payment status for an order. */
export const getOrderPayments = asyncHandler(async (req: Request, res: Response) => {
  const payments = await Payment.find({ orderId: req.params.orderId })
    .sort({ createdAt: -1 })
    .lean();

  res.json({ success: true, payments });
});

/** GET /api/payments — admin: every payment record, filterable. */
export const getAllPayments = asyncHandler(async (req: Request, res: Response) => {
  const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
  const filter: Record<string, unknown> = {};
  if (status) {
    if (!PAYMENT_RECORD_STATUSES.includes(status as (typeof PAYMENT_RECORD_STATUSES)[number])) {
      throw ApiError.badRequest("Invalid payment status filter.");
    }
    filter.status = status;
  }

  const payments = await Payment.find(filter)
    .sort({ createdAt: -1 })
    .populate("orderId", "listingTitle amount status paymentStatus")
    .lean();

  res.json({ success: true, payments });
});
