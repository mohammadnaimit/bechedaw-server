import { toNodeHandler } from "better-auth/node";
import cors from "cors";
import express from "express";
import env from "./config/env.js";
import { auth } from "./lib/auth.js";
import { errorHandler, notFoundHandler } from "./middlewares/error.middleware.js";
import userRouter from "./modules/user/user.route.js";

const app = express();

// CORS — allow the Next.js client in development and production
app.use(
  cors({
    origin: [env.CLIENT_URL, "http://localhost:3000", "http://127.0.0.1:3000"],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

// BetterAuth reads the request body itself, so it must run before express.json()
app.all("/api/auth/*", (req, res, next) => {
  toNodeHandler(auth)(req, res).catch(next);
});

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

// Feature modules
app.use("/api/users", userRouter);

// 404 + error handling
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
