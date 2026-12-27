import { Router } from "express";
import { authenticate, authorize } from "../../middlewares/auth.middleware.js";
import {
  createOrder,
  getAllOrders,
  getMyOrders,
  getOrder,
  getSalesOrders,
  updateOrderStatus,
} from "./order.controller.js";

const router = Router();

// Static paths before "/:id"
router.get("/", authenticate, authorize("admin"), getAllOrders);
router.get("/mine", authenticate, getMyOrders);
router.get("/sales", authenticate, authorize("seller"), getSalesOrders);

router.post("/", authenticate, createOrder);
router.get("/:id", authenticate, getOrder);
router.patch("/:id/status", authenticate, updateOrderStatus);

export default router;
