import { Router } from "express";
import { authenticate, authorize } from "../../middlewares/auth.middleware.js";
import { createCheckoutSession, getAllPayments, getOrderPayments } from "./payment.controller.js";

const router = Router();

router.post("/checkout", authenticate, createCheckoutSession);
router.get("/order/:orderId", authenticate, getOrderPayments);
router.get("/", authenticate, authorize("admin"), getAllPayments);

export default router;
