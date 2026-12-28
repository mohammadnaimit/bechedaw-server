import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import { CLIENT_ORIGINS } from "../config/env.js";
import { userFromToken, type AuthenticatedUser } from "../middlewares/auth.middleware.js";
import {
  assertParticipant,
  conversationRoom,
  createMessage,
  markConversationRead,
  resolveConversation,
} from "../modules/chat/chat.service.js";

let io: Server | null = null;

/**
 * Attaches Socket.IO to the HTTP server for the optional real-time chat.
 * Clients authenticate with the same JWT they send to the REST API.
 */
export function initSocket(server: HttpServer): Server {
  io = new Server(server, {
    cors: { origin: CLIENT_ORIGINS, credentials: true },
    maxHttpBufferSize: 100_000, // chat text only
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== "string" || !token) return next(new Error("unauthorized"));
      socket.data.user = await userFromToken(token);
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    const user = socket.data.user as AuthenticatedUser;

    // Personal room: conversation updates + unread badges.
    void socket.join(`u_${user.id}`);

    socket.on("conversation:join", async (payload, ack) => {
      try {
        const { listingId, buyerId } = (payload ?? {}) as { listingId?: string; buyerId?: string };
        const ctx = await resolveConversation(listingId ?? "", user.id, buyerId);
        await assertParticipant(ctx, user.id);
        await socket.join(conversationRoom(String(ctx.listingId), String(ctx.buyerId)));
        ack?.({ ok: true });
      } catch (error) {
        ack?.({ ok: false, message: errorMessage(error) });
      }
    });

    socket.on("conversation:leave", (payload) => {
      const { listingId, buyerId } = (payload ?? {}) as { listingId?: string; buyerId?: string };
      if (listingId && buyerId) void socket.leave(conversationRoom(listingId, buyerId));
    });

    socket.on("message:send", async (payload, ack) => {
      try {
        const { listingId, buyerId, text } = (payload ?? {}) as {
          listingId?: string;
          buyerId?: string;
          text?: string;
        };
        const message = await createMessage({
          listingId: listingId ?? "",
          buyerId: buyerId ?? "",
          senderId: user.id,
          text: text ?? "",
        });

        const room = conversationRoom(String(message.listingId), String(message.buyerId));
        // Everyone in the thread (both participants) receives it live.
        io?.to(room).emit("message:new", serializeMessage(message));
        // Conversation lists / badges refresh on both sides.
        io?.to(`u_${String(message.buyerId)}`).to(`u_${String(message.sellerId)}`)
          .emit("conversation:update", {
            listingId: String(message.listingId),
            buyerId: String(message.buyerId),
          });

        ack?.({ ok: true, message: serializeMessage(message) });
      } catch (error) {
        ack?.({ ok: false, message: errorMessage(error) });
      }
    });

    socket.on("conversation:read", async (payload) => {
      try {
        const { listingId, buyerId } = (payload ?? {}) as { listingId?: string; buyerId?: string };
        if (!listingId || !buyerId) return;
        const modified = await markConversationRead(listingId, buyerId, user.id);
        if (modified > 0) {
          io?.to(conversationRoom(listingId, buyerId)).emit("conversation:read", {
            listingId,
            buyerId,
            by: user.id,
          });
          io?.to(`u_${user.id}`).emit("conversation:update", { listingId, buyerId });
        }
      } catch {
        // Read receipts are best-effort.
      }
    });
  });

  return io;
}

/** The live Socket.IO instance (null before the server starts). */
export function getIO(): Server | null {
  return io;
}

/** Broadcasts a message that was created through the REST API. */
export function emitMessageCreated(message: {
  listingId: string;
  buyerId: string;
  sellerId: string;
}): void {
  if (!io) return;
  io.to(conversationRoom(message.listingId, message.buyerId)).emit(
    "message:new",
    message,
  );
  io.to(`u_${message.buyerId}`).to(`u_${message.sellerId}`).emit("conversation:update", {
    listingId: message.listingId,
    buyerId: message.buyerId,
  });
}

/** Tells a conversation room that one participant read the messages. */
export function emitConversationRead(listingId: string, buyerId: string, by: string): void {
  if (!io) return;
  io.to(conversationRoom(listingId, buyerId)).emit("conversation:read", {
    listingId,
    buyerId,
    by,
  });
  io.to(`u_${by}`).emit("conversation:update", { listingId, buyerId });
}

function serializeMessage(message: {
  _id?: unknown;
  listingId: unknown;
  buyerId: unknown;
  sellerId: unknown;
  senderId: unknown;
  text: string;
  readAt?: Date | null;
  createdAt?: Date;
}) {
  return {
    _id: String(message._id),
    listingId: String(message.listingId),
    buyerId: String(message.buyerId),
    sellerId: String(message.sellerId),
    senderId: String(message.senderId),
    text: message.text,
    readAt: message.readAt,
    createdAt: message.createdAt ?? new Date(),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}
