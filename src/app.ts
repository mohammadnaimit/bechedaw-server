import { toNodeHandler } from "better-auth/node";
import cors from "cors";
import express from "express";
import path from "node:path";
import { CLIENT_ORIGINS } from "./config/env.js";
import { auth } from "./lib/auth.js";
import { errorHandler, notFoundHandler } from "./middlewares/error.middleware.js";
import aiRouter from "./modules/ai/ai.route.js";
import analyticsRouter from "./modules/analytics/analytics.route.js";
import categoryRouter from "./modules/category/category.route.js";
import listingRouter from "./modules/listing/listing.route.js";
import notificationRouter from "./modules/notification/notification.route.js";
import orderRouter from "./modules/order/order.route.js";
import paymentRouter from "./modules/payment/payment.route.js";
import reviewRouter from "./modules/review/review.route.js";
import { stripeWebhook } from "./modules/payment/payment.controller.js";
import sellerApplicationRouter from "./modules/seller-application/sellerApplication.route.js";
import userRouter from "./modules/user/user.route.js";
import chatRouter from "./modules/chat/chat.route.js";
import env from "./config/env.js";

const app = express();

// Behind Render's proxy req.ip must read the client address from
// X-Forwarded-For (used by the AI assistant rate limiter).
app.set("trust proxy", 1);

// CORS — allow the Next.js client in development and production
// (CLIENT_URL entries plus local dev ports; see config/env.ts).
app.use(
  cors({
    origin: CLIENT_ORIGINS,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

// BetterAuth reads the request body itself, so it must run before express.json()
app.all("/api/auth/*", (req, res, next) => {
  toNodeHandler(auth)(req, res).catch(next);
});

// Stripe webhook needs the RAW body for signature verification, therefore it
// must be registered before express.json() parses the payload.
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  stripeWebhook,
);

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));

// Basic API info
app.get("/", (_req, res) => {
  res.json({
    success: true,
    name: "Bechedaw.com API",
    version: "1.0.0",
    docs: "/api/health",
  });
});

// Health check
app.get("/api/health", (_req, res) => {
  res.json({
    success: true,
    status: "ok",
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

// Which optional sign-in providers are configured (Google login is only
// offered to the client when OAuth credentials exist).
app.get("/api/config", (_req, res) => {
  res.json({
    success: true,
    googleLogin: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    emailLogin: true,
  });
});

// Feature modules
app.use("/api/users", userRouter);
app.use("/api/categories", categoryRouter);
app.use("/api/listings", listingRouter);
app.use("/api/seller-applications", sellerApplicationRouter);
app.use("/api/orders", orderRouter);
app.use("/api/payments", paymentRouter);
app.use("/api/reviews", reviewRouter);
app.use("/api/notifications", notificationRouter);
app.use("/api/analytics", analyticsRouter);
app.use("/api/ai", aiRouter);
app.use("/api/chat", chatRouter);

// Uploaded seller documents (NID etc.) — local disk storage
app.use("/uploads", express.static(path.join(process.cwd(), "uploads"), { maxAge: "7d" }));

// 404 + error handling
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
