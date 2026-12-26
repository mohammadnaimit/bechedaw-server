import { Schema, model, type InferSchemaType } from "mongoose";

export const PAYMENT_RECORD_STATUSES = ["pending", "paid", "failed", "refunded"] as const;

/**
 * Payment transaction records. One document per gateway transaction.
 * Unique indexes guarantee no duplicate successful payment per order.
 */
const paymentSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, index: true },
    transactionId: { type: String, required: true, unique: true },
    amount: { type: Number, required: true, min: 0 },
    method: { type: String, default: "stripe", trim: true }, // stripe | sslcommerz
    status: {
      type: String,
      enum: PAYMENT_RECORD_STATUSES,
      default: "pending",
      index: true,
    },
    // Verified gateway response snapshot (never trusted from the client)
    gatewayResponse: { type: Schema.Types.Mixed, default: null },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

// At most one successful payment document can exist per order
paymentSchema.index(
  { orderId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: "paid" } },
);

export type PaymentDocument = InferSchemaType<typeof paymentSchema>;

export const Payment = model("Payment", paymentSchema);
