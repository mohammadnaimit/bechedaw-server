import { Router } from "express";
import {
  authorize,
  authenticate,
  optionalAuth,
  requireApprovedSeller,
  requireSellerOrAdmin,
} from "../../middlewares/auth.middleware.js";
import {
  createListing,
  deleteListing,
  getFeaturedListings,
  getListing,
  getMyListings,
  getListings,
  moderateListing,
  updateListing,
} from "./listing.controller.js";

const router = Router();

// Static paths must be registered before "/:id".
router.get("/", optionalAuth, getListings);
router.get("/featured", getFeaturedListings);
router.get("/mine", authenticate, authorize("seller"), getMyListings);

router.get("/:id", optionalAuth, getListing);

// Seller actions — pending sellers are blocked; admins may also edit/remove.
router.post("/", authenticate, requireApprovedSeller, createListing);
router.patch("/:id", authenticate, requireSellerOrAdmin, updateListing);
router.delete("/:id", authenticate, requireSellerOrAdmin, deleteListing);

// Admin moderation
router.patch("/:id/moderate", authenticate, authorize("admin"), moderateListing);

export default router;
