# Bechedaw.com — Server

Backend API for **Bechedaw.com**, a community buy & sell marketplace for pre-owned goods.

## Purpose

Provides the REST API, authentication (BetterAuth + JWT), role-based authorization, payment processing (Stripe), AI shopping assistant proxy (Google Gemini), and MongoDB aggregation analytics for the Bechedaw.com platform.

## Tech Stack

- Node.js + Express.js (TypeScript, modular pattern)
- MongoDB + Mongoose
- BetterAuth (MongoDB adapter) + JWT plugin
- Stripe payments
- Google Gemini API (AI assistant)
- Zod validation

## Environment Variables

Copy `.env.example` to `.env` and fill in the values. Never commit `.env`.

```bash
cp .env.example .env
```

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start dev server with hot reload |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run production build |
| `npm run typecheck` | Type-check without emitting |

## Database

The connection uses the standard `mongodb://` multi-host format instead of
`mongodb+srv://` because SRV/TXT DNS lookups are blocked on some networks.
Keep `MONGODB_URI` in `.env` (git-ignored) — never hardcode credentials.
