/**
 * email.js — Nodemailer wrapper with HTML templates.
 *
 * EMAIL_ENABLED=false in .env means emails are logged but not actually sent.
 * Set EMAIL_ENABLED=true and fill in SMTP_* vars to activate live sending.
 */

const nodemailer = require("nodemailer");
const User = require("../models/User");
const EmailLog = require("../models/EmailLog");
const { generateInvoicePdfBuffer } = require("./invoicePdfGenerator");
const { buildUnsubscribeUrl } = require("./unsubscribe");
const { siteLink } = require("./siteLinks");
const { emailStreamForType, getSmtpConfig } = require("./emailStream");

const EMAIL_ENABLED = String(process.env.EMAIL_ENABLED || "false").toLowerCase() === "true";
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || "").trim();
const SITE_NAME = "Digital Sanskrit Guru";
const SITE_COLOR = "#1a1a2e";
const ACCENT_COLOR = "#e94560";

const escapeHtml = (s) =>
  String(s || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));

const cleanSubject = (s) => String(s || "").replace(/[\r\n]+/g, " ").trim();

function marketingExtras(user) {
  if (!user?._id) {
    return { footerHtml: "", headers: {} };
  }
  const url = buildUnsubscribeUrl(user._id);
  return {
    headers: {
      "List-Unsubscribe": "<" + url + ">",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"
    },
    footerHtml: `<p style="text-align: center; font-size: 12px; color: #64748b; margin-top: 24px;">Don't want these emails? <a href="${url}" style="color: #64748b; text-decoration: underline;">Unsubscribe</a></p>`
  };
}

// ── Transporters (one per SMTP server, see utils/emailStream.js) ─────────────

const transporters = new Map();

async function getTransporter(config) {
  const cacheKey = `${config.stream}:${config.host}:${config.port}:${config.user}`;
  if (transporters.has(cacheKey)) return transporters.get(cacheKey);

  let host = config.host;
  let tlsOptions = {};

  if (host === "smtp.gmail.com") {
    try {
      const dns = require("dns").promises;
      const addresses = await dns.resolve4(host);
      if (addresses && addresses.length > 0) {
        host = addresses[0];
        tlsOptions = { servername: "smtp.gmail.com" };
        console.log(`[Email] Resolved smtp.gmail.com to IPv4: ${host}`);
      }
    } catch (err) {
      console.error("[Email] Failed to resolve SMTP host IPv4:", err.message);
    }
  }

  const created = nodemailer.createTransport({
    host,
    port: config.port,
    secure: config.port === 465,
    auth: {
      user: config.user,
      pass: config.pass
    },
    tls: tlsOptions,
    // Give up instead of hanging for minutes when the mail server doesn't answer
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000
  });
  transporters.set(cacheKey, created);
  return created;
}

// ── Core send function ────────────────────────────────────────────────────────

async function sendEmail({ to, subject, html, type = "campaign", orderId = "", productId = "", attachments = [], headers = {}, stream = "" }) {
  const smtp = getSmtpConfig(stream || emailStreamForType(type));
  const logEntry = { to, subject, type, stream: smtp.stream, orderId, productId, status: "sent", error: "" };

  try {
    if (!EMAIL_ENABLED) {
      console.log(`[Email DISABLED] Would send "${subject}" to ${to} via ${smtp.stream} SMTP (with ${attachments.length} attachment(s))`);
      await EmailLog.create({ ...logEntry, status: "sent" });
      return { skipped: true };
    }

    if (!smtp.user || !smtp.pass) {
      console.warn("[Email] SMTP credentials not configured.");
      await EmailLog.create({ ...logEntry, status: "failed", error: "SMTP not configured" });
      return { skipped: true };
    }

    const senderAddress = smtp.sender;
    const transporterInstance = await getTransporter(smtp);
    const mailOptions = {
      from: `"${SITE_NAME}" <${senderAddress}>`,
      to,
      subject,
      html
    };

    if (headers && typeof headers === "object" && Object.keys(headers).length > 0) {
      mailOptions.headers = headers;
    }

    if (Array.isArray(attachments) && attachments.length > 0) {
      mailOptions.attachments = attachments;
    }

    const info = await transporterInstance.sendMail(mailOptions);

    // The email has gone out; a problem writing the log must not report it as failed
    try {
      await EmailLog.create({ ...logEntry, status: "sent" });
    } catch (logErr) {
      console.error("[Email] Sent, but the email log entry failed:", logErr.message);
    }
    return { messageId: info.messageId };
  } catch (err) {
    console.error("[Email] Send failed:", err.message);
    try {
      await EmailLog.create({ ...logEntry, status: "failed", error: String(err.message || "").slice(0, 500) });
    } catch {
      // Ignore log write failure
    }
    return { error: err.message };
  }
}

// ── HTML email wrapper ────────────────────────────────────────────────────────

