import { Router } from "express";
import { authenticate, authorize } from "../../middlewares/auth.middleware.js";
import { handleUploadError, uploadDocument } from "../../lib/upload.js";
import {
  getApplications,
  getMyApplication,
  reviewApplication,
  submitApplication,
} from "./sellerApplication.controller.js";

const router = Router();

// Any signed-in buyer can apply to become a seller (multipart, 1 file ≤ 5 MB).
router.post(
  "/",
  authenticate,
  uploadDocument.single("document"),
  handleUploadError,
  submitApplication,
);

// The applicant's own status (used by the Become a Seller page).
router.get("/me", authenticate, getMyApplication);

// Admin review queue.
router.get("/", authenticate, authorize("admin"), getApplications);
router.patch("/:id", authenticate, authorize("admin"), reviewApplication);

export default router;
