const mongoose = require("mongoose");
const { financialYearOf } = require("../utils/invoiceNumber");
require("./Order"); // registers the shared Counter model

// Orders for OnDemand device bundles. Kept apart from DSG's orders (Order), with their own
// admin page and their own GST invoice series: OD/2026-27/0001.
// Lines, delivery and tax are saved as charged, in the same shape DSG invoices use, so the
// invoice PDF is drawn by the same code (utils/invoiceData.js).

const ORDER_STATUSES = ["Awaiting payment", "Placed", "Preparing device", "Shipped", "Delivered", "Cancelled"];
const PAYMENT_STATUSES = ["Pending", "Paid", "Failed", "Refunded"];
const INVOICE_PREFIX = "OD";

const addressSchema = {
  name: { type: String, default: "" },
  phone: { type: String, default: "" },
  email: { type: String, default: "" },
  address: { type: String, default: "" },
  landmark: { type: String, default: "" },
  city: { type: String, default: "" },
  state: { type: String, default: "" },
  pincode: { type: String, default: "" },
  country: { type: String, default: "India" }
};

const taxSchema = new mongoose.Schema(
  {
    gross: Number,
    discount: Number,
    taxable: Number,
    rate: Number,
    cgstRate: Number,
    sgstRate: Number,
    igstRate: Number,
    cgst: Number,
    sgst: Number,
    igst: Number,
    tax: Number,
    total: Number
  },
  { _id: false }
);

const lineSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ["device", "course", "printable"], required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: "OnDemandProduct", default: null },
    name: { type: String, required: true },
    image: { type: String, default: "" },
    binding: { type: String, default: "" },
    price: { type: Number, required: true, min: 0 },
    quantity: { type: Number, default: 1, min: 1 },
    // Printed books: copies printed so far, and extra prints a super admin approved
    printCount: { type: Number, default: 0, min: 0 },
    extraPrints: { type: Number, default: 0, min: 0 },
    hsnSac: { type: String, default: "" },
    gstRate: { type: Number, default: 0 },
    tax: { type: taxSchema, required: true }
  },
  { _id: true }
);

const onDemandOrderSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    // "device": courses loaded on a device; "printable-only": printed books, no device
    mode: { type: String, enum: ["device", "printable-only"], default: "device" },
    device: {
      key: String,
      label: String,
      typeKey: String,
      typeLabel: String,
      storage: String,
      storageGb: Number,
      usedGb: Number,
      price: Number,
      backorder: { type: Boolean, default: false } // out of stock when ordered: ships later
    },
    // Device stock (utils/onDemandStock.js): taken when paid, back when cancelled or refunded
    stockTaken: { type: Boolean, default: false },
    // Delivery window promised at checkout (from the OnDemand delivery days, plus restock time)
    expectedDelivery: { from: { type: Date, default: null }, to: { type: Date, default: null } },
    stockReturned: { type: Boolean, default: false },
    items: { type: [lineSchema], default: [] },
    shipping: addressSchema,
    // Only filled for a GST invoice to a business; otherwise the invoice uses the shipping address
    billing: {
      ...addressSchema,
      country: { type: String, default: "" },
      gstin: { type: String, default: "" },
      businessName: { type: String, default: "" }
    },
    currency: { type: String, default: "INR" },
    subtotal: { type: Number, default: 0 },
    deliveryCharge: { type: Number, default: 0 },
    gstAmount: { type: Number, default: 0 },
    total: { type: Number, required: true, min: 0 },
    taxDetails: { type: mongoose.Schema.Types.Mixed, default: {} },

    status: { type: String, enum: ORDER_STATUSES, default: "Awaiting payment", index: true },
    statusHistory: {
      type: [
        new mongoose.Schema(
          {
            status: String,
            at: { type: Date, default: Date.now },
            by: { type: String, default: "" },
            note: { type: String, default: "" }
          },
          { _id: false }
        )
      ],
      default: []
    },
    // Printed books ready (set by the print shop)
    printedAt: { type: Date, default: null },
    printedBy: { type: String, default: "" },
    courier: { type: String, default: "", maxlength: 80 },
    trackingNumber: { type: String, default: "", maxlength: 80 },
    trackingUrl: { type: String, default: "", maxlength: 500 },
    adminNote: { type: String, default: "", maxlength: 1000 },
    shippedAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },

    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: "Pending", index: true },
    paymentMethod: { type: String, default: "Razorpay" },
    paymentMeta: {
      razorpayOrderId: { type: String, default: "", index: true },
      razorpayPaymentId: { type: String, default: "" },
      paidAt: { type: Date, default: null },
      refundedAmount: { type: Number, default: 0 },
      refundNote: { type: String, default: "" },
      refundedAt: { type: Date, default: null },
      // Backup payment check (utils/onDemandPaymentSweep.js): when it last asked Razorpay, and how often
      autoCheckedAt: { type: Date, default: null },
      autoChecks: { type: Number, default: 0 }
    },

    invoiceNumber: { type: String, default: undefined },
    invoiceIssuedAt: { type: Date, default: null },
    // A refund on an invoiced order gets a credit note in its own series: OCN/2026-27/0001
    creditNote: {
      number: { type: String, default: undefined },
      issuedAt: { type: Date, default: null },
      amount: { type: Number, default: 0 }
    },
    sellerDetails: {
      legalName: { type: String, default: "" },
      gstin: { type: String, default: "" },
      address: { type: String, default: "" },
      state: { type: String, default: "" },
      stateCode: { type: String, default: "" },
      email: { type: String, default: "" }
    }
  },
  { timestamps: true, collection: "ondemand.orders" }
);

