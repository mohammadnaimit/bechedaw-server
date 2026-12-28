import { hashPassword } from "better-auth/crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose, { Types } from "mongoose";
import { connectDB, disconnectDB } from "./db.js";

/**
 * Clean demo dataset for Bechedaw.com (run with `npm run seed:demo`).
 *
 * Use this right before a demo or submission: it WIPES all business data
 * (users, sessions, categories, listings, orders, payments, reviews, seller
 * applications, notifications) and replaces it with a coherent, realistic
 * dataset that exercises every feature in the assignment document:
 *
 *  - 6 categories, all with approved listings
 *  - 3 README roles + demo buyers/sellers in every sellerStatus
 *  - listings in every status (approved / sold / pending / rejected)
 *  - orders in every status (pending / confirmed / shipped / delivered /
 *    cancelled / refunded) and payment status (unpaid / paid / refunded)
 *  - one review per delivered order (plus one delivered order left
 *    un-reviewed so the "Leave a Review" flow can be tested)
 *  - pending / approved / rejected seller applications
 *  - notifications and a wishlist
 *
 * The BetterAuth signing keys (`jwks`) are intentionally kept so existing
 * JWTs stay valid.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const daysAgo = (days: number) => new Date(NOW - days * DAY_MS);

/** High-quality Unsplash photos (each URL verified to return 200). */
const U = (id: string) =>
  `https://images.unsplash.com/photo-${id}?w=1200&q=80&auto=format&fit=crop`;

const IMG = {
  camera: U("1516035069371-29a1b244cc32"),
  headphones: U("1505740420928-5e560c06d30e"),
  controller: U("1592840496694-26d035b52b48"),
  speaker: U("1608043152269-423dbba4e7e1"),
  smartwatch: U("1546868871-7041f2a55e12"),
  bicycle: U("1571068316344-75bc76f77890"),
  motorcycle: U("1609630875171-b1321377ee65"),
  calculus: U("1543002588-bfa74002ed7e"),
  atomic: U("1544947950-fa07a98d237f"),
  higherMath: U("1532012197267-da84d127e765"),
  macbookFront: U("1496181133206-80ce9b88a853"),
  macbookDesk: U("1517336714731-489689fd1ca8"),
  iphone: U("1592750475338-74b7b21085ab"),
  samsung: U("1610945265064-0e34e5519bbf"),
  diningTable: U("1617806118233-18e1de247200"),
  standingDesk: U("1518455027359-f3f8164ba6bd"),
  standingDeskAlt: U("1593062096033-9a26b09da705"),
  programmingBook: U("1512820790803-83ca734da794"),
  ps5: U("1607853202273-797f1c22a38e"),
  gamingPc: U("1587202372775-e229f172b9d7"),
  saree: U("1610030469983-98e550d6193c"),
  bikerJacket: U("1551028719-00167b16eac5"),
  handbag: U("1584917865442-de89df76afd3"),
  sneakers: U("1600185365926-3a2ce3cdb9eb"),
  retroFridge: U("1571175443880-49e1d25b2bc5"),
  washingMachine: U("1626806787461-102c1bfaaea1"),
  toasterOven: U("1574269909862-7e1d70bb8078"),
  loungeChair: U("1580480055273-228ff5388ef8"),
  bedsideTable: U("1532372320572-cda25653a26d"),
  loveseat: U("1567016432779-094069958ea5"),
  wallCabinet: U("1595428774223-ef52624120d2"),
  bomberJacket: U("1591047139829-d91aecb6caea"),
  velvetSofa: U("1555041469-a586c61ea9bc"),
  robotVacuum: U("1558317374-067fb5f30001"),
} as const;

export const DEMO_COLLECTIONS = [
  "user",
  "account",
  "session",
  "verification",
  "categories",
  "listings",
  "orders",
  "payments",
  "reviews",
  "sellerapplications",
  "notifications",
  "messages",
] as const;

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

type UserKey =
  | "admin"
  | "seller"
  | "buyer"
  | "rima"
  | "nusrat"
  | "farhana"
  | "sabbir"
  | "kamal";

type DemoUser = {
  key: UserKey;
  name: string;
  email: string;
  password: string;
  role: "admin" | "user" | "seller";
  sellerStatus?: "pending" | "approved" | "rejected";
  businessName?: string;
  businessDescription?: string;
  phone: string;
  address: string;
  createdDaysAgo: number;
};

type ListingStatus = "approved" | "sold" | "pending" | "rejected";
type ListingDef = {
  key: string;
  title: string;
  description: string;
  images: string[];
  price: number;
  category: string;
  condition: "new" | "like-new" | "used" | "refurbished";
  location: string;
  seller: "seller" | "rima";
  status: ListingStatus;
  featured?: boolean;
  views: number;
  createdDaysAgo: number;
  rejectionReason?: string;
};

type OrderStatus = "pending" | "confirmed" | "shipped" | "delivered" | "cancelled" | "refunded";
type OrderDef = {
  key: string;
  buyer: "buyer" | "nusrat";
  listing: string;
  createdDaysAgo: number;
  updatedDaysAgo: number;
  status: OrderStatus;
  paymentStatus: "unpaid" | "paid" | "refunded";
  history: { status: OrderStatus; by: "buyer" | "seller" | "admin" | "stripe"; daysAgo: number }[];
  payment?: { status: "paid" | "refunded"; daysAgo: number; updatedDaysAgo?: number };
  review?: { rating: number; comment: string; daysAgo: number };
};

/* ------------------------------------------------------------------ */
/* Seed data                                                           */
/* ------------------------------------------------------------------ */

