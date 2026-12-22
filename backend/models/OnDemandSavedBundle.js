const mongoose = require("mongoose");

// An OnDemand bundle (or printed books) saved to the customer's cart. It is paid
// on its own: a bundle becomes an OnDemandOrder, never part of a store order.
const savedBundleSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    selection: {
      mode: { type: String, enum: ["device", "printable-only"], default: "device" },
      deviceKey: { type: String, default: "" },
      typeKey: { type: String, default: "" },
      storage: { type: String, default: "" },
      sourceProduct: { type: String, default: "" },
      courses: {
        type: [
          new mongoose.Schema(
            {
              product: { type: String, required: true },
              printable: { type: String, default: "" },
              quantity: { type: Number, default: 1, min: 1 }
            },
            { _id: false }
          )
        ],
        default: []
      }
    }
  },
  { timestamps: true, collection: "ondemand.cart" }
);

module.exports = mongoose.model("OnDemandSavedBundle", savedBundleSchema);