onDemandOrderSchema.index({ invoiceNumber: 1 }, { unique: true, sparse: true });
onDemandOrderSchema.index({ "creditNote.number": 1 }, { unique: true, sparse: true });
onDemandOrderSchema.index({ invoiceIssuedAt: 1 });
onDemandOrderSchema.index({ "creditNote.issuedAt": 1 });
onDemandOrderSchema.index({ "paymentMeta.razorpayPaymentId": 1 }, { unique: true, partialFilterExpression: { "paymentMeta.razorpayPaymentId": { $type: "string", $gt: "" } } });
onDemandOrderSchema.index({ createdAt: -1 });

function invoiceCounterId(date) {
  return `onDemandInvoice-${financialYearOf(date).label}`;
}

function formatOnDemandInvoiceNumber(date, sequence) {
  const seq = Math.max(1, Math.floor(Number(sequence) || 1));
  return `${INVOICE_PREFIX}/${financialYearOf(date).label}/${String(seq).padStart(4, "0")}`;
}

/** An invoice is issued once a paid order has been dispatched, so numbers run without gaps. */
function isOnDemandInvoiceDue(order) {
  return order.paymentStatus === "Paid" && (order.status === "Shipped" || order.status === "Delivered");
}

onDemandOrderSchema.pre("save", async function () {
  if (this.invoiceNumber || !isOnDemandInvoiceDue(this)) return;
  const Counter = mongoose.model("Counter");
  // Numbered in the financial year of the order date, like DSG invoices
  const dated = this.createdAt || new Date();
  const OnDemandOrder = this.constructor;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const counter = await Counter.findByIdAndUpdate(
      { _id: invoiceCounterId(dated) },
      { $inc: { seq: 1 } },
      { returnDocument: "after", upsert: true }
    );
    const number = formatOnDemandInvoiceNumber(dated, counter.seq);
    if (!(await OnDemandOrder.exists({ invoiceNumber: number }))) {
      this.invoiceNumber = number;
      this.invoiceIssuedAt = this.paymentMeta?.paidAt || dated;
      return;
    }
  }
  throw new Error("Could not find a free OnDemand invoice number");
});

// Credit notes: "OCN/2026-27/0001" (16 characters, GST's limit), numbered in the
// financial year of the refund. Separate from DSG's "CN/..." series.
const CREDIT_NOTE_PREFIX = "OCN";

function formatOnDemandCreditNoteNumber(date, sequence) {
  const seq = Math.max(1, Math.floor(Number(sequence) || 1));
  return `${CREDIT_NOTE_PREFIX}/${financialYearOf(date).label}/${String(seq).padStart(4, "0")}`;
}

/** Gives a refunded, invoiced order its credit note number (once). Returns the number or "". */
async function assignOnDemandCreditNote(orderId, amount, date = new Date()) {
  const Counter = mongoose.model("Counter");
  const OnDemandOrder = mongoose.model("OnDemandOrder");
  const order = await OnDemandOrder.findById(orderId).select("invoiceNumber creditNote").lean();
  if (!order?.invoiceNumber || order.creditNote?.number) return order?.creditNote?.number || "";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const counter = await Counter.findByIdAndUpdate(
      { _id: `onDemandCreditNote-${financialYearOf(date).label}` },
      { $inc: { seq: 1 } },
      { returnDocument: "after", upsert: true }
    );
    const number = formatOnDemandCreditNoteNumber(date, counter.seq);
    if (await OnDemandOrder.exists({ "creditNote.number": number })) continue;
    const saved = await OnDemandOrder.findOneAndUpdate(
      { _id: orderId, "creditNote.number": null },
      { $set: { "creditNote.number": number, "creditNote.issuedAt": date, "creditNote.amount": Math.round(Number(amount) * 100) / 100 } },
      { returnDocument: "after" }
    ).lean();
    return saved?.creditNote?.number || "";
  }
  throw new Error("Could not find a free OnDemand credit note number");
}

const OnDemandOrder = mongoose.model("OnDemandOrder", onDemandOrderSchema);

module.exports = OnDemandOrder;
module.exports.ORDER_STATUSES = ORDER_STATUSES;
module.exports.PAYMENT_STATUSES = PAYMENT_STATUSES;
module.exports.formatOnDemandInvoiceNumber = formatOnDemandInvoiceNumber;
module.exports.isOnDemandInvoiceDue = isOnDemandInvoiceDue;
module.exports.formatOnDemandCreditNoteNumber = formatOnDemandCreditNoteNumber;
module.exports.assignOnDemandCreditNote = assignOnDemandCreditNote;