const DEMO_USERS: DemoUser[] = [
  {
    key: "admin",
    name: "Bechedaw Admin",
    email: "admin@bechedaw.com",
    password: "Admin@1234",
    role: "admin",
    phone: "+880 1700-000001",
    address: "Dhaka, Bangladesh",
    createdDaysAgo: 160,
  },
  {
    key: "seller",
    name: "Test Seller",
    email: "seller@bechedaw.com",
    password: "Seller@1234",
    role: "seller",
    sellerStatus: "approved",
    businessName: "Second Life Electronics",
    businessDescription: "Quality pre-owned gadgets with a 7-day check.",
    phone: "+880 1700-000002",
    address: "Dhanmondi, Dhaka",
    createdDaysAgo: 148,
  },
  {
    key: "buyer",
    name: "Test Buyer",
    email: "buyer@bechedaw.com",
    password: "Buyer@1234",
    role: "user",
    phone: "+880 1711-223344",
    address: "Uttara, Dhaka",
    createdDaysAgo: 140,
  },
  {
    key: "rima",
    name: "Rima Akter",
    email: "rima@bechedaw.com",
    password: "Seller@1234",
    role: "seller",
    sellerStatus: "approved",
    businessName: "Rima's Preloved Studio",
    businessDescription:
      "Handpicked fashion, furniture and home essentials from Dhaka — every item checked and photographed honestly.",
    phone: "+880 1712-345678",
    address: "Dhanmondi, Dhaka",
    createdDaysAgo: 125,
  },
  {
    key: "nusrat",
    name: "Nusrat Jahan",
    email: "nusrat@bechedaw.com",
    password: "Buyer@1234",
    role: "user",
    phone: "+880 1713-456789",
    address: "Gulshan 1, Dhaka",
    createdDaysAgo: 135,
  },
  {
    key: "farhana",
    name: "Farhana Islam",
    email: "farhana@bechedaw.com",
    password: "Buyer@1234",
    role: "user",
    phone: "+880 1715-678901",
    address: "Narayanganj, Dhaka",
    createdDaysAgo: 12,
  },
  {
    key: "sabbir",
    name: "Sabbir Ahmed",
    email: "sabbir@bechedaw.com",
    password: "Seller@1234",
    role: "seller",
    sellerStatus: "pending",
    phone: "+880 1714-567890",
    address: "Mirpur, Dhaka",
    createdDaysAgo: 3,
  },
  {
    key: "kamal",
    name: "Kamal Hossain",
    email: "kamal@bechedaw.com",
    password: "Seller@1234",
    role: "seller",
    sellerStatus: "rejected",
    phone: "+880 1716-789012",
    address: "Khulna, Bangladesh",
    createdDaysAgo: 15,
  },
];

const CATEGORIES = [
  { name: "Electronics", description: "Phones, laptops, cameras, audio gear and other gadgets." },
  { name: "Furniture", description: "Sofas, tables, wardrobes, chairs and home furnishings." },
  { name: "Vehicles", description: "Cars, motorcycles, bicycles and spare parts." },
  { name: "Books", description: "Textbooks, novels, academic notes and stationery." },
  { name: "Fashion", description: "Clothing, shoes, bags and accessories." },
  { name: "Home Appliances", description: "Kitchen appliances, fans, ACs, washing machines and more." },
];