function htmlWrapper(title, bodyHtml, headerBgColor, accentColor, headerText, headerSubtext, logoUrl) {
  const headerBg = headerBgColor || SITE_COLOR;
  const accent = accentColor || ACCENT_COLOR;
  const headerTitle = headerText || SITE_NAME;
  const headerSub = headerSubtext || "Spreading the wisdom of Sanskrit";

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <style>
    body { margin: 0; padding: 0; background: #f5f5f5; font-family: 'Segoe UI', Arial, sans-serif; color: #333; }
    .wrapper { max-width: 600px; margin: 32px auto; background: #fff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 20px rgba(0,0,0,0.08); }
    .header { background: ${headerBg}; padding: 28px 32px; text-align: center; }
    .header img { max-height: 52px; width: auto; margin-bottom: 10px; display: inline-block; object-fit: contain; }
    .header h1 { margin: 0; color: #fff; font-size: 22px; letter-spacing: 1px; }
    .header p { margin: 6px 0 0; color: rgba(255,255,255,0.7); font-size: 13px; }
    .body { padding: 32px; }
    .body h2 { margin-top: 0; font-size: 20px; color: ${headerBg}; }
    .body p { line-height: 1.7; color: #555; }
    .cta { display: inline-block; margin: 20px 0; padding: 12px 28px; background: ${accent}; color: #fff; text-decoration: none; border-radius: 6px; font-weight: 600; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 20px; font-size: 12px; font-weight: 700; }
    .badge-pending { background: #fff3cd; color: #856404; }
    .badge-shipped { background: #d1ecf1; color: #0c5460; }
    .badge-delivered { background: #d4edda; color: #155724; }
    .badge-cancelled { background: #f8d7da; color: #721c24; }
    .badge-low { background: #fff3cd; color: #856404; }
    table { width: 100%; border-collapse: collapse; margin: 16px 0; }
    td, th { padding: 10px 12px; border: 1px solid #eee; text-align: left; font-size: 14px; }
    th { background: #f8f9fa; color: #333; }
    .footer { background: #f8f9fa; padding: 20px 32px; text-align: center; font-size: 12px; color: #999; }
  </style>
</head>
<body>
  <div class="wrapper">
    <div class="header">
      ${logoUrl && String(logoUrl).trim() ? `<img src="${String(logoUrl).trim()}" alt="Logo" />` : ''}
      <h1>${headerTitle}</h1>
      <p>${headerSub}</p>
    </div>
    <div class="body">
      ${bodyHtml}
    </div>
    <div class="footer">
      <p>You received this email because you have an account at ${headerTitle}.</p>
      <p>&copy; ${new Date().getFullYear()} ${headerTitle}. All rights reserved.</p>
    </div>
  </div>
</body>
</html>`;
}

// ── Transactional templates ──────────────────────────────────────────────────

function buildOrderItemsTable(items = []) {
  if (!items.length) return "";
  const rows = items.map((item) => {
    let bundleHtml = "";
    if (item.productType === "bundle" && Array.isArray(item.bundleItems) && item.bundleItems.length > 0) {
      bundleHtml = `<div style="margin-top: 4px; padding-left: 8px; border-left: 2px solid #ccc; font-size: 12px; color: #555;">
        <strong>Pack Includes:</strong>
        <ul style="margin: 2px 0 0 0; padding: 0 0 0 12px;">
          ${item.bundleItems.map(bi => `<li>${escapeHtml(bi.name)} (Qty: ${Number(bi.quantity || 1) * Number(item.quantity || 1)})</li>`).join("")}
        </ul>
      </div>`;
    }
    return `<tr>
      <td>
        <strong>${escapeHtml(item.name || "Product")}</strong>
        ${bundleHtml}
      </td>
      <td style="text-align:center">${Number(item.quantity || 1)}</td>
      <td style="text-align:right">${escapeHtml(item.currency || "INR")} ${Number(item.price || 0).toFixed(2)}</td>
    </tr>`;
  }).join("");
  return `
    <table>
      <thead><tr><th>Product</th><th style="text-align:center">Qty</th><th style="text-align:right">Price</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

async function sendOrderConfirmation(order, user) {
  const to = String(user?.email || "").trim().toLowerCase();
  if (!to) return;

  const StoreSettings = require("../models/StoreSettings");

  let subject = `Order Confirmed — ${SITE_NAME}`;
  let body = "";
  let headerBgColor = "";
  let accentColor = "";
  let headerText = "";
  let headerSubtext = "";
  let logoUrl = "";

  try {
    const settings = await StoreSettings.findOne().lean();
    if (settings && settings.orderConfirmationEmail) {
      const emailConfig = settings.orderConfirmationEmail;
      subject = emailConfig.subjectTemplate || subject;
      body = emailConfig.bodyTemplate || body;
      headerBgColor = emailConfig.headerBgColor;
      accentColor = emailConfig.accentColor;
      headerText = emailConfig.headerText;
      headerSubtext = emailConfig.headerSubtext;
      logoUrl = emailConfig.logoUrl;
    }
  } catch (err) {
    console.error("[Email] Failed to load settings for order confirmation:", err);
  }

  const userName = escapeHtml(String(user?.name || "Customer"));
  const orderId = escapeHtml(String(order._id || "").slice(-8).toUpperCase());
  const rawOrderId = escapeHtml(String(order._id || ""));
  const currencyStr = escapeHtml(order.currencyDisplay?.currency || "INR");
  const orderTotal = `${currencyStr} ${Number(order.total || 0).toFixed(2)}`;

  const itemsTableHtml = buildOrderItemsTable(order.items || []);
  const summaryTableHtml = `
    <table>
      <tr><td>Subtotal</td><td style="text-align:right">${currencyStr} ${Number(order.subtotal || 0).toFixed(2)}</td></tr>
      <tr><td>GST</td><td style="text-align:right">${currencyStr} ${Number(order.gstAmount || 0).toFixed(2)}</td></tr>
      <tr><td>Delivery${order.taxDetails?.delivery ? " (before GST)" : ""}</td><td style="text-align:right">${currencyStr} ${Number(order.deliveryCharge || 0).toFixed(2)}</td></tr>
      ${Number(order.discount || 0) > 0 ? `<tr><td>Discount</td><td style="text-align:right">- ${currencyStr} ${Number(order.discount || 0).toFixed(2)}</td></tr>` : ""}
      <tr><td><strong>Total</strong></td><td style="text-align:right"><strong>${currencyStr} ${Number(order.total || 0).toFixed(2)}</strong></td></tr>
    </table>`;
  
  const shipName = escapeHtml(order.shipping?.name || "");
  const shipAddr = escapeHtml(order.shipping?.address || "");
  const shipCity = escapeHtml(order.shipping?.city || "");
  const shipState = escapeHtml(order.shipping?.state || "");
  const shipPin = escapeHtml(order.shipping?.pincode || "");
  const shippingInfoHtml = `${shipName} — ${shipAddr}, ${shipCity}, ${shipState} ${shipPin}`.trim();

  const hasDigitalItems = Array.isArray(order.items) && order.items.some((item) =>
    Boolean(
      item.isDigital ||
      item.webReaderLink ||
      item.externalAccessLink ||
      item.digitalDelivery === "external" ||
      item.kindleLink ||
      String(item.name || "").toLowerCase().includes("web") ||
      String(item.name || "").toLowerCase().includes("kindle") ||
      String(item.name || "").toLowerCase().includes("flipbook") ||
      String(item.format || "").toLowerCase().includes("web") ||
      String(item.format || "").toLowerCase().includes("flipbook")
    )
  );

  const hasPhysicalItems = Array.isArray(order.items) && order.items.some((item) =>
    !Boolean(
      item.isDigital ||
      item.webReaderLink ||
      item.externalAccessLink ||
      item.digitalDelivery === "external" ||
      item.kindleLink ||
      String(item.name || "").toLowerCase().includes("web") ||
      String(item.name || "").toLowerCase().includes("kindle") ||
      String(item.name || "").toLowerCase().includes("flipbook") ||
      String(item.format || "").toLowerCase().includes("web") ||
      String(item.format || "").toLowerCase().includes("flipbook")
    )
  );

  const hasExternalDelivery = Array.isArray(order.items) && order.items.some((item) =>
    Boolean(
      item.digitalDelivery === "external" ||
      item.externalAccessLink
    )
  );

  const pendingManualItems = Array.isArray(order.items)
    ? order.items.filter((item) =>
        item &&
        item.accessManual === true &&
        !item.accessGrantedAt &&
        String(item.returnRequest?.status || "").trim().toLowerCase() !== "refunded"
      )
    : [];
  const externalAccessNotice = resolveExternalAccessNotice(order.items);
  const hasPendingManual = pendingManualItems.length > 0;
  const digitalAccessButtonText = hasPendingManual ? "Open My Library" : "📚 Go to My Digital Library";

  let defaultBody = "";
  if (hasDigitalItems && hasPhysicalItems) {
    const heading = resolveDigitalAccessHeading(
      order.items,
      hasExternalDelivery ? "Digital Access Unlocked!" : "⚡ Instant Digital Access Unlocked!"
    );
    defaultBody = `
      <h2>Thank you for your order! 🎉</h2>
      <p>Hi <strong>{{USER_NAME}}</strong>,</p>
      <p>Your mixed order has been placed successfully. Below are the details for your digital and physical items:</p>
      
      <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 16px; margin: 20px 0; font-family: sans-serif;">
        <h3 style="margin: 0 0 8px; color: #15803d; font-size: 16px; display: flex; align-items: center; gap: 6px;">${heading}</h3>
        <p style="margin: 0 0 12px; font-size: 13.5px; color: #166534; line-height: 1.4;">${hasExternalDelivery ? externalAccessNotice : "Your digital book(s) (Web Version / E-Book) have been automatically added to your library and are ready to read right now."}</p>
        <a href="${siteLink("/my-library")}" style="display: inline-block; padding: 9px 18px; background-color: #166534; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 13px;">${digitalAccessButtonText}</a>
      </div>

      <p style="margin-top: 16px; font-size: 14px; color: #334155; line-height: 1.5;">
        <strong>📦 Physical Items Shipping:</strong> Your paperback/physical items are being prepared for dispatch. We will send you another email with courier tracking details as soon as they are shipped.
      </p>

      <p><strong>Order ID:</strong> {{ORDER_ID}}</p>
      <h3>Order Details:</h3>
      {{ITEMS_TABLE}}
      {{SUMMARY_TABLE}}
      <p><strong>Shipping to:</strong><br/>
      {{SHIPPING_INFO}}
      </p>
    `;
  } else if (hasDigitalItems) {
    const heading = resolveDigitalAccessHeading(
      order.items,
      hasExternalDelivery ? "Digital Access Granted!" : "⚡ Instant Digital Access Granted!"
    );
    defaultBody = `
      <h2>Thank you for your order! 🎉</h2>
      <p>Hi <strong>{{USER_NAME}}</strong>,</p>
      <p>Your order has been placed successfully. Since this order contains only digital items, ${hasPendingManual ? "our team is setting up your access." : hasExternalDelivery ? "access has been granted!" : "access has been granted instantly!"}</p>
      
      <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 16px; margin: 20px 0; font-family: sans-serif;">
        <h3 style="margin: 0 0 8px; color: #15803d; font-size: 16px; display: flex; align-items: center; gap: 6px;">${heading}</h3>
        <p style="margin: 0 0 12px; font-size: 13.5px; color: #166534; line-height: 1.4;">${hasExternalDelivery ? externalAccessNotice : "Your digital book(s) (Web Version / E-Book) are now unlocked in your account. You can start reading them immediately."}</p>
        <a href="${siteLink("/my-library")}" style="display: inline-block; padding: 9px 18px; background-color: #166534; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 13px;">${digitalAccessButtonText}</a>
      </div>

      <p><strong>Order ID:</strong> {{ORDER_ID}}</p>
      <h3>Order Details:</h3>
      {{ITEMS_TABLE}}
      {{SUMMARY_TABLE}}
      <p style="color: #64748b; font-size: 13px; font-style: italic;">${hasExternalDelivery ? "Online Delivery — No physical shipping required." : "Instant Online Delivery — No physical shipping required."}</p>
    `;
  } else {
    defaultBody = `
      <h2>Thank you for your order! 🎉</h2>
      <p>Hi <strong>{{USER_NAME}}</strong>,</p>
      <p>Your order has been placed successfully. We'll notify you when it ships.</p>
      <p><strong>Order ID:</strong> {{ORDER_ID}}</p>
      <h3>Order Details:</h3>
      {{ITEMS_TABLE}}
      {{SUMMARY_TABLE}}
      <p><strong>Shipping to:</strong><br/>
      {{SHIPPING_INFO}}
      </p>
    `;
  }

  let substitutedSubject = subject;
  let substitutedBody = body ? applyDigitalAccessNoticeToBody(body, pendingManualItems) : defaultBody;

  const tags = {
    "{{USER_NAME}}": userName,
    "{{ORDER_ID}}": orderId,
    "{{FULL_ORDER_ID}}": rawOrderId,
    "{{SITE_NAME}}": SITE_NAME,
    "{{ORDER_TOTAL}}": orderTotal,
    "{{ITEMS_TABLE}}": itemsTableHtml,
    "{{SUMMARY_TABLE}}": summaryTableHtml,
    "{{SHIPPING_INFO}}": shippingInfoHtml,
    "{{DIGITAL_ACCESS_NOTICE}}": buildPendingAccessNoticeBox(pendingManualItems)
  };

  Object.entries(tags).forEach(([tag, val]) => {
    substitutedSubject = substitutedSubject.replaceAll(tag, val);
    substitutedBody = substitutedBody.replaceAll(tag, val);
  });

  if (!substitutedBody.includes("/my-orders") && !substitutedBody.includes("/#/my-orders")) {
    substitutedBody += `\n<a class="cta" href="${siteLink("/my-orders")}">View My Orders</a>`;
  }

  const html = htmlWrapper("Order Confirmed", substitutedBody, headerBgColor, accentColor, headerText, headerSubtext, logoUrl);

  // Trigger WhatsApp order confirmation asynchronously (non-blocking)
  try {
    const { sendWhatsAppOrderConfirmation } = require("./whatsapp");
    sendWhatsAppOrderConfirmation(order, user).catch((err) => console.error("[WhatsApp] Async dispatch error:", err?.message || err));
  } catch (err) {
    console.error("[WhatsApp] Utility load error:", err?.message || err);
  }

  const sendResult = await sendEmail({
    to,
    subject: substitutedSubject,
    html,
    type: "order-confirm",
    orderId: String(order._id || "")
  });

  return { ...(sendResult || {}), html, subject: substitutedSubject };
}

function getCourierTrackingUrl(courierName, trackingId) {
  if (!trackingId) return "";
  const name = String(courierName || "").trim().toLowerCase();
  const trId = String(trackingId).trim();
  if (name.includes("delhivery")) {
    return `https://www.delhivery.com/track/package/${encodeURIComponent(trId)}`;
  } else if (name.includes("india post") || name.includes("speed post") || name.includes("post")) {
    return "https://www.indiapost.gov.in/";
  } else if (name.includes("dtdc")) {
    return `https://www.dtdc.in/tracking/tracking_results.asp?pinno=${encodeURIComponent(trId)}`;
  } else if (name.includes("professional") || name.includes("tpc")) {
    return "https://www.tpcindia.com/";
  } else if (name.includes("shiprocket")) {
    return `https://www.shiprocket.in/shipment-tracking/${encodeURIComponent(trId)}`;
  }
  return `https://www.google.com/search?q=track+${encodeURIComponent(courierName + " " + trId)}`;
}

function buildShippedInvoiceHtml(order, user) {
  const items = Array.isArray(order.items) ? order.items : [];
  const orderCode = escapeHtml(String(order._id || "").slice(-8).toUpperCase());
  const rawCurrency = String(
    order.currencyDisplay?.currency || order.displayCurrency || order.currency || "INR"
  ).trim().toUpperCase();
  const currency = escapeHtml(rawCurrency);
  const symbol = rawCurrency === "INR" ? "₹" : (currency + " ");

  const subtotal = Number(order.subtotal || order.total || 0);
  const delivery = Number(order.deliveryCharge || 0);
  const discount = Number(order.discount || 0);
  const gst = Number(order.gstAmount || 0);
  const total = Number(order.currencyDisplay?.amount || order.total || 0);

  const shipping = order.shippingAddress || order.shipping || {};
  const customerState = String(shipping.state || "").trim();
  // CGST + SGST or IGST as charged at checkout (rates vary by item, so no single % is shown)
  const savedLocal = order.taxDetails?.isLocal;
  const isIntrastate = typeof savedLocal === "boolean"
    ? savedLocal
    : customerState.toLowerCase() === "karnataka" || customerState.toLowerCase() === "ka";

  const rows = items
    .map((item) => {
      const qty = Number(item.quantity || 1);
      const price = Number(item.price || 0);
      const lineTotal = qty * price;
      return `<tr>
        <td style="padding: 8px 10px; border: 1px solid #e2e8f0; font-size: 13px;"><strong>${escapeHtml(item.name || "Item")}</strong></td>
        <td style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: center; font-size: 13px;">${qty}</td>
        <td style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: right; font-size: 13px;">${symbol}${price.toFixed(2)}</td>
        <td style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: right; font-size: 13px;"><strong>${symbol}${lineTotal.toFixed(2)}</strong></td>
      </tr>`;
    })
    .join("");

  let gstRow = "";
  if (gst > 0) {
    if (isIntrastate) {
      gstRow = `
        <tr>
          <td colspan="3" style="text-align: right; padding: 6px 10px; border: 1px solid #e2e8f0; font-size: 12.5px; color: #64748b;">CGST + SGST (incl. on delivery):</td>
          <td style="text-align: right; padding: 6px 10px; border: 1px solid #e2e8f0; font-size: 12.5px;">${symbol}${gst.toFixed(2)}</td>
        </tr>
      `;
    } else {
      gstRow = `
        <tr>
          <td colspan="3" style="text-align: right; padding: 6px 10px; border: 1px solid #e2e8f0; font-size: 12.5px; color: #64748b;">IGST (incl. on delivery):</td>
          <td style="text-align: right; padding: 6px 10px; border: 1px solid #e2e8f0; font-size: 12.5px;">${symbol}${gst.toFixed(2)}</td>
        </tr>
      `;
    }
  }

  return `
    <div style="margin-top: 24px; background-color: #ffffff; border: 1px solid #cbd5e1; border-radius: 10px; overflow: hidden; font-family: sans-serif;">
      <div style="background-color: #1e293b; color: #ffffff; padding: 12px 16px; display: flex; justify-content: space-between; align-items: center;">
        <span style="font-size: 14px; font-weight: bold; letter-spacing: 0.5px;">🧾 OFFICIAL TAX INVOICE COPY</span>
        <span style="font-size: 12px; opacity: 0.85;">Invoice ${escapeHtml(order.invoiceNumber || `#${orderCode}`)}</span>
      </div>
      
      <div style="padding: 14px 16px; background-color: #f8fafc; border-bottom: 1px solid #e2e8f0; font-size: 12px; color: #475569; line-height: 1.5;">
        <div style="margin-bottom: 4px;"><strong>Seller:</strong> Vyoma Linguistic Labs Foundation &nbsp;|&nbsp; <strong>GSTIN:</strong> ${escapeHtml(order.sellerDetails?.gstin || "29AABTV0911M1ZE")}</div>
        <div><strong>Place of Supply:</strong> ${escapeHtml(customerState || "Karnataka")} &nbsp;|&nbsp; <strong>Payment Status:</strong> ${escapeHtml(order.paymentStatus || "Paid")} (${escapeHtml(order.paymentMethod || "Online")})</div>
      </div>

      <div style="padding: 12px 16px;">
        <table style="width: 100%; border-collapse: collapse; margin: 0 0 12px 0;">
          <thead>
            <tr style="background-color: #f1f5f9; color: #334155; font-size: 12px;">
              <th style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: left;">Item Description</th>
              <th style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: center; width: 40px;">Qty</th>
              <th style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: right; width: 85px;">Unit Price</th>
              <th style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: right; width: 95px;">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${rows}
            <tr>
              <td colspan="3" style="text-align: right; padding: 6px 10px; border: 1px solid #e2e8f0; font-size: 12.5px; color: #64748b;">Subtotal:</td>
              <td style="text-align: right; padding: 6px 10px; border: 1px solid #e2e8f0; font-size: 12.5px;">${symbol}${subtotal.toFixed(2)}</td>
            </tr>
            ${discount > 0 ? `<tr>
              <td colspan="3" style="text-align: right; padding: 6px 10px; border: 1px solid #e2e8f0; font-size: 12.5px; color: #166534;">Discount:</td>
              <td style="text-align: right; padding: 6px 10px; border: 1px solid #e2e8f0; font-size: 12.5px; color: #166534;">-${symbol}${discount.toFixed(2)}</td>
            </tr>` : ''}
            <tr>
              <td colspan="3" style="text-align: right; padding: 6px 10px; border: 1px solid #e2e8f0; font-size: 12.5px; color: #64748b;">Delivery Fee:</td>
              <td style="text-align: right; padding: 6px 10px; border: 1px solid #e2e8f0; font-size: 12.5px;">${delivery > 0 ? `${symbol}${delivery.toFixed(2)}` : "FREE"}</td>
            </tr>
            ${gstRow}
            <tr style="background-color: #f8fafc; font-weight: bold;">
              <td colspan="3" style="text-align: right; padding: 8px 10px; border: 1px solid #cbd5e1; font-size: 13.5px; color: #0f172a;">Total Amount Paid:</td>
              <td style="text-align: right; padding: 8px 10px; border: 1px solid #cbd5e1; font-size: 13.5px; color: #0f172a;">${symbol}${total.toFixed(2)}</td>
            </tr>
          </tbody>
        </table>

        <div style="background-color: #eff6ff; border: 1px dashed #93c5fd; border-radius: 6px; padding: 10px 12px; font-size: 12.5px; color: #1e40af;">
          📎 <strong>PDF Invoice Attached:</strong> A formal GST Tax Invoice PDF has been generated and attached to this email for your records.
        </div>
      </div>
    </div>
  `;
}

async function sendOrderStatusUpdate(order, user, newStatus) {
  const to = String(user?.email || "").trim().toLowerCase();
  if (!to) return;

  const statusMessages = {
    Shipped: { emoji: "🚚", title: "Your order has shipped!", body: "Your order is on its way and will reach you soon." },
    Delivered: { emoji: "✅", title: "Order delivered!", body: "Your order has been delivered. We hope you love it!" },
    Cancelled: { emoji: "❌", title: "Order cancelled", body: "Your order has been cancelled." + (String(order.paymentStatus || "") === "Paid" ? " A refund will be processed shortly." : "") }
  };

  const info = statusMessages[newStatus] || { emoji: "📦", title: `Order status: ${newStatus}`, body: `Your order status has been updated to ${newStatus}.` };
  const badgeClass = `badge-${encodeURIComponent(String(newStatus).toLowerCase())}`;

  let emailBody = info.body;
  const attachments = [];

  if (newStatus === "Shipped") {
    const courier = order.courierPartner || "Delhivery";
    const trackingInfo = order.trackingId ? `
      <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin: 16px 0; font-family: sans-serif;">
        <h4 style="margin: 0 0 8px; color: #1e293b; font-size: 14px;">📦 Shipping & Tracking Details</h4>
        <p style="margin: 0 0 6px; font-size: 13px; color: #475569;">
          <strong>Courier Partner:</strong> ${escapeHtml(courier)}
        </p>
        <p style="margin: 0 0 12px; font-size: 13px; color: #475569;">
          <strong>Tracking ID:</strong> <code>${escapeHtml(order.trackingId)}</code>
        </p>
        <a href="${getCourierTrackingUrl(courier, order.trackingId)}" style="display: inline-block; padding: 8px 16px; background-color: #1e293b; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 12.5px; margin-top: 4px;" target="_blank">🔗 Track Consignment ↗</a>
      </div>
    ` : '';

    const invoiceHtml = buildShippedInvoiceHtml(order, user);
    emailBody = `
      Your order is on its way and will reach you soon.<br/>
      ${trackingInfo}
      ${invoiceHtml}
    `;

    try {
      let seller = (order?.sellerDetails && String(order.sellerDetails.gstin || "").trim())
        ? order.sellerDetails
        : null;
      if (!seller) {
        const StoreSettings = require("../models/StoreSettings");
        const settings = await StoreSettings.findOne().select("businessDetails").lean();
        seller = settings?.businessDetails || null;
      }
      const pdfBuffer = await generateInvoicePdfBuffer(order, user, seller);
      const orderCode = String(order._id || "").slice(-8).toUpperCase();
      attachments.push({
        filename: `${String(order.invoiceNumber || `Tax-Invoice-${orderCode}`).replace(/[^A-Za-z0-9-]+/g, "-")}.pdf`,
        content: pdfBuffer,
        contentType: "application/pdf"
      });
    } catch (pdfErr) {
      console.error("[Email] Failed to generate invoice PDF attachment:", pdfErr.message);
    }
  }

  const safeUserName = escapeHtml(String(user?.name || "Customer"));
  const safeOrderId = escapeHtml(String(order._id || "").slice(-8).toUpperCase());
  const safeStatus = escapeHtml(newStatus);

  const html = htmlWrapper(info.title, `
    <h2>${info.emoji} ${escapeHtml(info.title)}</h2>
    <p>Hi <strong>${safeUserName}</strong>,</p>
    <p>${emailBody}</p>
    <p>
      <strong>Order ID:</strong> ${safeOrderId}&nbsp;&nbsp;
      <span class="badge ${badgeClass}">${safeStatus}</span>
    </p>
    ${newStatus !== "Shipped" ? buildOrderItemsTable(order.items || []) : ""}
    <a class="cta" href="${siteLink("/my-orders")}">View My Orders</a>
  `);

  return sendEmail({
    to,
    subject: `${info.emoji} Order ${cleanSubject(newStatus)} — ${SITE_NAME}`,
    html,
    type: "status-update",
    orderId: String(order._id || ""),
    attachments
  });
}

/** A replacement for a damaged/defective item is on its way. */
async function sendReplacementShipped(order, user, item) {
  const to = String(user?.email || "").trim().toLowerCase();
  if (!to) return undefined;
  const replacement = item?.returnRequest?.replacement || {};
  const courier = String(replacement.courierPartner || "").trim();
  const trackingId = String(replacement.trackingId || "").trim();
  const tracking = trackingId
    ? `<p><strong>Courier:</strong> ${escapeHtml(courier || "Courier")}<br/><strong>Tracking ID:</strong> <code>${escapeHtml(trackingId)}</code>${
        courier ? `<br/><a href="${getCourierTrackingUrl(courier, trackingId)}" target="_blank">Track your replacement</a>` : ""
      }</p>`
    : "";
  const keepNote = item?.returnRequest?.keepItem
    ? "<p>You don't need to send the damaged item back.</p>"
    : "";
  const html = htmlWrapper("Your replacement is on its way", `
    <h2>Your replacement is on its way</h2>
    <p>Hi <strong>${escapeHtml(String(user?.name || "Customer"))}</strong>,</p>
    <p>We're sorry your <strong>${escapeHtml(String(item?.name || "item"))}</strong> arrived damaged. A replacement has been sent to you at no extra cost.</p>
    ${tracking}
    ${keepNote}
    <p><strong>Order ID:</strong> ${escapeHtml(String(order?._id || "").slice(-8).toUpperCase())}</p>
    <a class="cta" href="${siteLink("/my-orders")}">View My Orders</a>
  `);
  return sendEmail({
    to,
    subject: `Your replacement is on its way — ${SITE_NAME}`,
    html,
    type: "status-update",
    orderId: String(order?._id || "")
  });
}

async function sendRefundStatusUpdate(order, user, refundStatus, options = {}) {
  const to = String(user?.email || "").trim().toLowerCase();
  if (!to) return;

  const refundMessages = {
    Pending: { emoji: "⏳", title: "Refund Request Received", body: "We have received your refund request for your cancelled/returned order. Our team will review and process it shortly." },
    Processing: { emoji: "💳", title: "Refund in Process", body: "Your refund is currently being processed. It typically takes 3–5 business days to reflect in your original payment method / bank account." },
    Refunded: { emoji: "✅", title: "Refund Completed", body: "Your refund has been successfully processed! The funds have been returned to your original payment source." },
    Rejected: { emoji: "⚠️", title: "Refund Status Update", body: "Your refund request could not be processed at this time. Please contact support if you have any questions." }
  };

  const info = refundMessages[refundStatus] || {
    emoji: "💰",
    title: `Refund Status: ${refundStatus}`,
    body: `Your order refund status has been updated to ${refundStatus}.`
  };

  const badgeClass = refundStatus === "Refunded" ? "badge-delivered" : refundStatus === "Rejected" ? "badge-cancelled" : "badge-shipped";
  const safeUserName = escapeHtml(String(user?.name || "Customer"));
  const safeOrderId = escapeHtml(String(order._id || "").slice(-8).toUpperCase());
  const safeRefundStatus = escapeHtml(refundStatus);

  let breakdownHtml = "";
  if (Array.isArray(options?.lines) && options.lines.length > 0) {
    const rows = options.lines.map((l) =>
      `<tr>
        <td style="padding: 6px 10px; border-bottom: 1px solid #e5e7eb;">${escapeHtml(String(l.label || ""))}</td>
        <td style="padding: 6px 10px; border-bottom: 1px solid #e5e7eb; text-align: right; font-weight: 600;">
          ${Number(l.amount) < 0 ? "-" : ""}₹${Math.abs(Number(l.amount) || 0).toFixed(2)}
        </td>
      </tr>`
    ).join("");

    const displayAmount = Number(options?.refundAmount ?? order.refundedAmountInInr ?? 0).toFixed(2);
    breakdownHtml = `
      <div style="margin: 16px 0; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 12px;">
        <h4 style="margin: 0 0 8px; font-size: 14px; color: #374151;">Refund Breakdown</h4>
        <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
          ${rows}
          <tr>
            <td style="padding: 8px 10px 0; font-weight: bold; color: #111827;">Total Refunded</td>
            <td style="padding: 8px 10px 0; text-align: right; font-weight: bold; color: #166534;">₹${displayAmount}</td>
          </tr>
        </table>
      </div>
    `;
  }

  const html = htmlWrapper(info.title, `
    <h2>${info.emoji} ${escapeHtml(info.title)}</h2>
    <p>Hi <strong>${safeUserName}</strong>,</p>
    <p>${escapeHtml(info.body)}</p>
    <p>
      <strong>Order ID:</strong> ${safeOrderId}&nbsp;&nbsp;
      <span class="badge ${badgeClass}">Refund: ${safeRefundStatus}</span>
    </p>
    ${breakdownHtml}
    ${buildOrderItemsTable(order.items || [])}
    <a class="cta" href="${siteLink("/my-orders")}">View My Orders</a>
  `);

  return sendEmail({
    to,
    subject: `${info.emoji} Refund Update: ${cleanSubject(refundStatus)} — Order #${safeOrderId}`,
    html,
    type: "refund-update",
    orderId: String(order._id || "")
  });
}

async function sendReturnStatusEmail({ order, user, item, kind, adminReason, returnAddress }) {
  try {
    const to = String(user?.email || "").trim().toLowerCase();
    if (!to) return;

    const safeUserName = escapeHtml(String(user?.name || "Customer"));
    const safeItemName = escapeHtml(String(item?.name || "Product"));
    const safeOrderId = escapeHtml(String(order?._id || "").slice(-8).toUpperCase());

    let subject = "";
    let title = "";
    let emoji = "";
    let bodyContent = "";

    if (kind === "approved") {
      emoji = "📦";
      title = "Return Request Approved";
      subject = `${emoji} Return Approved: ${cleanSubject(item?.name || "Product")} — Order #${safeOrderId}`;

      let addressText = "Our team will share the return address shortly";
      if (returnAddress) {
        const parts = [returnAddress.name, returnAddress.address]
          .map((s) => String(s || "").trim())
          .filter(Boolean);
        if (parts.length > 0) {
          addressText = parts.join(", ");
        }
      }
      const safeAddress = escapeHtml(addressText);

      bodyContent = `
        <h2>${emoji} Return Request Approved</h2>
        <p>Hi <strong>${safeUserName}</strong>,</p>
        <p>Your return request for <strong>${safeItemName}</strong> on Order #${safeOrderId} has been approved.</p>
        <div style="margin: 16px 0; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px;">
          <h4 style="margin: 0 0 6px; font-size: 14px; color: #1e293b;">Return Instructions:</h4>
          <p style="margin: 0 0 10px; font-size: 13.5px; color: #475569; line-height: 1.5;">
            Please post the item within <strong>14 days</strong> to the following return address:
          </p>
          <div style="background: #fff; border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; font-size: 13.5px; color: #0f172a; line-height: 1.5;">
            <strong>Return Address:</strong><br />
            ${safeAddress}
          </div>
          <p style="margin: 10px 0 0; font-size: 13.5px; color: #475569; line-height: 1.5;">
            Once shipped, please visit <strong>My Orders</strong> on our website and add your courier name and tracking number so we can track its arrival.
          </p>
        </div>
        <a class="cta" href="${siteLink("/my-orders")}">Go to My Orders</a>
      `;
    } else if (kind === "rejected") {
      emoji = "⚠️";
      title = "Return Request Not Approved";
      subject = `${emoji} Return Request Update — Order #${safeOrderId}`;
      const safeReason = escapeHtml(String(adminReason || "Item does not meet return eligibility criteria."));

      bodyContent = `
        <h2>${emoji} Return Request Update</h2>
        <p>Hi <strong>${safeUserName}</strong>,</p>
        <p>Your return request for <strong>${safeItemName}</strong> on Order #${safeOrderId} was not approved.</p>
        <div style="margin: 16px 0; background: #fef2f2; border: 1px solid #fee2e2; border-radius: 8px; padding: 14px;">
          <strong style="color: #991b1b; font-size: 13.5px;">Reason for rejection:</strong>
          <p style="margin: 6px 0 0; color: #7f1d1d; font-size: 13.5px;">${safeReason}</p>
        </div>
        <p style="font-size: 13px; color: #64748b;">If you believe this is an error or have questions, please feel free to contact our support team.</p>
        <a class="cta" href="${siteLink("/my-orders")}">View Order</a>
      `;
    } else if (kind === "received") {
      emoji = "📥";
      title = "Return Item Received";
      subject = `${emoji} Return Item Received: ${cleanSubject(item?.name || "Product")} — Order #${safeOrderId}`;
      const condition = String(item?.returnRequest?.condition || "Good").trim();
      const safeCondition = escapeHtml(condition);
      const isGood = condition.toLowerCase() === "good";
      const followUpMsg = isGood
        ? "your refund will be processed shortly."
        : "our team has noted the condition and will contact you about the refund.";

      bodyContent = `
        <h2>${emoji} Returned Item Received</h2>
        <p>Hi <strong>${safeUserName}</strong>,</p>
        <p>We have safely received your returned item: <strong>${safeItemName}</strong> for Order #${safeOrderId}.</p>
        <div style="margin: 16px 0; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px;">
          <p style="margin: 0; font-size: 13.5px; color: #334155;">
            <strong>Received Condition:</strong> <span style="font-weight: 600; color: ${isGood ? "#166534" : "#b45309"};">${safeCondition}</span>
          </p>
          <p style="margin: 8px 0 0; font-size: 13.5px; color: #475569;">
            ${escapeHtml(followUpMsg)}
          </p>
        </div>
        <a class="cta" href="${siteLink("/my-orders")}">View My Orders</a>
      `;
    } else {
      return;
    }

    const html = htmlWrapper(title, bodyContent);

    return await sendEmail({
      to,
      subject,
      html,
      type: "return-status",
      orderId: String(order?._id || "")
    });
  } catch (err) {
    console.error("[Email] Non-blocking sendReturnStatusEmail error:", err.message);
  }
}


async function sendLowStockAdminAlert(products) {
  if (!ADMIN_EMAIL) return;
  const rows = products.map((p) =>
    `<tr>
      <td>${escapeHtml(p.name || "")}</td>
      <td><span class="badge badge-low">${Number(p.stock || 0)} left</span></td>
      <td>${escapeHtml(p.category || "")}</td>
      <td>${p.wishlistCount > 0 ? `<strong>${Number(p.wishlistCount)} user(s) have wishlisted this</strong>` : "—"}</td>
    </tr>`
  ).join("");

  const html = htmlWrapper("Low Stock Alert", `
    <h2>⚠️ Low Stock Alert</h2>
    <p>The following products are running low on stock:</p>
    <table>
      <thead><tr><th>Product</th><th>Stock</th><th>Category</th><th>Wishlisted By</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p>Please restock these items to avoid lost sales.</p>
    <a class="cta" href="${siteLink("/admin/products")}">Go to Warehouse</a>
  `);

  return sendEmail({
    to: ADMIN_EMAIL,
    subject: `⚠️ Low Stock Alert — ${products.length} product(s) — ${SITE_NAME}`,
    html,
    type: "low-stock-admin"
  });
}

async function sendOrphanPaymentAlert({ razorpayPaymentId, razorpayOrderId, amountMinor, currency = "INR", capturedAt, userEmail = "" } = {}) {
  if (!ADMIN_EMAIL) {
    console.warn("[PaymentReconciler] No ADMIN_EMAIL set for orphan payment alert");
    return;
  }

  const formattedAmount = (Number(amountMinor || 0) / 100).toFixed(2);
  const timeStr = capturedAt ? new Date(capturedAt).toUTCString() : new Date().toUTCString();

  const bodyHtml = `
    <h2>⚠️ Unmatched / Orphan Payment Alert</h2>
    <p>A payment was captured in Razorpay but has no corresponding order in the store after 15 minutes.</p>
    <table style="width: 100%; border-collapse: collapse; margin: 16px 0;">
      <tr><td style="padding: 6px; font-weight: bold;">Payment ID:</td><td style="padding: 6px; font-family: monospace;">${escapeHtml(razorpayPaymentId)}</td></tr>
      <tr><td style="padding: 6px; font-weight: bold;">Razorpay Order ID:</td><td style="padding: 6px; font-family: monospace;">${escapeHtml(razorpayOrderId)}</td></tr>
      <tr><td style="padding: 6px; font-weight: bold;">Amount:</td><td style="padding: 6px;">${escapeHtml(currency)} ${formattedAmount}</td></tr>
      <tr><td style="padding: 6px; font-weight: bold;">Captured At:</td><td style="padding: 6px;">${escapeHtml(timeStr)}</td></tr>
      <tr><td style="padding: 6px; font-weight: bold;">Customer Email:</td><td style="padding: 6px;">${escapeHtml(userEmail || "Unknown / Guest")}</td></tr>
    </table>
    <p>Please review and refund or resolve this payment in the admin dashboard.</p>
    <a class="cta" href="${siteLink("/admin/unmatched-payments")}">Review Unmatched Payments</a>
  `;

  const html = htmlWrapper("Orphan Payment Alert", bodyHtml);

  return sendEmail({
    to: ADMIN_EMAIL,
    subject: `⚠️ Unmatched Payment Alert: ${razorpayPaymentId} (${currency} ${formattedAmount}) — ${SITE_NAME}`,
    html,
    type: "orphan-payment-admin"
  });
}

async function sendWishlistLowStockAlert(user, products) {
  if (user?._id) {
    const dbUser = await User.findById(user._id).select("marketingOptOut").lean();
    if (dbUser?.marketingOptOut) return;
  }

  const to = String(user?.email || "").trim().toLowerCase();
  if (!to) return;

  const rows = products.map((p) =>
    `<tr>
      <td>${escapeHtml(p.name || "")}</td>
      <td><span class="badge badge-low">Only ${Number(p.stock || 0)} left!</span></td>
      <td>${escapeHtml(p.category || "")}</td>
    </tr>`
  ).join("");

  const safeUserName = escapeHtml(String(user?.name || "Customer"));

  const html = htmlWrapper("Items in Your Wishlist Are Running Low", `
    <h2>🔔 Items in Your Wishlist Are Running Low!</h2>
    <p>Hi <strong>${safeUserName}</strong>,</p>
    <p>Some products you've saved in your wishlist are running low on stock. Don't miss out!</p>
    <table>
      <thead><tr><th>Product</th><th>Stock</th><th>Category</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <a class="cta" href="${siteLink("/wishlist")}">View My Wishlist</a>
  `);

  const { footerHtml, headers } = marketingExtras(user);

  return sendEmail({
    to,
    subject: `🔔 Items in your wishlist are running low — ${SITE_NAME}`,
    html: html + footerHtml,
    headers,
    type: "wishlist-alert"
  });
}

async function sendBroadcastEmail({ subject, html, recipients = [] }) {
  const results = [];
  for (const recipient of recipients) {
    if (recipient?.marketingOptOut === true) continue;
    const to = String(recipient?.email || recipient || "").trim().toLowerCase();
    if (!to) continue;
    const { footerHtml, headers } = marketingExtras(recipient);
    const result = await sendEmail({ to, subject, html: html + footerHtml, headers, type: "broadcast" });
    results.push({ to, ...result });
  }
  return results;
}

async function sendTestEmail(to, stream = "transactional") {
  const label = stream === "marketing" ? "promotional" : "order and account";
  const html = htmlWrapper("Test Email", `
    <h2>✅ Email is working!</h2>
    <p>This is a test email from <strong>${SITE_NAME}</strong>, sent through the ${label} email server.</p>
    <p>If you received this, your email configuration is correct.</p>
  `);
  return sendEmail({ to, subject: `Test Email — ${SITE_NAME}`, html, type: "test", stream });
}

/** A test of a real campaign: the admin's own subject and content, to one address. */
async function sendCampaignTestEmail({ to, subject, html, stream = "transactional" }) {
  return sendEmail({ to, subject: `[TEST] ${cleanSubject(subject)}`, html, type: "test", stream });
}

async function sendGiftPassEmail({ to, buyerName, giftCode, productName, orderId, accessSetUpByTeam = false }) {
  const safeBuyerName = escapeHtml(buyerName);
  const safeProductName = escapeHtml(productName);
  const safeGiftCode = escapeHtml(giftCode);

  const html = htmlWrapper("You've Received a Sanskrit Gift Pass!", `
    <h2>🎁 You've Received a Sanskrit Gift Pass!</h2>
    <p>Pranam,</p>
    <p><strong>${safeBuyerName}</strong> has purchased a Sanskrit digital flipbook for you as a gift!</p>
    
    <div style="margin: 24px 0; padding: 18px; border: 2px dashed #ff9900; background-color: #fffbeb; border-radius: 8px; text-align: center;">
      <p style="margin: 0 0 6px 0; font-size: 13px; font-weight: bold; color: #d97706; text-transform: uppercase; letter-spacing: 0.5px;">Your Gift Item</p>
      <h3 style="margin: 0 0 14px 0; font-size: 18px; color: #1e293b;">${safeProductName}</h3>
      <p style="margin: 0 0 4px 0; font-size: 11px; text-transform: uppercase; color: #64748b; letter-spacing: 0.5px;">Gift Pass Code</p>
      <code style="font-size: 22px; font-weight: bold; color: #1e293b; letter-spacing: 1px; background-color: #f1f5f9; padding: 6px 12px; border-radius: 4px; border: 1px solid #cbd5e1; display: inline-block;">${safeGiftCode}</code>
    </div>

    <p><strong>How to redeem your gift:</strong></p>
    <ol style="padding-left: 20px; margin-bottom: 24px;">
      <li style="margin-bottom: 8px;">Create or log into your account at <a href="${siteLink("/")}" style="color: #2563eb; text-decoration: underline;">Digital Sanskrit Guru</a>.</li>
      <li style="margin-bottom: 8px;">Click on the <strong>🎟️ Redeem Gift Pass</strong> link in the top menu bar (or inside your library).</li>
      <li style="margin-bottom: 8px;">Enter the unique Gift Pass code shown above to unlock your copy!</li>
    </ol>
    
    <p>${
      accessSetUpByTeam
        ? "Once you redeem it, our team sets up your access (usually within 24–48 hours) and emails you when it's ready. It will then appear in your Digital Library."
        : "Once redeemed, the book will be instantly added to your digital library for browser reading."
    }</p>
  `);

  return sendEmail({
    to,
    subject: `🎁 You received a gift: ${cleanSubject(productName)} — ${SITE_NAME}`,
    html,
    type: "gift-pass",
    orderId
  });
}

async function sendBulkEnquiryEmail({ name, email, phone, quantity, productName, institution, message }) {
  const adminEmail = process.env.ADMIN_EMAIL || "admin@digitalsanskritguru.com";
  const safeName = escapeHtml(name);
  const safeEmail = escapeHtml(email);
  const safePhone = escapeHtml(phone || "Not Provided");
  const safeQuantity = escapeHtml(quantity);
  const safeProductName = escapeHtml(productName);
  const safeInstitution = escapeHtml(institution || "Not Provided");
  const safeMessage = escapeHtml(message || "No message provided.");

  const html = htmlWrapper(
    "New Bulk Purchase Enquiry",
    `
    <h2 style="color: #1e293b; margin-top: 0;">New Wholesale/Bulk Enquiry</h2>
    <p>A user has requested a bulk/wholesale quote for a product.</p>
    <table style="width: 100%; border-collapse: collapse; margin-top: 16px; margin-bottom: 24px;">
      <tr>
        <td style="padding: 10px; border: 1px solid #e2e8f0; font-weight: bold; width: 180px; background-color: #f8fafc;">Product Name</td>
        <td style="padding: 10px; border: 1px solid #e2e8f0; color: #334155; font-weight: 600;">${safeProductName}</td>
      </tr>
      <tr>
        <td style="padding: 10px; border: 1px solid #e2e8f0; font-weight: bold; background-color: #f8fafc;">Quantity Requested</td>
        <td style="padding: 10px; border: 1px solid #e2e8f0; color: #334155; font-weight: 600;">${safeQuantity} units</td>
      </tr>
      <tr>
        <td style="padding: 10px; border: 1px solid #e2e8f0; font-weight: bold; background-color: #f8fafc;">Customer Name</td>
        <td style="padding: 10px; border: 1px solid #e2e8f0; color: #334155;">${safeName}</td>
      </tr>
      <tr>
        <td style="padding: 10px; border: 1px solid #e2e8f0; font-weight: bold; background-color: #f8fafc;">Customer Email</td>
        <td style="padding: 10px; border: 1px solid #e2e8f0; color: #334155;"><a href="mailto:${safeEmail}">${safeEmail}</a></td>
      </tr>
      <tr>
        <td style="padding: 10px; border: 1px solid #e2e8f0; font-weight: bold; background-color: #f8fafc;">Phone Number</td>
        <td style="padding: 10px; border: 1px solid #e2e8f0; color: #334155;">${safePhone}</td>
      </tr>
      <tr>
        <td style="padding: 10px; border: 1px solid #e2e8f0; font-weight: bold; background-color: #f8fafc;">Institution / School</td>
        <td style="padding: 10px; border: 1px solid #e2e8f0; color: #334155;">${safeInstitution}</td>
      </tr>
      <tr>
        <td style="padding: 10px; border: 1px solid #e2e8f0; font-weight: bold; background-color: #f8fafc;">Customer Message</td>
        <td style="padding: 10px; border: 1px solid #e2e8f0; color: #334155;">${safeMessage}</td>
      </tr>
    </table>
    <p>Please reply directly to the customer at <a href="mailto:${safeEmail}">${safeEmail}</a> to send the wholesale pricing and shipping details.</p>
    `
  );

  return sendEmail({
    to: adminEmail,
    subject: `✉️ New Wholesale Bulk Enquiry for ${cleanSubject(productName)} (${cleanSubject(quantity)} units)`,
    html,
    type: "bulk-enquiry"
  });
}

async function sendSupportInterestEmail({ name, email, phone, organisation, supportTypeLabel, message }) {
  const adminEmail = process.env.ADMIN_EMAIL || "admin@digitalsanskritguru.com";
  const safeEmail = escapeHtml(email);
  const row = (label, value) => `
      <tr>
        <td style="padding: 10px; border: 1px solid #e2e8f0; font-weight: bold; width: 180px; background-color: #f8fafc;">${label}</td>
        <td style="padding: 10px; border: 1px solid #e2e8f0; color: #334155; white-space: pre-wrap;">${value}</td>
      </tr>`;

  const html = htmlWrapper(
    "New Support Request",
    `
    <h2 style="color: #1e293b; margin-top: 0;">Someone would like to support Digital Sanskrit Guru</h2>
    <p>A visitor filled in the Support us form. It is saved in Admin, Support Requests.</p>
    <table style="width: 100%; border-collapse: collapse; margin-top: 16px; margin-bottom: 24px;">
      ${row("How they want to help", escapeHtml(supportTypeLabel))}
      ${row("Name", escapeHtml(name))}
      ${row("Email", `<a href="mailto:${safeEmail}">${safeEmail}</a>`)}
      ${row("Phone", escapeHtml(phone || "Not provided"))}
      ${row("Organisation", escapeHtml(organisation || "Not provided"))}
      ${row("Message", escapeHtml(message))}
    </table>
    <p>Reply directly to <a href="mailto:${safeEmail}">${safeEmail}</a>.</p>
    `
  );

  return sendEmail({
    to: adminEmail,
    subject: `New support request: ${cleanSubject(supportTypeLabel)} from ${cleanSubject(name)}`,
    html,
    type: "support-interest"
  });
}

async function sendWishlistReminderEmail(user, wishlistItems = []) {
  if (user?._id) {
    const dbUser = await User.findById(user._id).select("marketingOptOut").lean();
    if (dbUser?.marketingOptOut) return;
  }

  const to = String(user?.email || "").trim().toLowerCase();
  if (!to || !Array.isArray(wishlistItems) || wishlistItems.length === 0) return;

  const userName = escapeHtml(user.name || "Sanskrit Enthusiast");

  const productRowsHtml = wishlistItems.slice(0, 5).map((item) => {
    const pName = escapeHtml(item.name || "Product");
    const pPrice = item.price ? `₹${Number(item.price)}` : "Available now";
    const pImg = escapeHtml(item.image || "https://digitalsanskritguru.com/placeholder.png");
    // OnDemand items carry their own page link
    const pLink = item.link
      ? siteLink(item.link)
      : siteLink(`/product/${encodeURIComponent(String(item._id || ""))}`);

    return `
      <tr>
        <td style="padding: 12px; border-bottom: 1px solid #e2e8f0; width: 70px; text-align: center;">
          <img src="${pImg}" alt="${pName}" style="width: 56px; height: 56px; object-fit: cover; border-radius: 6px; border: 1px solid #cbd5e1;" />
        </td>
        <td style="padding: 12px; border-bottom: 1px solid #e2e8f0; vertical-align: middle;">
          <a href="${pLink}" style="font-size: 14px; font-weight: bold; color: #1e293b; text-decoration: none;">${pName}</a>
          <div style="font-size: 13px; color: #2563eb; font-weight: 600; margin-top: 4px;">${pPrice}</div>
        </td>
        <td style="padding: 12px; border-bottom: 1px solid #e2e8f0; text-align: right; vertical-align: middle; width: 100px;">
          <a href="${pLink}" style="display: inline-block; padding: 6px 12px; background-color: #2563eb; color: #ffffff; text-decoration: none; font-size: 12px; font-weight: bold; border-radius: 4px;">Buy Now</a>
        </td>
      </tr>
    `;
  }).join("");

  const bodyHtml = `
    <p>Namaste <strong>${userName}</strong>,</p>
    <p>We noticed you saved some valuable titles to your Wishlist recently! They are still waiting for you:</p>

    <table style="width: 100%; border-collapse: collapse; margin: 20px 0; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
      ${productRowsHtml}
    </table>

    <div style="text-align: center; margin: 28px 0 16px 0;">
      <a href="${siteLink("/wishlist")}" style="display: inline-block; padding: 12px 24px; background-color: #d97706; color: #ffffff; text-decoration: none; font-size: 15px; font-weight: bold; border-radius: 6px; box-shadow: 0 2px 8px rgba(217, 119, 6, 0.3);">
        🎁 View Complete Wishlist
      </a>
    </div>

    <p style="color: #64748b; font-size: 13px; text-align: center; margin-top: 20px;">
      Need assistance or bulk print copies? Reply to this email or chat with our team anytime!
    </p>
  `;

  const html = htmlWrapper(
    "Wishlist Reminder — Digital Sanskrit Guru",
    bodyHtml,
    "#1e293b",
    "#d97706",
    "Your Wishlist is Waiting! 🎁",
    "Pick up where you left off"
  );

  const { footerHtml, headers } = marketingExtras(user);

  return sendEmail({
    to,
    subject: `🎁 Items in your wishlist are waiting for you, ${cleanSubject(user?.name || "Sanskrit Enthusiast")}!`,
    html: html + footerHtml,
    headers,
    type: "wishlist-reminder"
  });
}

function resolveDigitalAccessHeading(items, fallback) {
  const hasPending = Array.isArray(items) && items.some(
    (item) =>
      item &&
      item.accessManual === true &&
      !item.accessGrantedAt &&
      String(item.returnRequest?.status || "").trim().toLowerCase() !== "refunded"
  );
  if (hasPending) {
    return "We are setting up your access";
  }

  if (typeof fallback === "string") {
    return fallback;
  }

  const { isMixed = false, hasExternalDelivery = false } = fallback || {};
  if (isMixed) {
    return hasExternalDelivery ? "Digital Access Unlocked!" : "⚡ Instant Digital Access Unlocked!";
  }
  return hasExternalDelivery ? "Digital Access Granted!" : "⚡ Instant Digital Access Granted!";
}

function resolveExternalAccessNotice(items) {
  const pendingManualItems = Array.isArray(items)
    ? items.filter((item) =>
        item &&
        item.accessManual === true &&
        !item.accessGrantedAt &&
        String(item.returnRequest?.status || "").trim().toLowerCase() !== "refunded"
      )
    : [];

  return pendingManualItems.length > 0
    ? buildPendingAccessNotice(pendingManualItems)
    : "Your access link is waiting in My Library.";
}

function buildPendingAccessNotice(pendingItems) {
  const list = Array.isArray(pendingItems) ? pendingItems : [];
  const names = list.map((it) => escapeHtml(it.name || "Item")).join(", ");
  return `We are setting up your access for ${names}. You will get another email as soon as it is ready.`;
}

function buildPendingAccessNoticeBox(pendingItems) {
  const items = Array.isArray(pendingItems) ? pendingItems : [];
  if (items.length === 0) return "";
  const noticeText = buildPendingAccessNotice(items);
  return `<div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 14px 16px; margin: 16px 0; font-family: sans-serif;"><p style="margin: 0; font-size: 13.5px; color: #166534; line-height: 1.4;">${noticeText}</p></div>`;
}

function applyDigitalAccessNoticeToBody(bodyTemplate, pendingItems = []) {
  if (typeof bodyTemplate !== "string" || !bodyTemplate) return bodyTemplate;
  const items = Array.isArray(pendingItems) ? pendingItems : [];
  const hasPending = items.length > 0;
  const boxHtml = hasPending ? buildPendingAccessNoticeBox(items) : "";

  if (bodyTemplate.includes("{{DIGITAL_ACCESS_NOTICE}}")) {
    return bodyTemplate.replaceAll("{{DIGITAL_ACCESS_NOTICE}}", boxHtml);
  }
  if (hasPending) {
    if (bodyTemplate.includes("{{ITEMS_TABLE}}")) {
      return bodyTemplate.replace("{{ITEMS_TABLE}}", `${boxHtml}\n{{ITEMS_TABLE}}`);
    }
    return `${bodyTemplate}\n${boxHtml}`;
  }
  return bodyTemplate;
}

function buildAccessGrantedEmail(order, user, grantedItems, note, credentials = null) {
  const subject = cleanSubject(`Your access is ready — ${SITE_NAME}`);
  const items = Array.isArray(grantedItems) ? grantedItems : [];
  const itemsList = items
    .map((it) => {
      const hasComponents = Array.isArray(it.bundleItems) && it.bundleItems.length > 0;
      let componentsHtml = "";
      if (hasComponents) {
        const subList = it.bundleItems
          .map((bi) => `<li style="font-size: 13px; color: #64748b; font-weight: normal;">${escapeHtml(bi.name || "Item")}</li>`)
          .join("");
        componentsHtml = `<ul style="margin: 4px 0 0 0; padding-left: 20px;">${subList}</ul>`;
      }
      return `<li><strong>${escapeHtml(it.name || "Item")}</strong>${componentsHtml}</li>`;
    })
    .join("");

  let noteBox = "";
  const trimmedNote = typeof note === "string" ? note.trim() : "";
  if (trimmedNote) {
    const escapedNote = escapeHtml(trimmedNote).replace(/\n/g, "<br/>");
    noteBox = `
      <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin: 20px 0; font-family: sans-serif;">
        <strong style="color: #334155; display: block; margin-bottom: 6px;">Instructions / Access Note:</strong>
        <p style="margin: 0; color: #475569; font-size: 14px; line-height: 1.5;">${escapedNote}</p>
      </div>`;
  }

  // Login details for an account our team created on the other website (this email only)
  let loginBox = "";
  if (credentials?.loginEmail) {
    const rows = [
      credentials.loginUrl
        ? `<tr><td style="padding: 4px 12px 4px 0; color: #64748b;">Login page</td><td style="padding: 4px 0;"><a href="${escapeHtml(credentials.loginUrl)}" style="color: #2563eb;">${escapeHtml(credentials.loginUrl)}</a></td></tr>`
        : "",
      `<tr><td style="padding: 4px 12px 4px 0; color: #64748b;">Email</td><td style="padding: 4px 0;"><strong>${escapeHtml(credentials.loginEmail)}</strong></td></tr>`,
      credentials.tempPassword
        ? `<tr><td style="padding: 4px 12px 4px 0; color: #64748b;">Password</td><td style="padding: 4px 0;"><code style="font-size: 15px; font-weight: bold; background: #f1f5f9; padding: 3px 8px; border-radius: 4px; border: 1px solid #cbd5e1;">${escapeHtml(credentials.tempPassword)}</code></td></tr>`
        : ""
    ].join("");
    loginBox = `
      <div style="background-color: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 16px; margin: 20px 0; font-family: sans-serif;">
        <strong style="color: #1e3a8a; display: block; margin-bottom: 8px;">Your login details</strong>
        <table style="border-collapse: collapse; font-size: 14px; color: #1e293b;">${rows}</table>
        ${
          credentials.tempPassword
            ? `<p style="margin: 10px 0 0; color: #475569; font-size: 13px;">This is a temporary password. Please change it after you first log in, and keep this email private.</p>`
            : ""
        }
      </div>`;
  }

  const bodyHtml = `
    <h2>Your access is ready! 🎉</h2>
    <p>Hi <strong>${escapeHtml(user?.name || "Customer")}</strong>,</p>
    <p>We are pleased to inform you that access to your digital item(s) has been granted and is now available in your library.</p>
    <ul style="line-height: 1.8; color: #334155;">
      ${itemsList}
    </ul>
    ${loginBox}
    ${noteBox}
    <p>You can view your materials anytime from your library:</p>
    <a class="cta" href="${siteLink("/my-library")}">Go to My Library</a>
    <p style="color: #64748b; font-size: 13px; margin-top: 24px;">If you have any questions or need assistance accessing your content, simply reply to this email.</p>
  `;

  const html = htmlWrapper("Access Ready", bodyHtml);
  return { subject, html };
}

async function sendAccessGrantedEmail(order, user, grantedItems, note, credentials = null) {
  const to = String(user?.email || "").trim().toLowerCase();
  if (!to) return { skipped: true };
  const { subject, html } = buildAccessGrantedEmail(order, user, grantedItems, note, credentials);
  return sendEmail({
    to,
    subject,
    html,
    type: "access-granted",
    orderId: String(order?._id || "")
  });
}

function buildAccessPendingAdminAlert(order, pendingItems, customer) {
  const idStr = order?.invoiceNumber ? String(order.invoiceNumber) : String(order?._id || "").slice(-8).toUpperCase();
  const subject = cleanSubject(`⚠️ Manual Access Required — Order #${idStr} — ${SITE_NAME}`);
  const items = Array.isArray(pendingItems) ? pendingItems : [];
  const itemsList = items
    .map((it) => {
      const hasComponents = Array.isArray(it.bundleItems) && it.bundleItems.length > 0;
      let componentsHtml = "";
      if (hasComponents) {
        const subList = it.bundleItems
          .map((bi) => `<li style="font-size: 13px; color: #64748b; font-weight: normal;">${escapeHtml(bi.name || "Item")}</li>`)
          .join("");
        componentsHtml = `<ul style="margin: 4px 0 0 0; padding-left: 20px;">${subList}</ul>`;
      }
      return `<li>${escapeHtml(it.name || "Item")} (qty: ${it.quantity || 1})${componentsHtml}</li>`;
    })
    .join("");

  const custName = escapeHtml(customer?.name || "Customer");
  const custEmail = escapeHtml(customer?.email || "—");

  const bodyHtml = `
    <h2>⚠️ Manual Access Setup Needed</h2>
    <p>A customer has paid for one or more products that require manual access provisioning on an external platform.</p>
    <p><strong>Order ID:</strong> ${escapeHtml(String(order?.invoiceNumber || order?._id || ""))}</p>
    <p><strong>Customer:</strong> ${custName} (${custEmail})</p>
    <h3>Pending Items:</h3>
    <ul style="line-height: 1.8; color: #334155;">
      ${itemsList}
    </ul>
    <p>Once you have configured their access on the external site, click below to mark access as granted:</p>
    <a class="cta" href="${siteLink("/admin/orders")}">Go to Admin Orders</a>
  `;

  const html = htmlWrapper("Manual Access Required", bodyHtml);
  return { to: ADMIN_EMAIL, subject, html };
}

async function sendAccessPendingAdminAlert(order, pendingItems, customer) {
  if (!ADMIN_EMAIL) return { skipped: true };
  const { to, subject, html } = buildAccessPendingAdminAlert(order, pendingItems, customer);
  return sendEmail({
    to,
    subject,
    html,
    type: "access-pending-admin",
    orderId: String(order?._id || "")
  });
}

module.exports = {
  sendReplacementShipped,
  sendEmail,
  sendOrderConfirmation,
  sendOrderStatusUpdate,
  sendRefundStatusUpdate,
  sendLowStockAdminAlert,
  sendOrphanPaymentAlert,
  sendWishlistLowStockAlert,
  sendBroadcastEmail,
  sendTestEmail,
  sendCampaignTestEmail,
  sendGiftPassEmail,
  sendBulkEnquiryEmail,
  sendSupportInterestEmail,
  sendWishlistReminderEmail,
  sendReturnStatusEmail,
  buildPendingAccessNotice,
  buildPendingAccessNoticeBox,
  applyDigitalAccessNoticeToBody,
  resolveExternalAccessNotice,
  resolveDigitalAccessHeading,
  buildAccessGrantedEmail,
  sendAccessGrantedEmail,
  buildAccessPendingAdminAlert,
  sendAccessPendingAdminAlert,
  // Shared with the OnDemand order emails (utils/onDemandMessages.js)
  htmlWrapper,
  escapeHtml,
  getCourierTrackingUrl
};
