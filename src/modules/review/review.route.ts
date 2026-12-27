import { Router } from "express";
import { authenticate, authorize } from "../../middlewares/auth.middleware.js";
import {
  createReview,
  deleteReview,
  getAllReviews,
  getListingReviews,
  getMyReviews,
  getSellerReviews,
} from "./review.controller.js";

const router = Router();

// Static paths before parameterised ones
router.get("/", authenticate, authorize("admin"), getAllReviews);
router.get("/mine", authenticate, getMyReviews);
router.get("/seller/:sellerId", getSellerReviews);
router.get("/listing/:listingId", getListingReviews);

router.post("/", authenticate, createReview);
router.delete("/:id", authenticate, authorize("admin"), deleteReview);

export default router;
