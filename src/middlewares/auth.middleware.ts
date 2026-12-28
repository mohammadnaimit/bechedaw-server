import type { NextFunction, Request, Response } from "express";
import { jwtVerify } from "jose";
import { ApiError } from "../lib/ApiError.js";
import { jwtSecret } from "../lib/auth.js";
import { User } from "../modules/user/user.model.js";

export type Role = "admin" | "user" | "seller";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  image: string;
  phone: string;
  address: string;
  role: Role;
  sellerStatus?: "pending" | "approved" | "rejected";
  businessName: string;
  businessDescription: string;
  isBanned: boolean;
  /** IDs of listings the user saved for later. */
  wishlist: string[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

interface TokenPayload {
  sub?: string;
  id?: string;
}

function extractUserId(payload: TokenPayload): string {
  const id = payload.sub ?? payload.id;
  if (!id) throw ApiError.unauthorized("Token is missing a subject.");
  return id;
}

async function loadUser(userId: string): Promise<AuthenticatedUser> {
  const user = await User.findById(userId).lean();
  if (!user) throw ApiError.unauthorized("Account no longer exists.");
  if (user.isBanned) throw ApiError.forbidden("This account has been banned by the administrator.");

  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    image: user.image ?? "",
    phone: user.phone ?? "",
    address: user.address ?? "",
    role: user.role,
    sellerStatus: user.sellerStatus ?? undefined,
    businessName: user.businessName ?? "",
    businessDescription: user.businessDescription ?? "",
    isBanned: user.isBanned ?? false,
    wishlist: (user.wishlist ?? []).map((id) => String(id)),
  };
}

/**
 * Verifies a BetterAuth-issued HS256 JWT (raw, no "Bearer" prefix) and loads
 * the user. Shared by the HTTP middleware and the Socket.IO auth handshake.
 */
export async function userFromToken(token: string): Promise<AuthenticatedUser> {
  let payload: TokenPayload;
  try {
    const verified = await jwtVerify(token, jwtSecret, {
      algorithms: ["HS256"],
    });
    payload = verified.payload as TokenPayload;
  } catch {
    throw ApiError.unauthorized("Invalid or expired authentication token.");
  }
  return loadUser(extractUserId(payload));
}

/** Verifies the BetterAuth-issued HS256 JWT from the Authorization header. */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw ApiError.unauthorized("Authentication token is missing.");
    }

    req.user = await userFromToken(header.slice(7));
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Attaches the user when a valid token is present, otherwise continues
 * anonymously. Used by public endpoints that behave differently when logged in.
 */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return next();

  try {
    req.user = await userFromToken(header.slice(7));
  } catch {
    // An invalid token on a public route simply means "anonymous".
    req.user = undefined;
  }
  next();
}

/** Role-based access control for admin / user / seller routes. */
export function authorize(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(ApiError.unauthorized());
    if (!roles.includes(req.user.role)) {
      return next(ApiError.forbidden("You do not have permission to perform this action."));
    }
    next();
  };
}

/** Pending or rejected sellers must never reach seller-only APIs. */
export function requireApprovedSeller(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(ApiError.unauthorized());
  if (req.user.role !== "seller" || req.user.sellerStatus !== "approved") {
    return next(
      ApiError.forbidden("Your seller account must be approved by an administrator first."),
    );
  }
  next();
}

/**
 * Allows approved sellers AND admins (admins moderate listings — e.g.
 * "Remove inappropriate listings" — so they need the same write access).
 */
export function requireSellerOrAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(ApiError.unauthorized());
  if (req.user.role === "admin") return next();
  if (req.user.role !== "seller" || req.user.sellerStatus !== "approved") {
    return next(
      ApiError.forbidden("Your seller account must be approved by an administrator first."),
    );
  }
  next();
}
