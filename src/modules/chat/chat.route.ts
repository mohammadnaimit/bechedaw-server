import { Router } from "express";
import { authenticate } from "../../middlewares/auth.middleware.js";
import {
  getConversations,
  getMessages,
  getUnreadCount,
  openConversation,
  postMessage,
} from "./chat.controller.js";

const router = Router();

// Buyer ↔ seller real-time chat (optional "Real-Time Messaging" feature).
router.use(authenticate);
router.get("/conversations", getConversations);
router.post("/conversations", openConversation);
router.get("/messages", getMessages);
router.post("/messages", postMessage);
router.get("/unread-count", getUnreadCount);

export default router;
