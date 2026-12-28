import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { jwt } from "better-auth/plugins";
import { SignJWT, type JWTPayload } from "jose";
import mongoose from "mongoose";
import env, { CLIENT_ORIGINS } from "../config/env.js";
import { User } from "../modules/user/user.model.js";

/** Shared HS256 secret used to sign and verify BetterAuth JWTs. */
export const jwtSecret = new TextEncoder().encode(env.JWT_SECRET);

/**
 * Password policy required by the assignment:
 * minimum 6 characters, at least one uppercase and one lowercase letter.
 * Returns null when the password is acceptable.
 */
export function validatePasswordComplexity(password: string): string | null {
  if (password.length < 6) return "Password must be at least 6 characters long.";
  if (!/[A-Z]/.test(password)) return "Password must contain at least one uppercase letter.";
  if (!/[a-z]/.test(password)) return "Password must contain at least one lowercase letter.";
  return null;
}

/** BetterAuth plugin that enforces the password policy on sign-up. */
function passwordPolicy() {
  return {
    id: "password-policy",
    hooks: {
      before: [
        {
          matcher: (context: { path?: string }) => context.path === "/sign-up/email",
          handler: createAuthMiddleware(async (ctx) => {
            const password = ctx.body?.password;
            if (typeof password !== "string") return;
            const error = validatePasswordComplexity(password);
            if (error) {
              throw APIError.from("BAD_REQUEST", { code: "INVALID_PASSWORD", message: error });
            }
          }),
        },
      ],
    },
  };
}

/**
 * BetterAuth JWT plugin signs with a symmetric HS256 key so the Express API
 * can verify tokens locally with the same JWT_SECRET (Challenge 3).
 */
function signToken(payload: JWTPayload): Promise<string> {
  return new SignJWT(payload).setProtectedHeader({ alg: "HS256" }).sign(jwtSecret);
}

// The adapter needs an open connection, so this module is imported after
// connectDB() (see src/server.ts bootstrap).
const db = mongoose.connection.db;
if (!db) {
  throw new Error("MongoDB must be connected before loading the auth module.");
}

const isCrossSiteHttps =
  env.NODE_ENV === "production" && env.BETTER_AUTH_URL.startsWith("https://");

export const auth = betterAuth({
  appName: "Bechedaw.com",
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  trustedOrigins: CLIENT_ORIGINS,

  /**
   * In production the client (e.g. Vercel) and this API (e.g. Render) live
   * on different sites, so the session cookie must be SameSite=None; Secure
   * to be sent with cross-site fetch() requests. Locally everything runs on
   * localhost (same site) where the default Lax cookie already works.
   */
  advanced: isCrossSiteHttps
    ? {
        defaultCookieAttributes: {
          sameSite: "none",
          secure: true,
          httpOnly: true,
        },
      }
    : undefined,

  database: mongodbAdapter(db),

  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
    maxPasswordLength: 128,
    autoSignIn: true,
    requireEmailVerification: false,
  },

  // Account linking: a visitor who already has an email+password account can
  // sign in with Google using the same address — BetterAuth links the Google
  // account to the existing user instead of refusing with account_not_linked.
  // Our users never verify e-mails, so local verification is not required.
  account: {
    accountLinking: {
      enabled: true,
      trustedProviders: ["google"],
      requireLocalEmailVerified: false,
    },
  },

  // Any auth failure (linking denied, expired state, …) lands on the client's
  // login page with ?error=<code> instead of BetterAuth's raw error screen.
  onAPIError: {
    errorURL: `${env.CLIENT_URL}/login`,
  },

  // Optional Google sign-in — only registered when credentials exist so the
  // provider never errors on a fresh setup (see GET /api/config).
  ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? {
        socialProviders: {
          google: {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
          },
        },
      }
    : {}),

  user: {
    additionalFields: {
      // Selected by the visitor during registration (buy or sell)
      role: { type: "string", required: false, defaultValue: "user", input: true },
      // Set server-side only: pending until an admin approves the seller
      sellerStatus: { type: "string", required: false, input: false },
      phone: { type: "string", required: false, defaultValue: "", input: true },
      address: { type: "string", required: false, defaultValue: "", input: true },
      businessName: { type: "string", required: false, defaultValue: "", input: true },
      businessDescription: { type: "string", required: false, defaultValue: "", input: true },
      isBanned: { type: "boolean", required: false, defaultValue: false, input: false },
    },
  },

  databaseHooks: {
    user: {
      create: {
        // Never allow a client to self-assign the admin role.
        before: async (data) => {
          const role = data.role === "seller" ? "seller" : "user";
          return {
            data: {
              ...data,
              role,
              sellerStatus: role === "seller" ? "pending" : undefined,
              isBanned: false,
            },
          };
        },
      },
    },
    session: {
      create: {
        // Banned accounts must not be able to start a new session.
        before: async (session) => {
          const user = await User.findById(session.userId)
            .select("isBanned")
            .lean();
          if (user?.isBanned) {
            throw APIError.from("FORBIDDEN", {
              code: "USER_BANNED",
              message: "This account has been banned by the administrator.",
            });
          }
          return { data: session };
        },
      },
    },
  },

  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // refresh daily
  },

  plugins: [
    jwt({
      // Custom HS256 signing keeps verification possible in Express with JWT_SECRET
      jwt: {
        expirationTime: env.JWT_EXPIRES_IN,
        sign: signToken,
      },
      jwks: {
        // Required by the plugin whenever a custom `sign` is provided.
        remoteUrl: `${env.BETTER_AUTH_URL}/api/auth/jwks`,
        keyPairConfig: { alg: "EdDSA" },
      },
    }),
    passwordPolicy(),
  ],
});
