import { Router } from "express";
import { authenticate, authorize } from "../../middlewares/auth.middleware.js";
import {
  getAdminAnalytics,
  getSellerAnalytics,
  getUserAnalytics,
} from "./analytics.controller.js";

const router = Router();

router.get("/admin", authenticate, authorize("admin"), getAdminAnalytics);
router.get("/seller", authenticate, authorize("seller"), getSellerAnalytics);
router.get("/user", authenticate, getUserAnalytics);

export default router;