const LISTINGS: ListingDef[] = [
  /* ---------------- Second Life Electronics (approved) ---------------- */
  {
    key: "canon",
    title: "Used Canon EOS 200D Camera",
    description:
      "Gently used Canon EOS 200D with the 18–55mm kit lens, charger and original box. Shutter count under 9k, sensor is clean and every button works perfectly.",
    images: [IMG.camera],
    price: 24500,
    category: "Electronics",
    condition: "used",
    location: "Dhaka",
    seller: "seller",
    status: "approved",
    featured: true,
    views: 186,
    createdDaysAgo: 6,
  },
  {
    key: "headphones",
    title: "Wireless Over-Ear Headphones",
    description:
      "Over-ear wireless Bluetooth headphones with active noise cancellation and 30-hour battery. Comes with the travel pouch and charging cable.",
    images: [IMG.headphones],
    price: 7200,
    category: "Electronics",
    condition: "like-new",
    location: "Dhaka",
    seller: "seller",
    status: "approved",
    views: 92,
    createdDaysAgo: 14,
  },
  {
    key: "controller",
    title: "DualShock 4 Wireless Controller",
    description:
      "Genuine DualShock 4 controller for PS4 and PC. Sticks are tight with no drift and all buttons tested. Charging cable included.",
    images: [IMG.controller],
    price: 5800,
    category: "Electronics",
    condition: "like-new",
    location: "Dhaka",
    seller: "seller",
    status: "approved",
    views: 47,
    createdDaysAgo: 17,
  },
  {
    key: "speaker",
    title: "JBL Flip 5 Bluetooth Speaker",
    description:
      "JBL Flip 5 portable Bluetooth speaker in great shape. Loud, clear sound with deep bass and 12 hours of playtime. Charging cable included.",
    images: [IMG.speaker],
    price: 6200,
    category: "Electronics",
    condition: "used",
    location: "Dhaka",
    seller: "seller",
    status: "approved",
    views: 88,
    createdDaysAgo: 10,
  },
  {
    key: "applewatch",
    title: "Apple Watch Series 6 (44mm)",
    description:
      "Apple Watch Series 6 (44mm, GPS) with midnight sport band and magnetic charger. Screen has no scratches; battery health is 89%.",
    images: [IMG.smartwatch],
    price: 14500,
    category: "Electronics",
    condition: "used",
    location: "Dhaka",
    seller: "seller",
    status: "approved",
    views: 126,
    createdDaysAgo: 7,
  },
  {
    key: "bicycle",
    title: "Urban Hybrid Bicycle",
    description:
      "Single-speed city bicycle with a lightweight alloy frame, comfortable saddle and new tyres. Just serviced — ready to ride around town.",
    images: [IMG.bicycle],
    price: 14500,
    category: "Vehicles",
    condition: "used",
    location: "Dhaka",
    seller: "seller",
    status: "approved",
    featured: true,
    views: 163,
    createdDaysAgo: 8,
  },
  {
    key: "yamaha",
    title: "Yamaha R15 V3 (2019)",
    description:
      "Yamaha R15 V3 (2019) in excellent condition. Well maintained at the authorised service centre, all papers up to date, tyres around 70%. Serious buyers only.",
    images: [IMG.motorcycle],
    price: 185000,
    category: "Vehicles",
    condition: "used",
    location: "Chattogram",
    seller: "seller",
    status: "approved",
    views: 210,
    createdDaysAgo: 11,
  },
  {
    key: "calculus",
    title: "Calculus Textbook (10th Edition)",
    description:
      "Calculus textbook (10th edition) used for one semester. Covers are intact with light highlighting in the first three chapters.",
    images: [IMG.calculus],
    price: 600,
    category: "Books",
    condition: "used",
    location: "Khulna",
    seller: "seller",
    status: "approved",
    views: 48,
    createdDaysAgo: 60,
  },
  {
    key: "atomic",
    title: "Atomic Habits – Paperback",
    description:
      "Atomic Habits paperback by James Clear in like-new condition. No pen marks, no torn pages — only read once.",
    images: [IMG.atomic],
    price: 520,
    category: "Books",
    condition: "like-new",
    location: "Dhaka",
    seller: "seller",
    status: "approved",
    views: 71,
    createdDaysAgo: 12,
  },
  {
    key: "highermath",
    title: "Higher Math Solution – Class 12",
    description:
      "Higher Math Solution for Class 12 with all chapters included. Slight wear on the cover, pages are clean and complete.",
    images: [IMG.higherMath],
    price: 450,
    category: "Books",
    condition: "used",
    location: "Rajshahi",
    seller: "seller",
    status: "approved",
    views: 33,
    createdDaysAgo: 33,
  },

  /* ---------------- Second Life Electronics (sold / pending / rejected) ---------------- */
  {
    key: "macbook",
    title: "MacBook Air M1 (2020)",
    description:
      "MacBook Air M1 (2020) with 8GB RAM and 256GB SSD. Battery health 91%, comes with original charger and box. No dents, screen is flawless.",
    images: [IMG.macbookFront, IMG.macbookDesk],
    price: 65000,
    category: "Electronics",
    condition: "refurbished",
    location: "Sylhet",
    seller: "seller",
    status: "sold",
    views: 240,
    createdDaysAgo: 92,
  },
  {
    key: "iphone",
    title: "iPhone 13 like new",
    description:
      "iPhone 13 128GB in like-new condition with box and cable. Battery health 89%, Face ID works, no scratches on the screen or back.",
    images: [IMG.iphone],
    price: 52000,
    category: "Electronics",
    condition: "like-new",
    location: "Chattogram",
    seller: "seller",
    status: "sold",
    views: 300,
    createdDaysAgo: 65,
  },
  {
    key: "samsung",
    title: "Samsung Galaxy S21 Used",
    description:
      "Samsung Galaxy S21 5G (128GB) with a fresh screen protector and clear case. Minor scuff on the frame, everything works perfectly.",
    images: [IMG.samsung],
    price: 23000,
    category: "Electronics",
    condition: "used",
    location: "Dhaka",
    seller: "seller",
    status: "sold",
    views: 120,
    createdDaysAgo: 50,
  },
  {
    key: "dining",
    title: "Wooden Dining Table",
    description:
      "Solid wood six-seater dining table with a warm walnut finish. Normal signs of family use on the surface, no wobble and no cracks.",
    images: [IMG.diningTable],
    price: 12000,
    category: "Furniture",
    condition: "used",
    location: "Dhaka",
    seller: "seller",
    status: "sold",
    views: 145,
    createdDaysAgo: 26,
  },
  {
    key: "desk",
    title: "Standing Desk New",
    description:
      "Brand new height-adjustable standing desk, 120cm wide, with a built-in cable tray and memory controller. Box opened only for inspection.",
    images: [IMG.standingDesk, IMG.standingDeskAlt],
    price: 18500,
    category: "Furniture",
    condition: "new",
    location: "Rajshahi",
    seller: "seller",
    status: "sold",
    views: 224,
    createdDaysAgo: 19,
  },
  {
    key: "prohero",
    title: "Programming Hero Book",
    description:
      "Programming Hero book in almost-new condition. Every chapter is intact and clean, perfect for anyone starting web development.",
    images: [IMG.programmingBook],
    price: 850,
    category: "Books",
    condition: "like-new",
    location: "Dhaka",
    seller: "seller",
    status: "sold",
    views: 96,
    createdDaysAgo: 118,
  },
  {
    key: "ps5",
    title: "PlayStation 5 – Disc Edition",
    description:
      "PlayStation 5 Disc Edition with one DualSense controller and all cables. Bought last year, barely used after the first month — runs silent.",
    images: [IMG.ps5],
    price: 62000,
    category: "Electronics",
    condition: "used",
    location: "Dhaka",
    seller: "seller",
    status: "sold",
    views: 188,
    createdDaysAgo: 5,
  },
  {
    key: "gamingpc",
    title: "Gaming PC – RTX 3060",
    description:
      "Gaming PC with Ryzen 5 5600, RTX 3060 12GB, 16GB RAM and a 512GB NVMe SSD. RGB cabinet, runs every modern title at 1080p high settings.",
    images: [IMG.gamingPc],
    price: 78000,
    category: "Electronics",
    condition: "used",
    location: "Dhaka",
    seller: "seller",
    status: "pending",
    views: 0,
    createdDaysAgo: 1,
  },
  {
    key: "sleeve",
    title: "Laptop Sleeve 14 inch",
    description:
      "14-inch laptop sleeve with soft inner lining and a front pocket for chargers. Brand new, never used.",
    images: [IMG.macbookDesk],
    price: 900,
    category: "Electronics",
    condition: "new",
    location: "Dhaka",
    seller: "seller",
    status: "rejected",
    views: 0,
    createdDaysAgo: 3,
    rejectionReason:
      "The photos do not show the actual sleeve. Upload real photos of the item and submit it again.",
  },

  /* ---------------- Rima's Preloved Studio (approved) ---------------- */
  {
    key: "saree",
    title: "Purple Silk Party Saree",
    description:
      "Purple silk party saree with gold zari border and matching blouse piece. Worn once at a family wedding, dry-cleaned and stored carefully.",
    images: [IMG.saree],
    price: 3200,
    category: "Fashion",
    condition: "like-new",
    location: "Dhaka",
    seller: "rima",
    status: "approved",
    featured: true,
    views: 132,
    createdDaysAgo: 6,
  },
  {
    key: "biker",
    title: "Black Leather Biker Jacket",
    description:
      "Classic black leather biker jacket with zip pockets and a belted waist. Size M, genuine leather, lovely worn-in look with no tears.",
    images: [IMG.bikerJacket],
    price: 4500,
    category: "Fashion",
    condition: "used",
    location: "Dhaka",
    seller: "rima",
    status: "approved",
    views: 87,
    createdDaysAgo: 15,
  },
  {
    key: "handbag",
    title: "Red Leather Handbag",
    description:
      "Red leather handbag with silver clasp and adjustable shoulder strap. Roomy enough for a tablet, wallet and umbrella; only light wear at the base.",
    images: [IMG.handbag],
    price: 2800,
    category: "Fashion",
    condition: "used",
    location: "Dhaka",
    seller: "rima",
    status: "approved",
    views: 64,
    createdDaysAgo: 21,
  },
  {
    key: "sneakers",
    title: "Nike Air Max Sneakers (UK 9)",
    description:
      "Nike Air Max sneakers in white and orange, UK size 9. Worn twice indoors, soles are spotless and the original box is included.",
    images: [IMG.sneakers],
    price: 4200,
    category: "Fashion",
    condition: "like-new",
    location: "Dhaka",
    seller: "rima",
    status: "approved",
    views: 73,
    createdDaysAgo: 9,
  },
  {
    key: "fridge",
    title: "Retro Mini Fridge – Teal",
    description:
      "Retro-style compact refrigerator in teal, 4.5 cu ft. Cooling is excellent and the seal is tight; a few cosmetic marks on the side.",
    images: [IMG.retroFridge],
    price: 9800,
    category: "Home Appliances",
    condition: "refurbished",
    location: "Dhaka",
    seller: "rima",
    status: "approved",
    featured: true,
    views: 118,
    createdDaysAgo: 9,
  },
  {
    key: "washer",
    title: "Front-Load Washing Machine 7kg",
    description:
      "7kg front-load washing machine, fully working with inlet pipe and manual. Upgraded to a larger one, so it is looking for a new home.",
    images: [IMG.washingMachine],
    price: 28500,
    category: "Home Appliances",
    condition: "used",
    location: "Dhaka",
    seller: "rima",
    status: "approved",
    views: 151,
    createdDaysAgo: 20,
  },
  {
    key: "oven",
    title: "Countertop Toaster Oven",
    description:
      "Countertop toaster oven with two heating elements and a baking tray. Used only a handful of times, heating is fast and even.",
    images: [IMG.toasterOven],
    price: 5400,
    category: "Home Appliances",
    condition: "like-new",
    location: "Dhaka",
    seller: "rima",
    status: "approved",
    views: 43,
    createdDaysAgo: 25,
  },
  {
    key: "chair",
    title: "Beige Lounge Accent Chair",
    description:
      "Beige lounge accent chair with a wooden swivel base. Fabric is clean with no stains; a comfortable reading corner piece.",
    images: [IMG.loungeChair],
    price: 6500,
    category: "Furniture",
    condition: "used",
    location: "Dhaka",
    seller: "rima",
    status: "approved",
    views: 58,
    createdDaysAgo: 28,
  },
  {
    key: "bedside",
    title: "Oak Bedside Table",
    description:
      "Oak bedside table with an open shelf and two drawers. Sturdy build, minor marks on top that polish out easily.",
    images: [IMG.bedsideTable],
    price: 4800,
    category: "Furniture",
    condition: "used",
    location: "Dhaka",
    seller: "rima",
    status: "approved",
    views: 41,
    createdDaysAgo: 13,
  },
  {
    key: "loveseat",
    title: "Rust Fabric Loveseat Sofa",
    description:
      "Rust-orange two-seater fabric sofa with a soft quilted cushion. Very comfortable, pet-free home, covers are removable and washable.",
    images: [IMG.loveseat],
    price: 15500,
    category: "Furniture",
    condition: "like-new",
    location: "Dhaka",
    seller: "rima",
    status: "approved",
    views: 95,
    createdDaysAgo: 19,
  },
  {
    key: "cabinet",
    title: "Wooden Wall Storage Cabinet",
    description:
      "Tall wooden wall storage cabinet with mirrored doors and five shelves. Great for toiletries or a compact pantry; mounted once.",
    images: [IMG.wallCabinet],
    price: 7500,
    category: "Furniture",
    condition: "used",
    location: "Dhaka",
    seller: "rima",
    status: "approved",
    views: 52,
    createdDaysAgo: 24,
  },

  /* ---------------- Rima's Preloved Studio (sold / pending) ---------------- */
  {
    key: "bomber",
    title: "Brown Bomber Jacket",
    description:
      "Brown bomber jacket with ribbed cuffs and two zip pockets. Size L, worn a few times and still looks brand new.",
    images: [IMG.bomberJacket],
    price: 2300,
    category: "Fashion",
    condition: "like-new",
    location: "Dhaka",
    seller: "rima",
    status: "sold",
    views: 64,
    createdDaysAgo: 80,
  },
  {
    key: "sofa",
    title: "Teal Velvet 3-Seater Sofa",
    description:
      "Teal velvet three-seater sofa with solid wood legs. Cushions are plush with no sagging; a small faded spot on the left arm (see photos).",
    images: [IMG.velvetSofa],
    price: 26000,
    category: "Furniture",
    condition: "used",
    location: "Dhaka",
    seller: "rima",
    status: "sold",
    views: 174,
    createdDaysAgo: 35,
  },
  {
    key: "vacuum",
    title: "Robot Vacuum Cleaner",
    description:
      "Like-new robot vacuum cleaner with a charging dock, remote and spare brushes. Picks up dust and pet hair on tiles and low-pile carpets.",
    images: [IMG.robotVacuum],
    price: 21000,
    category: "Home Appliances",
    condition: "like-new",
    location: "Narayanganj",
    seller: "rima",
    status: "pending",
    views: 0,
    createdDaysAgo: 1,
  },
];

