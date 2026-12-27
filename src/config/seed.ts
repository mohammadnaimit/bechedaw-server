import { hashPassword } from "better-auth/crypto";
import mongoose from "mongoose";
import { Category } from "../modules/category/category.model.js";
import { User } from "../modules/user/user.model.js";

/**
 * Startup seeding (idempotent):
 *  - the six categories required by the assignment document
 *  - the three test accounts (admin / seller / buyer) documented in the README
 *
 * Every insert uses $setOnInsert or an existence check, so running the seed
 * any number of times — including on every production boot — never
 * overwrites data an admin has edited.
 */

const DEFAULT_CATEGORIES = [
  {
    name: "Electronics",
    description: "Phones, laptops, cameras, audio gear and other gadgets.",
  },
  {
    name: "Furniture",
    description: "Sofas, tables, wardrobes, chairs and home furnishings.",
  },
  {
    name: "Vehicles",
    description: "Cars, motorcycles, bicycles and spare parts.",
  },
  {
    name: "Books",
    description: "Textbooks, novels, academic notes and stationery.",
  },
  {
    name: "Fashion",
    description: "Clothing, shoes, bags and accessories.",
  },
  {
    name: "Home Appliances",
    description: "Kitchen appliances, fans, ACs, washing machines and more.",
  },
] as const;

/** Test credentials published in the README (all satisfy the password policy). */
const TEST_ACCOUNTS = [
  {
    name: "Bechedaw Admin",
    email: "admin@bechedaw.com",
    password: "Admin@1234",
    role: "admin" as const,
    sellerStatus: undefined,
    businessName: "",
    businessDescription: "",
    phone: "+880 1700-000001",
    address: "Dhaka, Bangladesh",
  },
  {
    name: "Test Seller",
    email: "seller@bechedaw.com",
    password: "Seller@1234",
    role: "seller" as const,
    sellerStatus: "approved" as const,
    businessName: "Second Life Electronics",
    businessDescription: "Quality pre-owned gadgets with a 7-day check.",
    phone: "+880 1700-000002",
    address: "Dhaka, Bangladesh",
  },
  {
    name: "Test Buyer",
    email: "buyer@bechedaw.com",
    password: "Buyer@1234",
    role: "user" as const,
    sellerStatus: undefined,
    businessName: "",
    businessDescription: "",
    phone: "+880 1700-000003",
    address: "Chattogram, Bangladesh",
  },
];

/** Inserts missing categories without touching existing ones. */
export async function seedCategories(): Promise<number> {
  const result = await Category.bulkWrite(
    DEFAULT_CATEGORIES.map((category) => ({
      updateOne: {
        filter: { name: category.name },
        update: { $setOnInsert: { ...category, image: "", isActive: true } },
        upsert: true,
      },
    })),
  );
  return result.upsertedCount;
}

/**
 * Creates the README test accounts (user + BetterAuth credential account).
 * Existing emails are skipped so passwords are never silently changed.
 */
export async function seedTestAccounts(): Promise<number> {
  let created = 0;

  for (const account of TEST_ACCOUNTS) {
    const existing = await User.findOne({ email: account.email }).select("_id").lean();
    if (existing) continue;

    const user = await User.create({
      name: account.name,
      email: account.email,
      emailVerified: true,
      image: "",
      phone: account.phone,
      address: account.address,
      role: account.role,
      sellerStatus: account.sellerStatus,
      businessName: account.businessName,
      businessDescription: account.businessDescription,
      isBanned: false,
    });

    // BetterAuth stores the scrypt hash in `account` with providerId credential.
    const passwordHash = await hashPassword(account.password);
    const db = mongoose.connection.db;
    if (!db) throw new Error("MongoDB must be connected before seeding test accounts.");
    await db.collection("account").insertOne({
      userId: user._id,
      accountId: String(user._id),
      providerId: "credential",
      password: passwordHash,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    created += 1;
  }

  return created;
}

/** Runs both seeds and logs a concise startup summary. */
export async function seedDatabase(): Promise<void> {
  const categories = await seedCategories();
  const accounts = await seedTestAccounts();

  if (categories > 0) console.log(`🌱 Seeded ${categories} categories`);
  if (accounts > 0) console.log(`🌱 Seeded ${accounts} test accounts (see README for credentials)`);
  if (categories === 0 && accounts === 0) console.log("🌱 Seed up to date");
}
