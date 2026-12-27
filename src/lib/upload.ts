import fs from "node:fs";
import path from "node:path";
import multer from "multer";

/**
 * Local disk storage for uploaded documents (NID / seller documents).
 * Files land in <server>/uploads and are served statically at /uploads.
 * Swap this storage engine for Cloudinary/S3 later without touching routes.
 */
const UPLOAD_DIR = path.resolve(process.cwd(), "uploads");

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const safeExt = path.extname(file.originalname).toLowerCase().slice(0, 10) || ".bin";
    const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    cb(null, `doc-${unique}${safeExt}`);
  },
});

const ALLOWED_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
]);

export const uploadDocument = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 }, // 5 MB
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      cb(new Error("Only JPEG, PNG, WEBP, GIF or PDF files are allowed."));
      return;
    }
    cb(null, true);
  },
});

/** Multer errors → 400 with a readable message (not a stack trace). */
export function handleUploadError(
  err: unknown,
  _req: import("express").Request,
  res: import("express").Response,
  next: import("express").NextFunction,
) {
  if (err instanceof multer.MulterError) {
    const message =
      err.code === "LIMIT_FILE_SIZE" ? "File must be 5 MB or smaller." : err.message;
    res.status(400).json({ success: false, message });
    return;
  }
  if (err instanceof Error) {
    res.status(400).json({ success: false, message: err.message });
    return;
  }
  next(err);
}