const ADDRESSES: Record<"buyer" | "nusrat", string> = {
  buyer: "House 12, Road 5, Uttara Sector 7, Dhaka 1230",
  nusrat: "Flat 4B, Road 11, Gulshan 1, Dhaka 1212",
};

/**
 * Orders in every lifecycle state (timeline events listed oldest → newest
 * in the order the helpers below expect: pending, confirmed, shipped …).
 */
const ORDERS: OrderDef[] = [
  /* -------- Test Buyer (buyer@bechedaw.com) -------- */
  {
    key: "macbook",
    buyer: "buyer",
    listing: "macbook",
    createdDaysAgo: 78,
    updatedDaysAgo: 74,
    status: "delivered",
    paymentStatus: "paid",
    history: [
      { status: "pending", by: "buyer", daysAgo: 78 },
      { status: "confirmed", by: "stripe", daysAgo: 78 },
      { status: "shipped", by: "seller", daysAgo: 76 },
      { status: "delivered", by: "buyer", daysAgo: 74 },
    ],
    payment: { status: "paid", daysAgo: 78 },
    review: {
      rating: 5,
      comment:
        "MacBook arrived in pristine condition — battery health 94% and not a single scratch. The seller answered every question before I paid.",
      daysAgo: 73,
    },
  },
  {
    key: "iphone",
    buyer: "buyer",
    listing: "iphone",
    createdDaysAgo: 34,
    updatedDaysAgo: 30,
    status: "delivered",
    paymentStatus: "paid",
    history: [
      { status: "pending", by: "buyer", daysAgo: 34 },
      { status: "confirmed", by: "stripe", daysAgo: 34 },
      { status: "shipped", by: "seller", daysAgo: 32 },
      { status: "delivered", by: "buyer", daysAgo: 30 },
    ],
    payment: { status: "paid", daysAgo: 34 },
    review: {
      rating: 5,
      comment: "iPhone exactly as described, fast shipping. Great seller!",
      daysAgo: 29,
    },
  },
  {
    key: "samsung",
    buyer: "buyer",
    listing: "samsung",
    createdDaysAgo: 22,
    updatedDaysAgo: 20,
    status: "refunded",
    paymentStatus: "refunded",
    history: [
      { status: "pending", by: "buyer", daysAgo: 22 },
      { status: "confirmed", by: "stripe", daysAgo: 22 },
      { status: "refunded", by: "admin", daysAgo: 20 },
    ],
    payment: { status: "refunded", daysAgo: 22, updatedDaysAgo: 20 },
  },
  {
    key: "dining",
    buyer: "buyer",
    listing: "dining",
    createdDaysAgo: 10,
    updatedDaysAgo: 7,
    status: "delivered",
    paymentStatus: "paid",
    // Delivered by the seller; the buyer has not written a review yet.
    history: [
      { status: "pending", by: "buyer", daysAgo: 10 },
      { status: "confirmed", by: "stripe", daysAgo: 10 },
      { status: "shipped", by: "seller", daysAgo: 8 },
      { status: "delivered", by: "seller", daysAgo: 7 },
    ],
    payment: { status: "paid", daysAgo: 10 },
  },
  {
    key: "desk",
    buyer: "buyer",
    listing: "desk",
    createdDaysAgo: 2,
    updatedDaysAgo: 1,
    status: "shipped",
    paymentStatus: "paid",
    history: [
      { status: "pending", by: "buyer", daysAgo: 2 },
      { status: "confirmed", by: "stripe", daysAgo: 2 },
      { status: "shipped", by: "seller", daysAgo: 1 },
    ],
    payment: { status: "paid", daysAgo: 2 },
  },
  {
    key: "canon",
    buyer: "buyer",
    listing: "canon",
    createdDaysAgo: 1,
    updatedDaysAgo: 1,
    status: "pending",
    paymentStatus: "unpaid",
    history: [{ status: "pending", by: "buyer", daysAgo: 1 }],
  },
  {
    key: "calculus",
    buyer: "buyer",
    listing: "calculus",
    createdDaysAgo: 12,
    updatedDaysAgo: 12,
    status: "cancelled",
    paymentStatus: "unpaid",
    history: [
      { status: "pending", by: "buyer", daysAgo: 12 },
      { status: "cancelled", by: "buyer", daysAgo: 12 },
    ],
  },

  /* -------- Nusrat Jahan (nusrat@bechedaw.com) -------- */
  {
    key: "prohero",
    buyer: "nusrat",
    listing: "prohero",
    createdDaysAgo: 100,
    updatedDaysAgo: 97,
    status: "delivered",
    paymentStatus: "paid",
    history: [
      { status: "pending", by: "buyer", daysAgo: 100 },
      { status: "confirmed", by: "stripe", daysAgo: 100 },
      { status: "shipped", by: "seller", daysAgo: 98 },
      { status: "delivered", by: "buyer", daysAgo: 97 },
    ],
    payment: { status: "paid", daysAgo: 100 },
    review: {
      rating: 4,
      comment:
        "Book was almost new and the chapters I needed were spotless. Delivery took a day longer than I expected, but worth it.",
      daysAgo: 96,
    },
  },
  {
    key: "bomber",
    buyer: "nusrat",
    listing: "bomber",
    createdDaysAgo: 65,
    updatedDaysAgo: 61,
    status: "delivered",
    paymentStatus: "paid",
    history: [
      { status: "pending", by: "buyer", daysAgo: 65 },
      { status: "confirmed", by: "stripe", daysAgo: 65 },
      { status: "shipped", by: "seller", daysAgo: 63 },
      { status: "delivered", by: "buyer", daysAgo: 61 },
    ],
    payment: { status: "paid", daysAgo: 65 },
    review: {
      rating: 5,
      comment:
        "Jacket looks brand new — fits exactly like the size chart she shared. Really happy with this purchase!",
      daysAgo: 60,
    },
  },
  {
    key: "sofa",
    buyer: "nusrat",
    listing: "sofa",
    createdDaysAgo: 2,
    updatedDaysAgo: 1,
    status: "shipped",
    paymentStatus: "paid",
    history: [
      { status: "pending", by: "buyer", daysAgo: 2 },
      { status: "confirmed", by: "stripe", daysAgo: 2 },
      { status: "shipped", by: "seller", daysAgo: 1 },
    ],
    payment: { status: "paid", daysAgo: 2 },
  },
  {
    key: "ps5",
    buyer: "nusrat",
    listing: "ps5",
    createdDaysAgo: 1,
    updatedDaysAgo: 1,
    status: "confirmed",
    paymentStatus: "paid",
    history: [
      { status: "pending", by: "buyer", daysAgo: 1 },
      { status: "confirmed", by: "stripe", daysAgo: 1 },
    ],
    payment: { status: "paid", daysAgo: 1 },
  },
  {
    key: "chair",
    buyer: "nusrat",
    listing: "chair",
    createdDaysAgo: 7,
    updatedDaysAgo: 7,
    status: "cancelled",
    paymentStatus: "unpaid",
    history: [
      { status: "pending", by: "buyer", daysAgo: 7 },
      { status: "cancelled", by: "buyer", daysAgo: 7 },
    ],
  },
];

