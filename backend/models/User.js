const mongoose = require("mongoose");

const addressSchema = new mongoose.Schema(
  {
    label: {
      type: String,
      enum: ["Home", "Work", "Other"],
      default: "Home"
    },
    name: {
      type: String,
      default: ""
    },
    phone: {
      type: String,
      default: ""
    },
    address: {
      type: String,
      default: ""
    },
    landmark: {
      type: String,
      default: ""
    },
    city: {
      type: String,
      default: ""
    },
    state: {
      type: String,
      default: ""
    },
    pincode: {
      type: String,
      default: ""
    },
    country: {
      type: String,
      default: "India"
    },
    latitude: {
      type: Number,
      default: null
    },
    longitude: {
      type: Number,
      default: null
    },
    isDefault: {
      type: Boolean,
      default: false
    }
  },
  { _id: false }
);

const userSchema = mongoose.Schema({
  name: String,
  email: {
    type: String,
    unique: true
  },
  password: String,
  phone: {
    type: String,
    default: ""
  },
  isEmailVerified: {
    type: Boolean,
    default: false
  },
  // 6-digit email code (utils/emailVerification.js). The hash is never sent out.
  emailVerifyCodeHash: { type: String, default: null, select: false },
  emailVerifyExpires: { type: Date, default: null },
  emailVerifyAttempts: { type: Number, default: 0 },
  emailVerifySentAt: { type: Date, default: null },
  isBlocked: {
    type: Boolean,
    default: false
  },
  isAdmin: {
    type: Boolean,
    default: false
  },
  adminRole: {
    type: String,
    default: "Staff"
  },
  adminLevel: {
    type: Number,
    enum: [1, 2],
    default: 2
  },
  allowedPages: {
    type: [String],
    default: []
  },
  adminGrantedAt: {
    type: Date,
    default: null
  },
  adminGrantedByName: {
    type: String,
    default: ""
  },
  adminGrantedByEmail: {
    type: String,
    default: ""
  },
  lastActiveAt: {
    type: Date,
    default: null
  },
  lastLoginAt: {
    type: Date,
    default: null
  },
  acquisition: {
    _id: false,
    source: { type: String, maxlength: 100 },
    medium: { type: String, maxlength: 100 },
    campaign: { type: String, maxlength: 150 },
    term: { type: String, maxlength: 150 },
    content: { type: String, maxlength: 150 },
    referrerHost: { type: String, maxlength: 255 },
    landingPath: { type: String, maxlength: 255 },
    firstSeenAt: { type: Date }
  },
  totalTimeSpentSec: {
    type: Number,
    default: 0
  },
  addresses: {
    type: [addressSchema],
    default: []
  },
  resetPasswordToken: {
    type: String,
    default: null
  },
  resetPasswordExpires: {
    type: Date,
    default: null
  },
  tokenVersion: {
    type: Number,
    default: 0
  },
  googleSub: {
    type: String,
    default: null
  },
  hasLocalPassword: {
    type: Boolean,
    default: true
  },
  isDeleted: {
    type: Boolean,
    default: false
  },
  deletedAt: {
    type: Date,
    default: null
  },
  deletedBy: {
    name: { type: String, default: "" },
    email: { type: String, default: "" }
  },
  marketingOptOut: {
    type: Boolean,
    default: false
  },
  // Screen tips turned off by this customer (closed or "Don't show tips again"), so they
  // stay off on every device and browser they sign in on
  screenTipsOff: {
    type: Boolean,
    default: false
  },
  marketingOptOutAt: {
    type: Date,
    default: null
  },
  // Mailmodo promotional list sync state (see services/mailmodoSync.js)
  mailmodo: {
    _id: false,
    syncedAt: { type: Date, default: null },
    removedAt: { type: Date, default: null },
    removedReason: { type: String, enum: ["opt-out", "inactive", null], default: null },
    lastError: { type: String, default: "" }
  }
});

userSchema.index({ isDeleted: 1 });
userSchema.index(
  { googleSub: 1 },
  { unique: true, partialFilterExpression: { googleSub: { $type: "string", $gt: "" } } }
);

module.exports = mongoose.model("User", userSchema);
