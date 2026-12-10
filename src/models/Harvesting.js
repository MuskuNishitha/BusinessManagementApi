import mongoose from "mongoose";

const businessId = { type: mongoose.Schema.Types.ObjectId, required: true };
const machine = new mongoose.Schema(
  {
    businessId,
    name: { type: String, required: true },
    registration: String,
    type: String,
    operator: String,
    rate: { type: Number, required: true },
    details: String,
    active: { type: Boolean, default: true },
    revision: { type: Number, default: 0 },
  },
  { timestamps: true },
);
machine.index({ businessId: 1, active: 1, name: 1 });
const customer = new mongoose.Schema(
  {
    businessId,
    key: { type: String, required: true },
    name: String,
    village: String,
    mobile: String,
    rate: Number,
  },
  { timestamps: true },
);
customer.index({ businessId: 1, key: 1 }, { unique: true });
export const Machine = mongoose.model("HarvestingMachine", machine);
export const Customer = mongoose.model("HarvestingCustomer", customer);