type ApplicationDef = {
  user: UserKey;
  businessName: string;
  businessDescription: string;
  status: "pending" | "approved" | "rejected";
  createdDaysAgo: number;
  reviewedDaysAgo?: number;
  rejectionReason?: string;
};

const APPLICATIONS: ApplicationDef[] = [
  {
    user: "seller",
    businessName: "Second Life Electronics",
    businessDescription: "Quality pre-owned gadgets with a 7-day check.",
    status: "approved",
    createdDaysAgo: 146,
    reviewedDaysAgo: 144,
  },
  {
    user: "rima",
    businessName: "Rima's Preloved Studio",
    businessDescription:
      "Handpicked fashion, furniture and home essentials from Dhaka — every item checked and photographed honestly.",
    status: "approved",
    createdDaysAgo: 123,
    reviewedDaysAgo: 121,
  },
  {
    user: "nusrat",
    businessName: "Nusrat's Book Nook",
    businessDescription:
      "Pre-loved academic books, novels and stationery for students in Gulshan and Banani. Every book is cleaned and described honestly.",
    status: "pending",
    createdDaysAgo: 2,
  },
  {
    user: "farhana",
    businessName: "Farhana Fashion House",
    businessDescription:
      "Handmade kurtis, sarees and accessories sourced directly from local boutiques in Narayanganj.",
    status: "rejected",
    createdDaysAgo: 10,
    reviewedDaysAgo: 9,
    rejectionReason:
      "The uploaded document was blurry. Please re-upload a clear photo of your NID and apply again.",
  },
];

const DOCUMENT_FILE = "demo-nid-sample.svg";

