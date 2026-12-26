import { Schema, model, type InferSchemaType } from "mongoose";

/** Product categories such as Electronics, Furniture, Vehicles, Books... */
const categorySchema = new Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    description: { type: String, default: "", trim: true },
    image: { type: String, default: "" },
    isActive: { type: Boolean, default: true, index: true },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

export type CategoryDocument = InferSchemaType<typeof categorySchema>;

export const Category = model("Category", categorySchema);
