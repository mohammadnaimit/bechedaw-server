import type { NextFunction, Request, Response } from "express";
import { ApiError } from "../lib/ApiError.js";

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof ApiError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return;
  }

  const message = err instanceof Error ? err.message : "Internal server error";
  console.error("❌ Unhandled error:", err);
  res.status(500).json({ success: false, message });
}