const SAMPLE_DOCUMENT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="440" viewBox="0 0 720 440">
  <rect width="720" height="440" rx="18" fill="#0f3d3a"/>
  <rect x="26" y="26" width="668" height="388" rx="12" fill="#fbf7ee"/>
  <text x="56" y="88" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="700" fill="#0f3d3a">Bechedaw.com — Sample Seller Document</text>
  <text x="56" y="118" font-family="Arial, Helvetica, sans-serif" font-size="15" fill="#5b6b68">Attached by the seller with a "Become a Seller" application for demo purposes.</text>
  <rect x="56" y="150" width="150" height="180" rx="10" fill="#e7ddc8"/>
  <circle cx="131" cy="215" r="36" fill="#c9bda4"/>
  <rect x="86" y="262" width="90" height="46" rx="18" fill="#c9bda4"/>
  <rect x="238" y="160" width="420" height="16" rx="8" fill="#dfe7e3"/>
  <rect x="238" y="194" width="360" height="16" rx="8" fill="#dfe7e3"/>
  <rect x="238" y="228" width="390" height="16" rx="8" fill="#dfe7e3"/>
  <rect x="238" y="262" width="300" height="16" rx="8" fill="#dfe7e3"/>
  <rect x="238" y="296" width="250" height="16" rx="8" fill="#dfe7e3"/>
  <rect x="56" y="356" width="608" height="34" rx="8" fill="#fde8c8"/>
  <text x="360" y="378" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="700" fill="#8a5a12">SAMPLE DOCUMENT — NOT A REAL ID CARD</text>
