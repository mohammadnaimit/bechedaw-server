import { Router } from "express";
import { chat } from "./ai.controller.js";

const router = Router();

// Public endpoint: all Gemini calls go through the backend, so the API key
// never reaches the browser. Rate limiting is applied inside the controller.
router.post("/chat", chat);

export default router;
