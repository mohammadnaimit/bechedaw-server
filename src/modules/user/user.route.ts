import { Router } from "express";
import { authenticate, authorize } from "../../middlewares/auth.middleware.js";
import {
  getMe,
  getMyWishlist,
  getUserDetails,
  getUsers,
  setUserBanned,
  setUserSellerStatus,
  toggleWishlist,
  updateMe,
} from "./user.controller.js";

const router = Router();

// Signed-in user's own profile + wishlist (static paths before "/:id")
router.get("/me", authenticate, getMe);
router.patch("/me", authenticate, updateMe);
router.get("/me/wishlist", authenticate, getMyWishlist);
router.post("/me/wishlist/:listingId", authenticate, toggleWishlist);

// Admin user management
router.get("/", authenticate, authorize("admin"), getUsers);
router.get("/:id", authenticate, authorize("admin"), getUserDetails);
router.patch("/:id/ban", authenticate, authorize("admin"), setUserBanned);
router.patch("/:id/seller-status", authenticate, authorize("admin"), setUserSellerStatus);

export default router;