</svg>
`;

/* ------------------------------------------------------------------ */
/* Seeding                                                             */
/* ------------------------------------------------------------------ */

export type DemoSeedSummary = {
  users: number;
  categories: number;
  listings: number;
  orders: number;
  payments: number;
  reviews: number;
  sellerApplications: number;
  notifications: number;
  messages: number;
};

function taka(amount: number): string {
  return amount.toLocaleString("en-US");
}

/** Wipes the demo collections and writes the clean dataset. */
export async function seedDemoData(): Promise<DemoSeedSummary> {
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB must be connected before running the demo seed.");

  /* 0. Preserve accounts that are NOT part of the demo dataset (e.g. the
   *    developer's own registration): users, their login credentials and
   *    sessions survive the reset untouched. */
  const demoEmails = DEMO_USERS.map((u) => u.email);
  const foreignUsers = await db
    .collection("user")
    .find({ email: { $nin: demoEmails } })
    .toArray();
  const foreignIds = foreignUsers.map((u) => u._id);
  const [foreignAccounts, foreignSessions] = await Promise.all([
    db.collection("account").find({ userId: { $in: foreignIds } }).toArray(),
    db.collection("session").find({ userId: { $in: foreignIds } }).toArray(),
  ]);

  /* 1. Wipe all business data (keep BetterAuth `jwks` signing keys). */
  for (const name of DEMO_COLLECTIONS) {
    await db.collection(name).deleteMany({});
  }

  /* 2. Uploads folder: replace old test documents with a sample document. */
  const uploadsDir = path.join(process.cwd(), "uploads");
  fs.rmSync(uploadsDir, { recursive: true, force: true });
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.writeFileSync(path.join(uploadsDir, DOCUMENT_FILE), SAMPLE_DOCUMENT_SVG, "utf8");

  /* 3. Users + BetterAuth credential accounts. */
  const userIds = {} as Record<UserKey, Types.ObjectId>;
  const userDocs: Record<string, unknown>[] = [];
  const accountDocs: Record<string, unknown>[] = [];

  for (const u of DEMO_USERS) {
    const _id = new Types.ObjectId();
    userIds[u.key] = _id;
    const createdAt = daysAgo(u.createdDaysAgo);
    userDocs.push({
      _id,
      name: u.name,
      email: u.email,
      emailVerified: true,
      image: "",
      phone: u.phone,
      address: u.address,
      role: u.role,
      ...(u.sellerStatus ? { sellerStatus: u.sellerStatus } : {}),
      businessName: u.businessName ?? "",
      businessDescription: u.businessDescription ?? "",
      isBanned: false,
      wishlist: [],
      createdAt,
      updatedAt: createdAt,
    });

    // BetterAuth stores the scrypt password hash in the `account` collection.
    const password = await hashPassword(u.password);
    accountDocs.push({
      _id: new Types.ObjectId(),
      userId: _id,
      accountId: String(_id),
      providerId: "credential",
      password,
      createdAt,
      updatedAt: createdAt,
    });
  }

  /* 4. Categories. */
  const categoryIds = {} as Record<string, Types.ObjectId>;
  const categoryCreatedAt = daysAgo(180);
  const categoryDocs = CATEGORIES.map((c) => {
    const _id = new Types.ObjectId();
    categoryIds[c.name] = _id;
    return {
      _id,
      name: c.name,
      description: c.description,
      image: "",
      isActive: true,
      createdAt: categoryCreatedAt,
      updatedAt: categoryCreatedAt,
    };
  });

  /* 5. Listings. */
  const listingInfo = {} as Record<
    string,
    {
      _id: Types.ObjectId;
      title: string;
      price: number;
      images: string[];
      seller: "seller" | "rima";
      sellerId: Types.ObjectId;
      description: string;
      category: string;
      status: ListingStatus;
      createdDaysAgo: number;
      rejectionReason?: string;
    }
  >;
  const listingDocs: Record<string, unknown>[] = [];

  for (const l of LISTINGS) {
    const _id = new Types.ObjectId();
    const createdAt = daysAgo(l.createdDaysAgo);
    const sellerId = userIds[l.seller];
    listingInfo[l.key] = {
      _id,
      title: l.title,
      price: l.price,
      images: l.images,
      seller: l.seller,
      sellerId,
      description: l.description,
      category: l.category,
      status: l.status,
      createdDaysAgo: l.createdDaysAgo,
      rejectionReason: l.rejectionReason,
    };
    listingDocs.push({
      _id,
      title: l.title,
      description: l.description,
      images: l.images,
      price: l.price,
      categoryId: categoryIds[l.category],
      condition: l.condition,
      location: l.location,
      sellerId,
      status: l.status,
      isFeatured: l.featured ?? false,
      views: l.views,
      createdAt,
      updatedAt: createdAt,
    });
  }

  /* 6. Wishlist (saved listings for the test buyer). */
  const buyerDoc = userDocs.find((u) => u.email === "buyer@bechedaw.com");
  if (buyerDoc) {
    buyerDoc.wishlist = [listingInfo.headphones._id, listingInfo.fridge._id];
  }
  const nusratDoc = userDocs.find((u) => u.email === "nusrat@bechedaw.com");
  if (nusratDoc) {
    nusratDoc.wishlist = [listingInfo.sneakers._id];
  }

  /* 7. Orders, payments, reviews and notifications. */
  const orderDocs: Record<string, unknown>[] = [];
  const paymentDocs: Record<string, unknown>[] = [];
  const reviewDocs: Record<string, unknown>[] = [];
  const notificationDocs: Record<string, unknown>[] = [];

  const addNotification = (
    userId: Types.ObjectId,
    type: string,
    title: string,
    message: string,
    link: string,
    at: Date,
    isRead?: boolean,
  ) => {
    notificationDocs.push({
      _id: new Types.ObjectId(),
      userId,
      type,
      title,
      message,
      // Older notifications are already read; anything from the last five
      // days stays unread so the bell badge has something to show.
      isRead: isRead ?? NOW - at.getTime() > 5 * DAY_MS,
      link,
      createdAt: at,
      updatedAt: at,
    });
  };

  for (const def of ORDERS) {
    const listing = listingInfo[def.listing];
    const orderId = new Types.ObjectId();
    const buyerId = userIds[def.buyer];
    const sellerId = listing.sellerId;
    const amount = listing.price;
    const amountText = taka(amount);

    orderDocs.push({
      _id: orderId,
      buyerId,
      sellerId,
      listingId: listing._id,
      amount,
      listingTitle: listing.title,
      listingImage: listing.images[0],
      listingPrice: amount,
      status: def.status,
      paymentStatus: def.paymentStatus,
      shippingAddress: ADDRESSES[def.buyer],
      statusHistory: def.history.map((ev) => ({
        status: ev.status,
        at: daysAgo(ev.daysAgo),
        by: ev.by,
      })),
      createdAt: daysAgo(def.createdDaysAgo),
      updatedAt: daysAgo(def.updatedDaysAgo),
    });

    // Seller is notified as soon as the order is placed.
    addNotification(
      sellerId,
      "order_placed",
      "New order received",
      `A buyer ordered "${listing.title}" (Tk ${amountText}).`,
      "/dashboard/seller/sales",
      daysAgo(def.createdDaysAgo),
    );

    if (def.payment) {
      const paidAt = daysAgo(def.payment.daysAgo);
      const paymentUpdatedAt = daysAgo(def.payment.updatedDaysAgo ?? def.payment.daysAgo);
      paymentDocs.push({
        _id: new Types.ObjectId(),
        orderId,
        transactionId: `cs_test_demo_${def.key}`,
        amount,
        method: "stripe",
        status: def.payment.status,
        gatewayResponse: {
          eventId: `evt_demo_${def.key}`,
          paymentIntent: `pi_demo_${def.key}`,
        },
        createdAt: paidAt,
        updatedAt: paymentUpdatedAt,
      });

      addNotification(
        sellerId,
        "payment_success",
        "Payment received",
        `Payment for "${listing.title}" (Tk ${amountText}) was confirmed. Ship the item!`,
        "/dashboard/seller/sales",
        paidAt,
      );
      addNotification(
        buyerId,
        "payment_success",
        "Payment successful",
        `You paid Tk ${amountText} for "${listing.title}".`,
        "/dashboard/user/orders",
        paidAt,
      );
    }

    for (const ev of def.history) {
      if (ev.status !== "shipped" && ev.status !== "delivered" && ev.status !== "cancelled" && ev.status !== "refunded") {
        continue;
      }
      const at = daysAgo(ev.daysAgo);
      const message = `Order for "${listing.title}" is now "${ev.status}".`;

      if (ev.status === "shipped") {
        addNotification(
          buyerId,
          "order_status_changed",
          "Order shipped",
          message,
          "/dashboard/user/orders",
          at,
        );
      } else if (ev.status === "delivered") {
        if (ev.by === "buyer") {
          addNotification(
            sellerId,
            "order_status_changed",
            "Order delivered",
            message,
            "/dashboard/seller/sales",
            at,
          );
        } else {
          addNotification(
            buyerId,
            "order_status_changed",
            "Order delivered",
            message,
            "/dashboard/user/orders",
            at,
          );
        }
      } else if (ev.status === "cancelled") {
        if (ev.by === "buyer") {
          addNotification(
            sellerId,
            "order_status_changed",
            "Order cancelled",
            message,
            "/dashboard/seller/sales",
            at,
          );
        } else {
          addNotification(
            buyerId,
            "order_status_changed",
            "Order cancelled",
            message,
            "/dashboard/user/orders",
            at,
          );
        }
      } else if (ev.status === "refunded") {
        addNotification(
          buyerId,
          "order_status_changed",
          "Order refunded",
          message,
          "/dashboard/user/orders",
          at,
        );
        addNotification(
          sellerId,
          "order_status_changed",
          "Order refunded",
          message,
          "/dashboard/seller/sales",
          at,
        );
      }
    }

    if (def.review) {
      const reviewAt = daysAgo(def.review.daysAgo);
      reviewDocs.push({
        _id: new Types.ObjectId(),
        orderId,
        reviewerId: buyerId,
        sellerId,
        listingId: listing._id,
        rating: def.review.rating,
        comment: def.review.comment,
        createdAt: reviewAt,
        updatedAt: reviewAt,
      });
      addNotification(
        sellerId,
        "review_received",
        "New review received",
        `You got ${def.review.rating}★ for "${listing.title}".`,
        "/dashboard/seller",
        reviewAt,
      );
    }
  }

  /* 8. Listing moderation notifications (recent listings only). */
  for (const listing of Object.values(listingInfo)) {
    const createdAt = daysAgo(listing.createdDaysAgo);
    if (listing.status === "approved" || listing.status === "sold") {
      if (listing.createdDaysAgo <= 15) {
        addNotification(
          listing.sellerId,
          "listing_approved",
          "Listing approved",
          `Your listing "${listing.title}" is now live on the marketplace.`,
          "/dashboard/seller/listings",
          createdAt,
        );
      }
    } else if (listing.status === "rejected") {
      addNotification(
        listing.sellerId,
        "listing_rejected",
        "Listing needs work",
        `Your listing "${listing.title}" was rejected.${listing.rejectionReason ? ` Reason: ${listing.rejectionReason}` : ""}`,
        "/dashboard/seller/listings",
        createdAt,
      );
    }
  }

  /* 9. Seller applications + their decision notifications. */
  const adminId = userIds.admin;
  const applicationDocs: Record<string, unknown>[] = [];

  for (const app of APPLICATIONS) {
    const userId = userIds[app.user];
    const createdAt = daysAgo(app.createdDaysAgo);
    const reviewedAt = app.reviewedDaysAgo !== undefined ? daysAgo(app.reviewedDaysAgo) : null;
    applicationDocs.push({
      _id: new Types.ObjectId(),
      userId,
      businessName: app.businessName,
      businessDescription: app.businessDescription,
      nidOrDocument: `/uploads/${DOCUMENT_FILE}`,
      status: app.status,
      reviewedBy: app.status === "pending" ? null : adminId,
      reviewedAt,
      rejectionReason: app.rejectionReason ?? "",
      createdAt,
      updatedAt: reviewedAt ?? createdAt,
    });

    if (app.status === "approved" && reviewedAt) {
      addNotification(
        userId,
        "seller_application_approved",
        "Seller application approved",
        "Congratulations! You can now create listings from your seller dashboard.",
        "/dashboard/seller",
        reviewedAt,
        true,
      );
    } else if (app.status === "rejected" && reviewedAt) {
      addNotification(
        userId,
        "seller_application_rejected",
        "Seller application rejected",
        `Your seller application was rejected: ${app.rejectionReason ?? ""}`,
        "/dashboard/user/become-seller",
        reviewedAt,
        true,
      );
    }
  }

  // A rejected seller-role registration (decided from Manage Sellers).
  addNotification(
    userIds.kamal,
    "seller_application_rejected",
    "Seller account not approved",
    "Your seller registration was rejected. Reason: Incomplete business details. You can apply again from the Become a Seller page.",
    "/dashboard/user/become-seller",
    daysAgo(13),
    true,
  );

  /* 9b. Buyer ↔ seller chat threads (optional real-time messaging demo). */
  const messageDocs: Record<string, unknown>[] = [];
  const CHAT_MESSAGES: {
    listing: "canon" | "headphones";
    buyer: UserKey;
    sender: UserKey;
    text: string;
    daysAgo: number;
    /** Set when the other participant has read it; omit for unread demo. */
    readAtDaysAgo?: number;
  }[] = [
    {
      listing: "canon",
      buyer: "nusrat",
      sender: "nusrat",
      text: "Hi! Is the Canon EOS 200D still available?",
      daysAgo: 3,
      readAtDaysAgo: 2.9,
    },
    {
      listing: "canon",
      buyer: "nusrat",
      sender: "seller",
      text: "Yes, it is! Comes with the kit lens, charger and the original box.",
      daysAgo: 2.8,
      readAtDaysAgo: 2.4,
    },
    {
      listing: "canon",
      buyer: "nusrat",
      sender: "nusrat",
      text: "Great. Would you take Tk 23,000 if I pick it up today?",
      daysAgo: 1.2,
      readAtDaysAgo: 1.1,
    },
    {
      listing: "canon",
      buyer: "nusrat",
      sender: "seller",
      text: "I can do 23,500 with the camera bag included. Meet at Dhanmondi?",
      daysAgo: 1,
      // Left unread so the demo account shows a badge.
    },
    {
      listing: "headphones",
      buyer: "buyer",
      sender: "buyer",
      text: "Hello, does the noise cancelling still work well?",
      daysAgo: 4,
      readAtDaysAgo: 3.8,
    },
    {
      listing: "headphones",
      buyer: "buyer",
      sender: "seller",
      text: "Works perfectly — tested it last week. Battery still holds the full 30 hours.",
      daysAgo: 3.7,
      readAtDaysAgo: 3.5,
    },
  ];
  for (const m of CHAT_MESSAGES) {
    const listing = listingInfo[m.listing];
    const createdAt = daysAgo(m.daysAgo);
    messageDocs.push({
      _id: new Types.ObjectId(),
      listingId: listing._id,
      buyerId: userIds[m.buyer],
      sellerId: listing.sellerId,
      senderId: userIds[m.sender],
      text: m.text,
      readAt: m.readAtDaysAgo !== undefined ? daysAgo(m.readAtDaysAgo) : null,
      createdAt,
      updatedAt: createdAt,
    });
  }

  /* 10. Insert everything. */
  await db.collection("user").insertMany(userDocs);
  await db.collection("account").insertMany(accountDocs);
  await db.collection("categories").insertMany(categoryDocs);
  await db.collection("listings").insertMany(listingDocs);
  await db.collection("orders").insertMany(orderDocs);
  await db.collection("payments").insertMany(paymentDocs);
  await db.collection("reviews").insertMany(reviewDocs);
  await db.collection("sellerapplications").insertMany(applicationDocs);
  await db.collection("notifications").insertMany(notificationDocs);
  await db.collection("messages").insertMany(messageDocs);

  /* Re-add the personal (non-demo) accounts captured before the wipe. */
  if (foreignUsers.length > 0) {
    await db.collection("user").insertMany(foreignUsers);
    if (foreignAccounts.length > 0) await db.collection("account").insertMany(foreignAccounts);
    if (foreignSessions.length > 0) await db.collection("session").insertMany(foreignSessions);
    console.log(`   (kept ${foreignUsers.length} non-demo account(s) intact)`);
  }

  return {
    users: userDocs.length,
    categories: categoryDocs.length,
    listings: listingDocs.length,
    orders: orderDocs.length,
    payments: paymentDocs.length,
    reviews: reviewDocs.length,
    sellerApplications: applicationDocs.length,
    notifications: notificationDocs.length,
    messages: messageDocs.length,
  };
}

/** Connects, resets to the clean demo dataset and disconnects. */
export async function runDemoSeed(): Promise<DemoSeedSummary> {
  await connectDB();
  try {
    const summary = await seedDemoData();
    const approved = LISTINGS.filter((l) => l.status === "approved").length;
    console.log("\n✅ Demo dataset ready:");
    console.log(`   users: ${summary.users} (admin 1, approved sellers 2, pending seller 1, rejected seller 1, buyers 3)`);
    console.log(`   categories: ${summary.categories}`);
    console.log(`   listings: ${summary.listings} (${approved} public, ${LISTINGS.filter((l) => l.status === "sold").length} sold, ${LISTINGS.filter((l) => l.status === "pending").length} pending, ${LISTINGS.filter((l) => l.status === "rejected").length} rejected)`);
    console.log(`   orders: ${summary.orders}, payments: ${summary.payments}, reviews: ${summary.reviews}`);
    console.log(`   seller applications: ${summary.sellerApplications}, notifications: ${summary.notifications}`);
    console.log(`   chat messages: ${summary.messages} (2 demo conversations)`);
    console.log("\n   Main logins (see README for all):");
    console.log("   • admin@bechedaw.com  / Admin@1234");
    console.log("   • seller@bechedaw.com / Seller@1234");
    console.log("   • buyer@bechedaw.com  / Buyer@1234");
    return summary;
  } finally {
    await disconnectDB();
  }
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  runDemoSeed().catch((error) => {
    console.error("❌ Demo seed failed:", error);
    process.exitCode = 1;
  });
}
