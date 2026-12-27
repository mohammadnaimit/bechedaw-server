import { Router } from "express";
import { authenticate, authorize } from "../../middlewares/auth.middleware.js";
import { getMe, getUsers, setUserBanned, updateMe } from "./user.controller.js";

const router = Router();

router.get("/me", authenticate, getMe);
router.patch("/me", authenticate, updateMe);

// Admin user management
router.get("/", authenticate, authorize("admin"), getUsers);
router.patch("/:id/ban", authenticate, authorize("admin"), setUserBanned);

export default router;
