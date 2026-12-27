import Stripe from "stripe";
import env from "../config/env.js";

/** Shared Stripe client (test keys live in .env — never in code). */
export const stripe = new Stripe(env.STRIPE_SECRET_KEY);

/** Currency used across the marketplace (Bangladeshi Taka). */
export const STRIPE_CURRENCY = "bdt";
