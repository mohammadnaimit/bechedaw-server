import "dotenv/config";

/** Strips whitespace and trailing slashes so origins compare cleanly. */
function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

const fallbackClientUrl = "http://localhost:3000";

/**
 * CLIENT_URL is the Next.js origin (local or deployed). It may contain a
 * comma-separated list — for example production plus Vercel preview URLs.
 * The first entry is used for Stripe redirect links; every entry is allowed
 * by CORS and trusted by BetterAuth.
 */
const configuredClientUrls = (process.env.CLIENT_URL ?? fallbackClientUrl)
  .split(",")
  .map(normalizeOrigin)
  .filter(Boolean);

const env = {
  NODE_ENV: process.env.NODE_ENV ?? "development",
  PORT: Number(process.env.PORT ?? 5000),
  CLIENT_URL: configuredClientUrls[0] ?? fallbackClientUrl,

  MONGODB_URI: process.env.MONGODB_URI ?? "",

  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "",
  BETTER_AUTH_URL: normalizeOrigin(process.env.BETTER_AUTH_URL ?? "http://localhost:5000"),

  JWT_SECRET: process.env.JWT_SECRET ?? "",
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN ?? "7d",

  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY ?? "",
  STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET ?? "",
  STRIPE_PUBLISHABLE_KEY: process.env.STRIPE_PUBLISHABLE_KEY ?? "",

  GEMINI_API_KEY: process.env.GEMINI_API_KEY ?? "",
  GEMINI_MODEL: process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite",

  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME ?? "",
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY ?? "",
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET ?? "",

  // Optional Google social login (BetterAuth). The sign-in button is only
  // shown when both values are present.
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID ?? "",
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET ?? "",

  // Optional SMTP e-mails (order/payment/listing/application updates).
  // When EMAIL_ENABLED is not "true" or SMTP is unconfigured, outgoing
  // e-mails are skipped with a console note — nothing ever breaks.
  EMAIL_ENABLED: (process.env.EMAIL_ENABLED ?? "false").toLowerCase() === "true",
  SMTP_HOST: process.env.SMTP_HOST ?? "",
  SMTP_PORT: Number(process.env.SMTP_PORT ?? 587),
  SMTP_USER: process.env.SMTP_USER ?? "",
  SMTP_PASS: process.env.SMTP_PASS ?? "",
  EMAIL_FROM: process.env.EMAIL_FROM ?? "",
};

/**
 * Every origin allowed to call the API (CORS) and to start BetterAuth
 * requests (trustedOrigins): the configured CLIENT_URL entries plus the
 * usual local Next.js dev ports (3000-3003).
 */
export const CLIENT_ORIGINS = Array.from(
  new Set([
    ...configuredClientUrls,
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:3001",
    "http://localhost:3002",
    "http://localhost:3003",
  ]),
);

export type Env = typeof env;
export default env;
