


"use server";

import { resolvePartnerPromo } from "@/lib/partner-promo";
import { calculateDiscount } from "@/lib/promotions";
import { randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBookingPaymentMode, type BookingPaymentMode } from "@/lib/booking-payment-mode";
import { EARLY_CLOSING_DATE, EARLY_CLOSING_TIME, LATE_OPENING_DATE, LATE_OPENING_TIME, isTimeSlotSelectable } from "@/lib/time-slots";
import { getMessages, normalizeLanguage } from "@/lib/i18n";
import { sendPushToAll } from "@/lib/push/send-push";
import {
  getFreeShowerRoom,
  getShowerDurationMinutes,
  getShowerEndTime,
  timeToMinutes,
} from "@/lib/showers";

type CheckoutItem = {
  id: string;
  title: string;
  quantity: number | string;
  unitPrice: number | string;
  totalPrice: number | string;
  productType?: string;
  meta?: Record<string, unknown>;
};

type CheckoutPayload = {
  customerName: string;
  customerCity: string;
  customerEmail: string;
  customerPhone?: string;
  notes?: string;
  language?: string;
  source?: string;
  promoCode?: string;
  expectedPaymentMode?: BookingPaymentMode;
  items: CheckoutItem[];
};

function getTodayMadridDate() {
  const now = new Date();

  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function itemHasLuggage(item: {
  productCode?: string;
  productName?: string;
  title?: string;
}) {
  const productCode = String(item.productCode || "").toLowerCase();
  const productName = String(item.productName || item.title || "").toLowerCase();

  return (
    productCode === "luggage" ||
    productCode === "combo" ||
    productName.includes("luggage") ||
    productName.includes("bagagem") ||
    productName.includes("equipaje") ||
    productName.includes("bagagli") ||
    productName.includes("bagasje") ||
    productName.includes("bagaż") ||
    productName.includes("gepäck") ||
    productName.includes("csomag") ||
    productName.includes("matkatavara")
  );
}

function getItemServiceDate(item: {
  date?: string;
  serviceDate?: string;
  meta?: {
    date?: string;
  };
}) {
  return item.date || item.serviceDate || item.meta?.date || "";
}

function generateBookingCode() {
  const random = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `ALI-${random}`;
}

function generateCancellationToken() {
  return randomBytes(32).toString("hex");
}

function isFutureDate(value?: string | null) {
  if (!value) return false;

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return false;

  return date.getTime() > Date.now();
}

function promotionEmailSummary(params: { items: Array<{ totalPrice: number; meta?: Record<string, unknown> }>; totalAmount: number }) {
  const meta = params.items.find(item => item.meta?.partnerDiscountPercent)?.meta;
  if (!meta) return "";
  const subtotal = params.items.reduce((sum, item) => sum + item.totalPrice, 0);
  // Codes are server-normalized and restricted to letters, digits, - and _.
  return `Subtotal: € ${subtotal.toFixed(2)} · Promo ${String(meta.partnerPromoCode)} (${Number(meta.partnerDiscountPercent)}%): −€ ${(subtotal - params.totalAmount).toFixed(2)}`;
}

function formatPrice(value: number) {
  return value.toFixed(2);
}

function getServiceDateFromItems(items: Array<{ meta?: Record<string, unknown> }>) {
  const firstDate = items.find((item) => {
    const date = item.meta?.date;
    return typeof date === "string" && date.trim();
  })?.meta?.date;

  if (typeof firstDate === "string" && firstDate.trim()) {
    return firstDate;
  }

  return new Date().toISOString().split("T")[0];
}

function formatHumanDate(dateValue: unknown) {
  if (typeof dateValue !== "string" || !dateValue) return "";

  const date = new Date(`${dateValue}T00:00:00`);
  if (Number.isNaN(date.getTime())) return dateValue;

  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  }).format(date);
}

function formatTimeRange(value: unknown) {
  if (typeof value !== "string" || !value) return "";

  return value
    .replace(/h/g, ":")
    .replace(/(\d{2}):(\d{2})-(\d{2}):(\d{2})/, "$1:$2 – $3:$4");
}

function formatShowerDuration(value: unknown) {
  const minutes = Number(value);

  if (!Number.isFinite(minutes) || minutes <= 0) return "";

  if (minutes === 60) return "1 hour";

  return `${minutes} minutes`;
}

function getReservedForPeople(item: {
  quantity: number;
  meta?: Record<string, unknown>;
}) {
  const metaShowerQuantity = Number(item.meta?.showerQuantity);

if (Number.isFinite(metaShowerQuantity) && metaShowerQuantity > 0) {
  return metaShowerQuantity;
}

  const breakdown = getBreakdown(item.meta);

  if (breakdown.length > 0) {
    return breakdown.reduce((sum, part) => {
      const label = part.label.toLowerCase();

      if (
        label.includes("shower") ||
        label.includes("duche") ||
        label.includes("ducha")
      ) {
        return sum + Number(part.quantity || 0);
      }

      return sum;
    }, 0);
  }

  return item.quantity;
}

function formatReservedForPeople(quantity: number) {
  if (!Number.isFinite(quantity) || quantity <= 0) return "";

  return quantity === 1 ? "1 person" : `${quantity} people`;
}

function formatShowerTimeRange(meta?: Record<string, unknown>) {
  const showerStart = formatTimeRange(meta?.showerTime);
  const showerEnd = formatTimeRange(meta?.showerEndTime);

  if (showerStart && showerEnd) {
    return `${showerStart} – ${showerEnd}`;
  }

  return showerStart;
}

function getQrCodeUrl(text: string) {
  return `https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=${encodeURIComponent(text)}`;
}

function getLocalizedProductTitle(params: {
  productType?: string;
  fallbackTitle: string;
  language?: string;
}) {
  const t = getMessages(params.language);

  if (params.productType === "booking") return t.bookLuggageProductName;
  if (params.productType === "shower") return t.bookShowerProductName;
  if (params.productType === "combo") return t.bookComboProductName;

  return params.fallbackTitle;
}

type BookingBreakdownItem = {
  label: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
};

function getBreakdown(meta?: Record<string, unknown>): BookingBreakdownItem[] {
  const raw = meta?.breakdown;

  if (!Array.isArray(raw)) return [];

  return raw
    .map((entry) => {
      if (!entry || typeof entry !== "object") return null;

      const item = entry as Record<string, unknown>;

      const label =
        typeof item.label === "string" ? item.label.trim() : "";

      const quantity = Number(item.quantity);
      const unitPrice = Number(item.unitPrice);
      const totalPrice = Number(item.totalPrice);

      if (!label) return null;
      if (!Number.isFinite(quantity)) return null;
      if (!Number.isFinite(unitPrice)) return null;
      if (!Number.isFinite(totalPrice)) return null;

      return {
        label,
        quantity,
        unitPrice,
        totalPrice,
      };
    })
    .filter((value): value is BookingBreakdownItem => value !== null);
}

function buildBookingLines(params: {
  items: Array<{
    title: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    meta?: Record<string, unknown>;
  }>;
}) {
  const lines: string[] = [];

  params.items.forEach((item) => {
    const breakdown = getBreakdown(item.meta);

    if (breakdown.length > 0) {
      breakdown.forEach((part) => {
        lines.push(
          `${part.quantity} × ${part.label} - € ${formatPrice(part.totalPrice)}`
        );
      });
    } else {
      lines.push(
        `${item.quantity} × ${item.title} - € ${formatPrice(item.totalPrice)}`
      );
    }

    const date = formatHumanDate(item.meta?.date);
    const dropOffTime = formatTimeRange(item.meta?.dropOffTime);
    const pickUpTime = formatTimeRange(item.meta?.pickUpTime);
    const showerTime = formatShowerTimeRange(item.meta);
const showerDuration = formatShowerDuration(item.meta?.showerDurationMinutes);
const reservedForPeople = showerTime
  ? formatReservedForPeople(getReservedForPeople(item))
  : "";
const comments = item.meta?.comments;

    if (date) {
      lines.push(`Date: ${date}`);
    }

    if (dropOffTime) {
      lines.push(`Drop-off: ${dropOffTime}`);
    }

    if (pickUpTime) {
      lines.push(`Estimated pick-up: ${pickUpTime}`);
    }

    if (showerTime) {
  lines.push(`Shower time: ${showerTime}`);
}

if (reservedForPeople) {
  lines.push(`Reserved for: ${reservedForPeople}`);
}

if (showerDuration) {
  lines.push(`Total group duration: ${showerDuration}`);
}

    if (typeof comments === "string" && comments.trim()) {
      lines.push(`Comments: ${comments.trim()}`);
    }

    lines.push("");
  });

  while (lines.length && lines[lines.length - 1] === "") {
    lines.pop();
  }

  return lines;
}

function buildConfirmationEmailText(params: {
  customerName: string;
  bookingCode: string;
  bookingUrl: string;
  cancellationUrl?: string | null;
  cancelUntil?: string | null;
  isWalkin?: boolean;
  payOnArrival?: boolean;
  items: Array<{
    title: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    productType?: string;
    meta?: Record<string, unknown>;
  }>;
  totalAmount: number;
  notes?: string | null;
  language?: string;
}) {
  const t = getMessages(params.language);
const isWalkin = params.isWalkin === true;
  const lines: string[] = [];

  lines.push(isWalkin ? "Reservation received" : `${t.bookingConfirmedTitle}`);
lines.push("");
lines.push(
  isWalkin
    ? `Thank you. Your reservation code is ${params.bookingCode}.`
    : `${t.thankYouBookingCodePrefix} ${params.bookingCode}.`
);
  lines.push("");
  lines.push(`${t.bookingSummary}`);
  lines.push("");
  lines.push(`${t.nameLabel} ${params.customerName}`);

  params.items.forEach((item) => {
  const productTitle = getLocalizedProductTitle({
    productType: item.productType,
    fallbackTitle: item.title,
    language: params.language,
  });

  const breakdown = getBreakdown(item.meta);
  const date = formatHumanDate(item.meta?.date);
  const dropOffTime = formatTimeRange(item.meta?.dropOffTime);
  const pickUpTime = formatTimeRange(item.meta?.pickUpTime);
  const showerTime = formatShowerTimeRange(item.meta);
const showerDuration = formatShowerDuration(item.meta?.showerDurationMinutes);
const reservedForPeople = showerTime
  ? formatReservedForPeople(getReservedForPeople(item))
  : "";
const comments = item.meta?.comments;

  if (breakdown.length > 0) {
  breakdown.forEach((part) => {
    lines.push(`${part.label} - € ${formatPrice(part.totalPrice)}`);
    lines.push(`${t.qtyLabel}: ${part.quantity}`);
  });
} else {
    lines.push(`${productTitle} - € ${formatPrice(item.totalPrice)}`);
    lines.push(`${t.qtyLabel}: ${item.quantity}`);
  }

  if (date) lines.push(`${t.dateLabel} ${date}`);
  if (dropOffTime) lines.push(`${t.dropOffLabel} ${dropOffTime}`);
  if (pickUpTime) lines.push(`${t.estimatedPickUpLabel} ${pickUpTime}`);
  if (showerTime) lines.push(`${t.showerTimeLabel} ${showerTime}`);
if (reservedForPeople) lines.push(`Reserved for: ${reservedForPeople}`);
if (showerDuration) lines.push(`Total group duration: ${showerDuration}`);

  if (typeof comments === "string" && comments.trim()) {
    lines.push(`${t.commentsLabel}: ${comments.trim()}`);
  }

  lines.push("");
});

const totalItemsAll = params.items.reduce((sum, item) => {
  const breakdown = getBreakdown(item.meta);

  if (breakdown.length > 0) {
    return (
      sum +
      breakdown.reduce(
        (innerSum, part) => innerSum + Number(part.quantity || 0),
        0
      )
    );
  }

  return sum + Number(item.quantity || 0);
}, 0);

lines.push(`Total items: ${totalItemsAll}`);

  if (promotionEmailSummary(params)) lines.push(promotionEmailSummary(params));
  lines.push(`${t.totalLabel} € ${formatPrice(params.totalAmount)}`);
  lines.push("");
lines.push(
  isWalkin
    ? "Payment pending. Please pay by card or cash with a member of our staff at reception to confirm your reservation."
    : params.payOnArrival
      ? "Your booking is confirmed. Please pay at reception on arrival. Cash is accepted; card payments depend on service availability."
      : "Online payment received successfully."
);
if (params.cancellationUrl) {
  lines.push("");
  lines.push("Free cancellation");
  lines.push(
    params.cancelUntil
      ? `You can cancel this booking for free until ${formatHumanDate(
          params.cancelUntil.split("T")[0]
        )}.`
      : "You can cancel this booking for free up to 24 hours before your booking time."
  );
  lines.push(`Cancel booking: ${params.cancellationUrl}`);
}

  if (params.notes) {
    lines.push("");
    lines.push(`${t.notes}: ${params.notes}`);
  }

  lines.push("");
  lines.push(`${t.checkInQrTitle}`);
  lines.push(t.showQrAtReception);
  lines.push("");
  lines.push("");
  lines.push("Alicantissima | Luggage Storage & Shower Lounge");

  return lines.join("\n");
}

function buildConfirmationEmailHtml(params: {
  customerName: string;
  bookingCode: string;
  bookingUrl: string;
  cancellationUrl?: string | null;
  cancelUntil?: string | null;
  isWalkin?: boolean;
  payOnArrival?: boolean;
  qrCodeUrl: string;
  items: Array<{
    title: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    productType?: string;
    meta?: Record<string, unknown>;
  }>;
  totalAmount: number;
  notes?: string | null;
  language?: string;
}) {
  const t = getMessages(params.language);
const isWalkin = params.isWalkin === true;

  const itemBlocks = params.items
    .map((item) => {
      const productTitle = getLocalizedProductTitle({
        productType: item.productType,
        fallbackTitle: item.title,
        language: params.language,
      });

      const breakdown = getBreakdown(item.meta);
      const date = formatHumanDate(item.meta?.date);
      const dropOffTime = formatTimeRange(item.meta?.dropOffTime);
      const pickUpTime = formatTimeRange(item.meta?.pickUpTime);
      const showerTime = formatShowerTimeRange(item.meta);
const showerDuration = formatShowerDuration(item.meta?.showerDurationMinutes);
const reservedForPeople = showerTime
  ? formatReservedForPeople(getReservedForPeople(item))
  : "";
const comments =
        typeof item.meta?.comments === "string"
          ? item.meta.comments.trim()
          : "";

      const titleBlock =
  breakdown.length > 0
    ? breakdown
        .map(
          (part) => `
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 8px 0;">
              <tr>
                <td style="font-size:16px; line-height:24px; color:#111827; font-weight:700;">
                  ${part.label}
                </td>
                <td align="right" style="font-size:16px; line-height:24px; color:#111827; font-weight:700; white-space:nowrap;">
                  € ${formatPrice(part.totalPrice)}
                </td>
              </tr>
            </table>
            <p style="margin:0 0 6px 0; font-size:14px; line-height:21px; color:#6b7280;">
              ${t.qtyLabel}: ${part.quantity}
            </p>
          `
        )
        .join("")
    : `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td style="font-size:16px; line-height:24px; color:#111827; font-weight:700;">
              ${productTitle}
            </td>
            <td align="right" style="font-size:16px; line-height:24px; color:#111827; font-weight:700; white-space:nowrap;">
              € ${formatPrice(item.totalPrice)}
            </td>
          </tr>
        </table>
        <p style="margin:6px 0 0 0; font-size:14px; line-height:21px; color:#6b7280;">
          ${t.qtyLabel}: ${item.quantity}
        </p>
      `;

      return `
        <div style="padding:0 0 18px 0; margin:0 0 18px 0; border-bottom:1px solid #d1d5db;">
          ${titleBlock}

          ${date ? `<p style="margin:12px 0 0 0; font-size:15px; line-height:22px; color:#111827;"><strong>${t.dateLabel}</strong> ${date}</p>` : ""}
          ${dropOffTime ? `<p style="margin:6px 0 0 0; font-size:15px; line-height:22px; color:#111827;"><strong>${t.dropOffLabel}</strong> ${dropOffTime}</p>` : ""}
          ${pickUpTime ? `<p style="margin:6px 0 0 0; font-size:15px; line-height:22px; color:#111827;"><strong>${t.estimatedPickUpLabel}</strong> ${pickUpTime}</p>` : ""}
          ${showerTime ? `<p style="margin:6px 0 0 0; font-size:15px; line-height:22px; color:#111827;"><strong>${t.showerTimeLabel}</strong> ${showerTime}</p>` : ""}
${reservedForPeople ? `<p style="margin:6px 0 0 0; font-size:15px; line-height:22px; color:#111827;"><strong>Reserved for:</strong> ${reservedForPeople}</p>` : ""}
${showerDuration ? `<p style="margin:6px 0 0 0; font-size:15px; line-height:22px; color:#111827;"><strong>Total group duration:</strong> ${showerDuration}</p>` : ""}
${comments ? `<p style="margin:6px 0 0 0; font-size:15px; line-height:22px; color:#111827;"><strong>${t.commentsLabel}:</strong> ${comments}</p>` : ""}
        </div>
      `;
    })
    .join("");

  const totalItemsAll = params.items.reduce((sum, item) => {
    const breakdown = getBreakdown(item.meta);

    if (breakdown.length > 0) {
      return (
        sum +
        breakdown.reduce(
          (innerSum, part) => innerSum + Number(part.quantity || 0),
          0
        )
      );
    }

    return sum + Number(item.quantity || 0);
  }, 0);

  return `
    <div style="margin:0; padding:0; background:#f3f4f6;">
      <div style="max-width:680px; margin:0 auto; padding:24px 16px; font-family:Arial,Helvetica,sans-serif;">
        <div style="text-align:center; padding:4px 0 0 0;">
          <h1 style="margin:0 0 10px 0; font-size:26px; line-height:32px; color:#111827; font-weight:700;">
            ${isWalkin ? "Reservation received" : t.bookingConfirmedTitle}
          </h1>

          <p style="margin:0 0 24px 0; font-size:16px; line-height:24px; color:#374151;">
            ${
  isWalkin
    ? `Thank you. Your reservation code is <strong>${params.bookingCode}</strong>.`
    : `${t.thankYouBookingCodePrefix} <strong>${params.bookingCode}</strong>.`
}
          </p>
        </div>

        <div style="background:#ffffff; border:1.5px solid #111827; border-radius:22px; padding:24px 22px; margin:0 0 22px 0;">
          <h2 style="margin:0 0 20px 0; text-align:center; font-size:20px; line-height:26px; color:#111827; font-weight:700;">
            ${t.bookingSummary}
          </h2>

          <p style="margin:0 0 14px 0; font-size:15px; line-height:23px; color:#111827;">
            <strong>${t.nameLabel}</strong> ${params.customerName}
          </p>

          ${itemBlocks}
          ${promotionEmailSummary(params) ? `<p style="font-size:14px;color:#166534;">${promotionEmailSummary(params)}</p>` : ""}

          <p style="margin:0 0 10px 0; font-size:14px; line-height:21px; color:#6b7280;">
  Total items: ${totalItemsAll}
</p>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px 0;">
  <tr>
    <td style="font-size:17px; line-height:25px; color:#111827; font-weight:700;">
      ${t.totalLabel}
    </td>
    <td align="right" style="font-size:17px; line-height:25px; color:#111827; font-weight:700; white-space:nowrap;">
      € ${formatPrice(params.totalAmount)}
    </td>
  </tr>
</table>

          ${
  (isWalkin || params.payOnArrival)
    ? `
      <div style="margin:0; padding:14px 16px; background:#fff7ed; border:1px solid #fed7aa; border-radius:14px;">
        <p style="margin:0 0 5px 0; font-size:15px; line-height:23px; color:#9a3412; font-weight:700;">
          ${params.payOnArrival ? "Payment due on arrival" : "Payment pending"}
        </p>
        <p style="margin:0; font-size:14px; line-height:21px; color:#9a3412;">
          ${params.payOnArrival ? "Your booking is confirmed. Please pay at reception on arrival. Cash is accepted; card payments depend on service availability." : "Please pay by card or cash with a member of our staff at reception to confirm your reservation."}
        </p>
      </div>
    `
    : `
      <p style="margin:0; font-size:15px; line-height:23px; color:#047857; font-weight:700;">
        Online payment received successfully.
      </p>
    `
}

${
  params.cancellationUrl
    ? `
      <div style="margin:18px 0 0 0; padding:16px 18px; background:#f0fdf4; border:1px solid #bbf7d0; border-radius:16px;">
        <p style="margin:0 0 8px 0; font-size:15px; line-height:23px; color:#14532d; font-weight:700;">
          Free cancellation
        </p>
        <p style="margin:0 0 12px 0; font-size:14px; line-height:21px; color:#166534;">
          You can cancel this booking for free up to 24 hours before your booking time.
        </p>
        <a
          href="${params.cancellationUrl}"
          style="display:inline-block; padding:12px 18px; border-radius:999px; background:#14532d; color:#ffffff; text-decoration:none; font-size:14px; line-height:20px; font-weight:700;"
        >
          Cancel booking and refund payment
        </a>
      </div>
    `
    : ""
}

          ${
            params.notes
              ? `
            <p style="margin:16px 0 0 0; font-size:15px; line-height:23px; color:#374151;">
              <strong>${t.notes}:</strong> ${params.notes}
            </p>
          `
              : ""
          }
        </div>

        <div style="text-align:center; padding:0 0 8px 0; margin:0 0 22px 0;">
          <h2 style="margin:0 0 10px 0; font-size:18px; line-height:24px; color:#111827; font-weight:700;">
            ${t.checkInQrTitle}
          </h2>

          <p style="margin:0 0 16px 0; font-size:14px; line-height:21px; color:#6b7280;">
            ${t.showQrAtReception}
          </p>

          <div style="display:inline-block; background:#ffffff; border:1px solid #111827; border-radius:18px; padding:12px;">
            <img
              src="${params.qrCodeUrl}"
              alt="${t.qrAltPrefix} ${params.bookingCode}"
              width="220"
              height="220"
              style="display:block; margin:0 auto; border-radius:10px;"
            />
          </div>
        </div>

        <p style="margin:24px 0 0 0; text-align:center; font-size:14px; line-height:21px; color:#374151;">
          Alicantissima | Luggage Storage & Shower Lounge
        </p>
      </div>
    </div>
  `;
}

function buildInternalEmailText(params: {
  customerName: string;
  customerCity?: string | null;
  customerEmail: string;
  customerPhone?: string | null;
  bookingCode: string;
  bookingUrl: string;
  items: Array<{
    title: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    meta?: Record<string, unknown>;
  }>;
  totalAmount: number;
  notes?: string | null;
}) {
  const lines: string[] = [];

  lines.push("New booking received.");
  lines.push("");
  lines.push(`Booking code: ${params.bookingCode}`);
  lines.push(`Customer: ${params.customerName}`);
if (params.customerCity) {
  lines.push(`City: ${params.customerCity}`);
}
  lines.push(`Email: ${params.customerEmail}`);

  if (params.customerPhone) {
    lines.push(`Phone: ${params.customerPhone}`);
  }

  lines.push(`View booking: ${params.bookingUrl}`);
  lines.push("");
  lines.push("Booking details:");
  lines.push(...buildBookingLines({ items: params.items }));
  lines.push("");
  if (promotionEmailSummary(params)) lines.push(promotionEmailSummary(params));
  lines.push(`Total: € ${formatPrice(params.totalAmount)}`);

  if (params.notes) {
    lines.push("");
    lines.push(`Notes: ${params.notes}`);
  }

  return lines.join("\n");
}

function buildInternalEmailHtml(params: {
  customerName: string;
  customerCity?: string | null;
  customerEmail: string;
  customerPhone?: string | null;
  bookingCode: string;
  bookingUrl: string;
  qrCodeUrl: string;
  items: Array<{
    title: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    meta?: Record<string, unknown>;
  }>;
  totalAmount: number;
  notes?: string | null;
}) {
  const itemBlocks = params.items
    .map((item) => {
      const date = formatHumanDate(item.meta?.date);
      const dropOffTime = formatTimeRange(item.meta?.dropOffTime);
      const pickUpTime = formatTimeRange(item.meta?.pickUpTime);
      const showerTime = formatShowerTimeRange(item.meta);
      const showerDuration = formatShowerDuration(
        item.meta?.showerDurationMinutes
      );
      const reservedForPeople = showerTime
        ? formatReservedForPeople(getReservedForPeople(item))
        : "";
      const comments =
        typeof item.meta?.comments === "string"
          ? item.meta.comments.trim()
          : "";
      const breakdown = getBreakdown(item.meta);

      const titleLines =
        breakdown.length > 0
          ? breakdown
              .map(
                (part) => `
                  <p style="margin:0 0 8px 0; font-size:16px; line-height:24px; color:#111827; font-weight:700;">
                    ${part.quantity} × ${part.label} - € ${formatPrice(part.totalPrice)}
                  </p>
                `
              )
              .join("")
          : `
              <p style="margin:0 0 8px 0; font-size:16px; line-height:24px; color:#111827; font-weight:700;">
                ${item.quantity} × ${item.title} - € ${formatPrice(item.totalPrice)}
              </p>
            `;

      return `
        <div style="margin:0 0 18px 0; padding:0 0 18px 0; border-bottom:1px solid #e5e7eb;">
          ${titleLines}
          ${
            date
              ? `<p style="margin:4px 0; font-size:15px; line-height:22px; color:#374151;">Date: ${date}</p>`
              : ""
          }
          ${
            dropOffTime
              ? `<p style="margin:4px 0; font-size:15px; line-height:22px; color:#374151;">Drop-off: ${dropOffTime}</p>`
              : ""
          }
          ${
            pickUpTime
              ? `<p style="margin:4px 0; font-size:15px; line-height:22px; color:#374151;">Estimated pick-up: ${pickUpTime}</p>`
              : ""
          }
          ${
            showerTime
              ? `<p style="margin:4px 0; font-size:15px; line-height:22px; color:#374151;">Shower time: ${showerTime}</p>`
              : ""
          }
          ${
            reservedForPeople
              ? `<p style="margin:4px 0; font-size:15px; line-height:22px; color:#374151;">Reserved for: ${reservedForPeople}</p>`
              : ""
          }
          ${
            showerDuration
              ? `<p style="margin:4px 0; font-size:15px; line-height:22px; color:#374151;">Total group duration: ${showerDuration}</p>`
              : ""
          }
          ${
            comments
              ? `<p style="margin:4px 0; font-size:15px; line-height:22px; color:#374151;">Comments: ${comments}</p>`
              : ""
          }
        </div>
      `;
    })
    .join("");

  return `
    <div style="margin:0; padding:0; background:#f7f7f2;">
      <div style="max-width:640px; margin:0 auto; padding:32px 20px;">
        <div style="background:#ffffff; border-radius:20px; padding:32px; border:1px solid #e5e7eb; font-family:Arial,Helvetica,sans-serif;">
          <h1 style="margin:0 0 18px 0; font-size:30px; line-height:36px; color:#111827;">
            New booking received
          </h1>

          <h2 style="margin:0 0 16px 0; font-size:22px; line-height:28px; color:#111827;">
            Booking details
          </h2>

          ${itemBlocks}
          ${promotionEmailSummary(params) ? `<p style="font-size:14px;color:#166534;">${promotionEmailSummary(params)}</p>` : ""}

          <div style="margin:24px 0 24px 0; padding:18px 20px; background:#f9fafb; border:1px solid #e5e7eb; border-radius:16px;">
            <p style="margin:0; font-size:18px; line-height:28px; color:#111827; font-weight:700;">
              Total: € ${formatPrice(params.totalAmount)}
            </p>
          </div>

          ${
            params.notes
              ? `
                <p style="margin:0 0 24px 0; font-size:15px; line-height:24px; color:#374151;">
                  <strong>Notes:</strong> ${params.notes}
                </p>
              `
              : ""
          }

          <div style="margin:0 0 28px 0; padding:18px 20px; background:#f9fafb; border:1px solid #e5e7eb; border-radius:16px;">
            <p style="margin:0 0 8px 0; font-size:16px; line-height:24px; color:#111827;">
              <strong>Booking code:</strong> ${params.bookingCode}
            </p>

            <p style="margin:0 0 8px 0; font-size:16px; line-height:24px; color:#111827;">
              <strong>Customer:</strong> ${params.customerName}
            </p>

            ${
              params.customerCity
                ? `<p style="margin:0 0 8px 0; font-size:16px; line-height:24px; color:#111827;"><strong>City:</strong> ${params.customerCity}</p>`
                : ""
            }

            <p style="margin:0 0 8px 0; font-size:16px; line-height:24px; color:#111827;">
              <strong>Email:</strong> ${params.customerEmail}
            </p>

            ${
              params.customerPhone
                ? `<p style="margin:0; font-size:16px; line-height:24px; color:#111827;"><strong>Phone:</strong> ${params.customerPhone}</p>`
                : ""
            }
          </div>

          <div style="text-align:center; margin:0;">
            <img
              src="${params.qrCodeUrl}"
              alt="Booking QR Code"
              width="220"
              height="220"
              style="display:block; margin:0 auto; border-radius:12px;"
            />
          </div>
        </div>
      </div>
    </div>
  `;
}

async function sendEmail(params: {
  to: string | string[];
  subject: string;
  text: string;
  html: string;
}) {
  const resendApiKey = process.env.RESEND_API_KEY;
  const fromEmail =
    process.env.BOOKING_FROM_EMAIL || "Alicantissima <bookings@alicantissima.es>";

  if (!resendApiKey) {
    throw new Error("RESEND_API_KEY is missing.");
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromEmail,
      to: Array.isArray(params.to) ? params.to : [params.to],
      subject: params.subject,
      text: params.text,
      html: params.html,
    }),
    cache: "no-store",
  });

  const responseText = await response.text();

  if (!response.ok) {
    throw new Error(`Resend error: ${response.status} ${responseText}`);
  }
}

async function sendBookingConfirmationEmail(params: {
  customerName: string;
  customerEmail: string;
  bookingCode: string;
  bookingUrl: string;
  qrCodeUrl: string;
  cancellationUrl?: string | null;
  cancelUntil?: string | null;
isWalkin?: boolean;
  payOnArrival?: boolean;
  items: Array<{
    title: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    productType?: string;
    meta?: Record<string, unknown>;
  }>;
  totalAmount: number;
  notes?: string | null;
  language?: string;
}) {
  const subject = params.isWalkin
  ? `Alicantissima reservation received – ${params.bookingCode}`
  : `Alicantissima booking confirmation – ${params.bookingCode}`;

  await sendEmail({
    to: params.customerEmail,
    subject,
    text: buildConfirmationEmailText(params),
    html: buildConfirmationEmailHtml(params),
  });
}

async function sendInternalBookingNotification(params: {
  customerName: string;
  customerCity?: string | null;
  customerEmail: string;
  customerPhone?: string | null;
  bookingCode: string;
  bookingUrl: string;
  qrCodeUrl: string;
  items: Array<{
    title: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    meta?: Record<string, unknown>;
  }>;
  totalAmount: number;
  notes?: string | null;
}) {
  const notificationEmail =
  process.env.BOOKING_NOTIFICATION_EMAIL || "desk@alicantissima.es";

  const subject = `New booking received – ${params.bookingCode}`;

  await sendEmail({
    to: notificationEmail,
    subject,
    text: buildInternalEmailText(params),
    html: buildInternalEmailHtml(params),
  });
}

function getAppBaseUrl() {
  return (
    process.env.APP_BASE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://app.alicantissima.es"
  ).replace(/\/$/, "");
}

function madridLocalDateTimeToUtc(date: string, time: string) {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);

  if (
    !year ||
    !month ||
    !day ||
    !Number.isFinite(hour) ||
    !Number.isFinite(minute)
  ) {
    return null;
  }

  // Primeiro tratamos os valores como UTC apenas para obter
  // o offset correto de Europe/Madrid nessa data.
  const provisionalUtc = new Date(
    Date.UTC(year, month - 1, day, hour, minute, 0)
  );

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(provisionalUtc);

  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value])
  );

  const madridAsUtc = Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    Number(values.hour),
    Number(values.minute),
    0
  );

  const offsetMs = madridAsUtc - provisionalUtc.getTime();

  return new Date(provisionalUtc.getTime() - offsetMs);
}

function getCancelUntil(
  items: Array<{
    productType?: string;
    meta?: Record<string, unknown>;
  }>
) {
  const first = items[0];

  if (!first) return null;

  const date =
    typeof first.meta?.date === "string"
      ? first.meta.date.trim()
      : "";

  if (!date) return null;

  const dropOffTime =
    typeof first.meta?.dropOffTime === "string"
      ? first.meta.dropOffTime.trim()
      : "";

  const showerTime =
    typeof first.meta?.showerTime === "string"
      ? first.meta.showerTime.trim()
      : "";

  /*
   * Regra de cancelamento:
   *
   * luggage / booking → início do drop-off
   * combo             → início do drop-off
   * shower            → início do duche
   */
  let bookingStartTime = "";

  if (first.productType === "shower") {
    bookingStartTime = showerTime;
  } else if (
    first.productType === "combo" ||
    first.productType === "booking"
  ) {
    bookingStartTime = dropOffTime;
  }

  // Fallback para reservas antigas/formato inesperado.
  if (!bookingStartTime) {
    bookingStartTime = dropOffTime || showerTime;
  }

  if (!bookingStartTime) return null;

  const normalizedTime = bookingStartTime
    .replace(/h/g, ":")
    .split("-")[0]
    .trim();

  const bookingStart = madridLocalDateTimeToUtc(
    date,
    normalizedTime
  );

  if (!bookingStart) return null;

  return new Date(
    bookingStart.getTime() - 24 * 60 * 60 * 1000
  ).toISOString();
}

async function createRevolutOrder(params: {
  bookingCode: string;
  language: string;
}) {
  const secretKey = process.env.REVOLUT_SECRET_KEY;

  if (!secretKey) {
    throw new Error("REVOLUT_SECRET_KEY is missing.");
  }

  const supabase = createAdminClient();

  /*
   * A reserva guardada na base de dados é a única fonte de verdade.
   * Não aceitamos o montante, nome ou email calculados fora da booking.
   */
  const { data: booking, error: bookingError } = await supabase
    .from("bookings")
    .select(`
      id,
      booking_code,
      customer_email,
      customer_name,
      total_amount,
      currency,
      payment_status,
      revolut_order_id,
      revolut_checkout_url
    `)
    .eq("booking_code", params.bookingCode)
    .maybeSingle();

  if (bookingError) {
    throw new Error(
      `Could not load booking before Revolut order: ${bookingError.message}`
    );
  }

  if (!booking) {
    throw new Error(
      `Booking ${params.bookingCode} was not found before Revolut order creation.`
    );
  }

  if (booking.payment_status === "paid") {
    throw new Error(
      `Booking ${params.bookingCode} is already paid.`
    );
  }

  /*
   * Não criamos uma segunda ordem para a mesma reserva.
   */
  if (booking.revolut_order_id) {
    if (!booking.revolut_checkout_url) {
      throw new Error(
        `Booking ${params.bookingCode} already has a Revolut order but no checkout URL.`
      );
    }

    return {
      orderId: String(booking.revolut_order_id),
      checkoutUrl: String(booking.revolut_checkout_url),
      reused: true,
    };
  }

  const amount = Number(booking.total_amount);

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error(
      `Booking ${params.bookingCode} has an invalid total amount.`
    );
  }

  const amountInCents = Math.round(amount * 100);
  const currency = String(booking.currency || "EUR").toUpperCase();

  const customerEmail = String(
    booking.customer_email || ""
  ).trim();

  const customerName = String(
    booking.customer_name || ""
  ).trim();

  const appBaseUrl = getAppBaseUrl();

  const response = await fetch(
    "https://merchant.revolut.com/api/orders",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
        "Revolut-Api-Version": "2024-09-01",
      },
      body: JSON.stringify({
        amount: amountInCents,
        currency,

        description: `Alicantissima booking ${booking.booking_code}`,

        redirect_url: `${appBaseUrl}/checkout/success?code=${encodeURIComponent(
          booking.booking_code
        )}&lang=${encodeURIComponent(params.language)}`,

        merchant_order_data: {
          reference: booking.booking_code,
        },

        metadata: {
          bookingCode: booking.booking_code,
          bookingId: booking.id,
          expectedAmount: amountInCents,
          currency,
          customerEmail,
          customerName,
        },
      }),
      cache: "no-store",
    }
  );

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(
      `Revolut order error: ${response.status} ${JSON.stringify(data)}`
    );
  }

  const orderId = data?.id ? String(data.id) : "";
  const checkoutUrl = data?.checkout_url
    ? String(data.checkout_url)
    : "";

  if (!orderId || !checkoutUrl) {
    throw new Error(
      `Revolut returned an incomplete order for booking ${booking.booking_code}.`
    );
  }

  return {
    orderId,
    checkoutUrl,
    reused: false,
  };
}

function normalizeSource(value?: string) {
  const source = (value || "").trim().toLowerCase();

  if (source === "walkin") return "walkin";
  if (source === "viator") return "viator";
  if (source === "booking") return "booking";
  if (source === "site") return "site";

  return "site";
}

export async function finalizePaidBookingByPaymentReference(paymentReference: string) {
  const supabase = createAdminClient();

  const { data: booking, error: bookingError } = await supabase
    .from("bookings")
    .select("*")
    .eq("payment_reference", paymentReference)
    .maybeSingle();

  if (bookingError) throw bookingError;
  if (!booking) return { ok: false, error: "Booking not found." };

  if (booking.payment_status !== "paid") {
    const { error: updateError } = await supabase
      .from("bookings")
      .update({
        status: "booked",
        payment_status: "paid",
        paid_at: new Date().toISOString(),
      })
      .eq("id", booking.id);

    if (updateError) throw updateError;
  }

  const { data: bookingItems, error: itemsError } = await supabase
    .from("booking_items")
    .select("*")
    .eq("booking_id", booking.id);

  if (itemsError) throw itemsError;

  const appBaseUrl = (
    process.env.APP_BASE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://app.alicantissima.es"
  ).replace(/\/$/, "");

  const customerBookingUrl = `${appBaseUrl}/b/${booking.booking_code}`;
  const adminBookingUrl = `${appBaseUrl}/admin/booking/${booking.id}`;
  const qrCodeUrl = getQrCodeUrl(customerBookingUrl);
const cancellationUrl =
  booking.cancellation_token && isFutureDate(booking.cancel_until)
    ? `${appBaseUrl}/cancel-booking?code=${encodeURIComponent(
        booking.booking_code
      )}&token=${encodeURIComponent(booking.cancellation_token)}`
    : null;

  const items = (bookingItems ?? []).map((item) => ({
    title: item.title,
    quantity: Number(item.quantity || 1),
    unitPrice: Number(item.unit_price || 0),
    totalPrice: Number(item.line_total || 0),
    productType: item.product_type,
    meta: (item.meta as Record<string, unknown>) ?? {},
  }));

  await sendBookingConfirmationEmail({
  customerName: booking.customer_name,
  customerEmail: booking.customer_email,
  bookingCode: booking.booking_code,
  bookingUrl: customerBookingUrl,
  qrCodeUrl,
  cancellationUrl,
  cancelUntil: booking.cancel_until,
  items,
  totalAmount: Number(booking.total_amount || 0),
  notes: booking.notes,
  language: booking.language,
});

  await sendInternalBookingNotification({
    customerName: booking.customer_name,
    customerCity: booking.city,
    customerEmail: booking.customer_email,
    customerPhone: booking.customer_phone,
    bookingCode: booking.booking_code,
    bookingUrl: adminBookingUrl,
    qrCodeUrl,
    items,
    totalAmount: Number(booking.total_amount || 0),
    notes: booking.notes,
  });

  const firstItem = items[0];

  const time =
    typeof firstItem?.meta?.dropOffTime === "string"
      ? firstItem.meta.dropOffTime
      : typeof firstItem?.meta?.showerTime === "string"
        ? firstItem.meta.showerTime
        : "";

  await sendPushToAll({
    title: "Nova reserva paga Alicantíssima 💳",
    body: `${booking.booking_code} · ${firstItem?.title || "Booking"}${
      time ? ` · ${time}` : ""
    } · €${Number(booking.total_amount || 0).toFixed(2)}`,
    url: `/desk/booking/${booking.id}`,
  });

  return { ok: true, bookingCode: booking.booking_code };
}

export async function submitCheckout(payload: CheckoutPayload) {
  try {
    const customerName = payload.customerName?.trim();
    const customerCity = payload.customerCity?.trim();
    const customerEmail = payload.customerEmail?.trim();
    const customerPhone = payload.customerPhone?.trim();
    const notes = payload.notes?.trim() || null;
    const language = normalizeLanguage(payload.language);
    const source = normalizeSource(payload.source);
    const isWalkin = source === "walkin";
    const activeMode = await getBookingPaymentMode();
    if (source === "site" && payload.expectedPaymentMode && payload.expectedPaymentMode !== activeMode) {
      return { ok: false, error: "Payment options have changed. Please reload checkout before booking." };
    }
    const payOnArrival = source === "site" && activeMode === "on_arrival";
    const usesArrivalPayment = isWalkin || payOnArrival;

    if (!customerName) {
      return { ok: false, error: "Missing name." };
    }

    if (!customerEmail) {
      return { ok: false, error: "Missing email." };
    }

    const rawItems = payload.items ?? [];

    if (!rawItems.length) {
      return { ok: false, error: "Your booking is empty." };
    }

    const items = rawItems.map((item, index) => {
      const quantity = Number(item.quantity);
      const unitPrice = Number(item.unitPrice);
      const totalPrice = Number(item.totalPrice);

// const todayMadrid = getTodayMadridDate();

// const hasLuggageForToday = rawItems.some((item) => {
//   const serviceDate = getItemServiceDate(item);

//   return serviceDate === todayMadrid && itemHasLuggage(item);
// });

// if (hasLuggageForToday) {
//   throw new Error(
//     "Luggage storage is fully booked for today. Shower bookings are still available. Please choose another date for luggage storage."
//   );
// }

      if (!item.id) {
        throw new Error(`Item ${index + 1} is missing product id.`);
      }

      if (!item.title?.trim()) {
        throw new Error(`Item ${index + 1} is missing title.`);
      }

      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw new Error(`Item ${index + 1} has invalid quantity.`);
      }

      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new Error(`Item ${index + 1} has invalid unit price.`);
      }

      if (!Number.isFinite(totalPrice) || totalPrice < 0) {
        throw new Error(`Item ${index + 1} has invalid total price.`);
      }

      const productType = item.productType ?? "booking";
const currentMeta = item.meta ?? {};

const showerTime =
  typeof currentMeta.showerTime === "string"
    ? currentMeta.showerTime
    : "";

const shouldApplyShowerDuration =
  (productType === "shower" || productType === "combo") && showerTime;

const breakdown = Array.isArray(currentMeta.breakdown)
  ? currentMeta.breakdown
  : [];

const showerQuantityFromBreakdown = breakdown.reduce((sum, part) => {
  if (!part || typeof part !== "object") return sum;

  const entry = part as { label?: unknown; quantity?: unknown };
  const label = String(entry.label || "").toLowerCase();
  const qty = Number(entry.quantity || 0);

  const isShower =
    label.includes("shower") ||
    label.includes("duche") ||
    label.includes("ducha") ||
    label.includes("doccia") ||
    label.includes("douche") ||
    label.includes("dusche") ||
    label.includes("prysznic") ||
    label.includes("suihku");

  return isShower ? sum + qty : sum;
}, 0);

const showerQuantity =
  showerQuantityFromBreakdown > 0
    ? showerQuantityFromBreakdown
    : Number(currentMeta.showerQuantity || quantity || 1);;

const meta: Record<string, unknown> = shouldApplyShowerDuration
  ? {
      ...currentMeta,
      showerQuantity,
      showerDurationMinutes: getShowerDurationMinutes(showerQuantity),
      showerEndTime: getShowerEndTime(showerTime, showerQuantity),
    }
  : currentMeta;

return {
  checkoutIndex: index,
  id: item.id,
  title: item.title.trim(),
  quantity,
  unitPrice,
  totalPrice,
  productType,
  meta,
};
    });

    const subtotalAmount = items.reduce((sum, item) => sum + item.totalPrice, 0);
    const promo = payload.promoCode?.trim() ? await resolvePartnerPromo(payload.promoCode) : null;
    if (promo && source !== "site") throw new Error("Promo codes are available for online bookings only.");
    const discount = calculateDiscount(subtotalAmount, promo?.percent ?? 0);
    const totalAmount = discount.total;
    if (promo) {
      // Revalidate tariff prices before accepting a discount. Never trust browser amounts.
      for (const item of items) {
        const price = item.productType === "luggage" ? 8 : item.productType === "shower" ? 12 : item.productType === "combo" ? 18 : 0;
        if (!price || !Number.isSafeInteger(item.quantity)) throw new Error("Invalid promotion item.");
        const parts = getBreakdown(item.meta);
        let expected = item.quantity * price;
        if (item.productType === "combo" && parts.length) {
          // The existing combo form sends main combo first, followed by optional extras.
          const main = parts[0];
          if (main.quantity !== item.quantity || main.unitPrice !== 18) throw new Error("Invalid combo price.");
          expected = 0;
          for (const [index, part] of parts.entries()) {
            if (!Number.isSafeInteger(part.quantity) || part.quantity <= 0 ||
                (index > 0 && ![8, 12].includes(part.unitPrice)) ||
                Math.round(part.totalPrice * 100) !== Math.round(part.quantity * part.unitPrice * 100)) throw new Error("Invalid combo extras.");
            expected += part.quantity * part.unitPrice;
          }
        }
        if (Math.round(item.totalPrice * 100) !== Math.round(expected * 100) || Math.abs(item.unitPrice * item.quantity - expected) > 0.001) throw new Error("Booking price has changed. Please select your services again.");
        item.meta = { ...item.meta, partnerPromoCode: promo.code, partnerDiscountPercent: promo.percent };
      }
    }
    else {
      // Discard promotion metadata supplied by a browser without a valid code.
      for (const item of items) {
        const { partnerPromoCode, partnerDiscountPercent, ...cleanMeta } = item.meta;
        void partnerPromoCode; void partnerDiscountPercent;
        item.meta = cleanMeta;
      }
    }

    const supabase = createAdminClient();
const bookingCode = generateBookingCode();
const serviceDate = getServiceDateFromItems(items);
const cancelUntil = getCancelUntil(items);
const cancellationToken = isWalkin ? null : generateCancellationToken();

const todayMadrid = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());

if (!serviceDate) {
  return {
    ok: false,
    error: "Missing service date.",
  };
}

if (serviceDate < todayMadrid) {
  console.error("PAST SERVICE DATE BLOCKED:", {
    serviceDate,
    todayMadrid,
    source,
    customerEmail,
  });

  return {
    ok: false,
    error: "The selected service date is no longer available. Please choose today or a future date.",
  };
}

// Friday 13 November 2026: do not let cached or manually crafted checkout
// requests bypass the exceptional 18:00 closing time.
for (const item of items) {
  const itemDate =
    typeof item.meta?.date === "string" ? item.meta.date : serviceDate;

  // New Year's Day: also enforce the late opening on the server,
  // including stale carts created before the availability update.
  if (itemDate === LATE_OPENING_DATE) {
    const dropOff = typeof item.meta?.dropOffTime === "string" ? item.meta.dropOffTime : "";
    const pickUp = typeof item.meta?.pickUpTime === "string" ? item.meta.pickUpTime : "";
    const showerStart = typeof item.meta?.showerTime === "string" ? item.meta.showerTime : "";
    const hasLuggage = item.productType === "luggage" || item.productType === "combo";
    const hasShower = item.productType === "shower" || item.productType === "combo";

    if (
      (hasLuggage && ((source === "site" && !dropOff) ||
        (dropOff && !isTimeSlotSelectable(dropOff, itemDate)) ||
        (pickUp && !isTimeSlotSelectable(pickUp, itemDate)))) ||
      (hasShower && ((source === "site" && !showerStart) ||
        (showerStart && (!Number.isFinite(timeToMinutes(showerStart)) ||
          timeToMinutes(showerStart) < timeToMinutes(LATE_OPENING_TIME)))))
    ) {
      return {
        ok: false,
        error: "On 1 January 2027, we open at 11:00. Please select a time from 11:00 onwards.",
      };
    }
  }

  if (itemDate !== EARLY_CLOSING_DATE) continue;

  const dropOff = typeof item.meta?.dropOffTime === "string" ? item.meta.dropOffTime : "";
  const pickUp = typeof item.meta?.pickUpTime === "string" ? item.meta.pickUpTime : "";

  if (
    (item.productType === "luggage" || item.productType === "combo") &&
    ((dropOff && !isTimeSlotSelectable(dropOff, itemDate)) ||
      (pickUp && !isTimeSlotSelectable(pickUp, itemDate)))
  ) {
    return {
      ok: false,
      error: "On Friday 13 November, luggage drop-off and collection must finish by 18:00. Please select an earlier slot.",
    };
  }

  if (item.productType === "luggage" && source === "site" && !pickUp) {
    return {
      ok: false,
      error: "Please choose a luggage collection time no later than 18:00 on Friday 13 November.",
    };
  }

  if (item.productType === "shower" || item.productType === "combo") {
    const start = typeof item.meta?.showerTime === "string" ? item.meta.showerTime : "";
    if (!start && source === "site") {
      return { ok: false, error: "Please select a shower time for Friday 13 November." };
    }
    if (start) {
      const showerQuantity = Number(item.meta?.showerQuantity || item.quantity || 1);
      const end = getShowerEndTime(start, showerQuantity);
      if (
        !Number.isFinite(timeToMinutes(end)) ||
        timeToMinutes(end) > timeToMinutes(EARLY_CLOSING_TIME)
      ) {
        return {
          ok: false,
          error: "On Friday 13 November, all showers must finish by 18:00. Please select an earlier slot.",
        };
      }
    }
  }
}

const showerItems = items.filter(
  (item) =>
    (item.productType === "shower" || item.productType === "combo") &&
    typeof item.meta?.showerTime === "string" &&
    item.meta.showerTime.trim()
);

const showerRoomByCheckoutIndex = new Map<number, 1 | 2>();

if (showerItems.length > 0) {
  const { data: existingItems, error: existingItemsError } = await supabase
    .from("booking_items")
    .select(`
      id,
      quantity,
      product_type,
      meta,
      shower_room,
      booking:bookings!inner (
        status,
        service_date,
        payment_status,
        payment_expires_at
      )
    `)
    .eq("booking.service_date", serviceDate)
    .not(
      "booking.status",
      "in",
      '("cancelled","no_show","completed")'
    );

  if (existingItemsError) {
    console.error("existing shower items error:", existingItemsError);

    return {
      ok: false,
      error: existingItemsError.message || "Could not check shower availability.",
    };
  }

  const { data: showerBlocks, error: showerBlocksError } = await supabase
    .from("shower_blocks")
    .select("shower_room, start_time, end_time")
    .eq("service_date", serviceDate);

  if (showerBlocksError) {
    console.error("shower blocks error:", showerBlocksError);

    return {
      ok: false,
      error: showerBlocksError.message || "Could not check shower blocks.",
    };
  }

  const nowIso = new Date().toISOString();

  const activeExistingItems = (existingItems ?? []).filter((existing: any) => {
    const booking = existing.booking;

    if (!booking) return false;

    const status = booking.status;
    const paymentStatus = booking.payment_status;
    const paymentExpiresAt = booking.payment_expires_at;

    if (
      status === "cancelled" ||
      status === "no_show" ||
      status === "completed"
    ) {
      return false;
    }

    if (status === "pending_payment" || paymentStatus === "pending_payment") {
      return Boolean(paymentExpiresAt && paymentExpiresAt > nowIso);
    }

    return status === "booked" || status === "inside";
  });

  const simulatedExistingShowerItems = activeExistingItems
    .filter((existing: any) => {
      const existingMeta =
        (existing.meta as Record<string, unknown>) ?? {};

      const existingTime =
        typeof existingMeta.showerTime === "string"
          ? existingMeta.showerTime
          : "";

      return (
        (existing.product_type === "shower" ||
          existing.product_type === "combo") &&
        Boolean(existingTime)
      );
    })
    .map((existing: any) => ({
      id: existing.id,
      quantity: existing.quantity,
      product_type: existing.product_type,
      meta: existing.meta,
      // Reservas antigas sem sala ficam virtualmente na S1.
      // Assim não deixamos o sistema esquecer reservas já existentes.
      shower_room: existing.shower_room ?? 1,
    }));

  for (const item of showerItems) {
    const meta = item.meta ?? {};

    const showerTime =
      typeof meta.showerTime === "string" ? meta.showerTime : "";

    if (!showerTime) continue;

    const showerQuantity = Number(meta.showerQuantity || item.quantity || 1);
    const showerEndTime = getShowerEndTime(showerTime, showerQuantity);

    const freeRoom = getFreeShowerRoom({
      startTime: showerTime,
      endTime: showerEndTime,
      existingBookings: simulatedExistingShowerItems,
      showerBlocks: showerBlocks ?? [],
    });

    if (!freeRoom) {
      return {
        ok: false,
        error: "This shower slot was just booked by another customer.",
      };
    }

    showerRoomByCheckoutIndex.set(item.checkoutIndex, freeRoom);

    simulatedExistingShowerItems.push({
      id: `new-${item.checkoutIndex}`,
      quantity: item.quantity,
      product_type: item.productType,
      meta: item.meta,
      shower_room: freeRoom,
    });
  }
}

    const { data: booking, error: bookingError } = await supabase
  .from("bookings")
  .insert({
    booking_code: bookingCode,
    customer_name: customerName,
    city: customerCity,
    customer_email: customerEmail,
    customer_phone: customerPhone,
    notes,
    total_amount: totalAmount,
    ...(promo ? { referral_partner_id: promo.id, promo_code: promo.code, subtotal_amount: discount.subtotal, discount_percent: promo.percent, discount_amount: discount.discountAmount } : {}),
    currency: "EUR",
    source,
    payment_method: usesArrivalPayment ? "unpaid" : "revolut",
status: usesArrivalPayment ? "booked" : "pending_payment",
payment_status: usesArrivalPayment ? "unpaid" : "pending_payment",
payment_provider: usesArrivalPayment ? "walkin" : "revolut",
cancel_until: isWalkin ? null : cancelUntil,
cancellation_token: isWalkin ? null : cancellationToken,
cancellation_token_expires_at: isWalkin ? null : cancelUntil,
payment_expires_at: usesArrivalPayment
  ? null
  : new Date(Date.now() + 5 * 60 * 1000).toISOString(),
service_date: serviceDate,
language,
  })
  .select("id, booking_code")
  .single();

    if (bookingError || !booking) {
      console.error("bookingError:", bookingError);
      return {
        ok: false,
        error: bookingError?.message || "Could not create booking.",
      };
    }

    const bookingItems = items.map((item) => {
  const isShowerItem =
    item.productType === "shower" || item.productType === "combo";

  return {
    booking_id: booking.id,
    product_id: item.id,
    product_type: item.productType,
    title: item.title,
    quantity: item.quantity,
    unit_price: item.unitPrice,
    line_total: item.totalPrice,
    shower_room: isShowerItem
      ? showerRoomByCheckoutIndex.get(item.checkoutIndex) ?? null
      : null,
    meta: item.meta,
  };
});

    const { error: itemsError } = await supabase
      .from("booking_items")
      .insert(bookingItems);

    if (itemsError) {
      console.error("itemsError:", itemsError);

      await supabase.from("bookings").delete().eq("id", booking.id);

      return {
        ok: false,
        error: itemsError.message || "Booking created, but items failed.",
      };
    }

    const appBaseUrl =
  (
    process.env.APP_BASE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://app.alicantissima.es"
  ).replace(/\/$/, "");

const customerBookingUrl = `${appBaseUrl}/b/${booking.booking_code}`;
const adminBookingUrl = `${appBaseUrl}/admin/booking/${booking.id}`;
const qrCodeUrl = getQrCodeUrl(customerBookingUrl);
const arrivalCancellationUrl =
  !isWalkin && cancellationToken && isFutureDate(cancelUntil)
    ? `${appBaseUrl}/cancel-booking?code=${encodeURIComponent(booking.booking_code)}&token=${encodeURIComponent(cancellationToken)}`
    : null;

if (usesArrivalPayment) {
  try {
    await sendBookingConfirmationEmail({
      customerName,
      customerEmail,
      bookingCode: booking.booking_code,
      bookingUrl: customerBookingUrl,
      qrCodeUrl,
      cancellationUrl: arrivalCancellationUrl,
      cancelUntil: isWalkin ? null : cancelUntil,
      isWalkin,
      payOnArrival,
      items,
      totalAmount,
      notes,
      language,
    });

    await sendInternalBookingNotification({
      customerName,
      customerCity,
      customerEmail,
      customerPhone,
      bookingCode: booking.booking_code,
      bookingUrl: adminBookingUrl,
      qrCodeUrl,
      items,
      totalAmount,
      notes,
    });
  } catch (emailError) {
    console.error("arrival payment booking email error:", emailError);
  }

  return {
    ok: true,
    bookingCode: booking.booking_code,
  };
}

let revolutOrder: { orderId: string; checkoutUrl: string };

try {
  revolutOrder = await createRevolutOrder({
  bookingCode: booking.booking_code,
  language,
});
} catch (revolutError) {
  console.error("revolut order error:", revolutError);

  await supabase.from("bookings").delete().eq("id", booking.id);

  return {
    ok: false,
    error: "Could not start online payment.",
  };
}

await supabase
  .from("bookings")
  .update({
    payment_reference: revolutOrder.orderId,
    revolut_order_id: revolutOrder.orderId,
    payment_url: revolutOrder.checkoutUrl,
    revolut_checkout_url: revolutOrder.checkoutUrl,
  })
  .eq("id", booking.id);

return {
  ok: true,
  bookingCode: booking.booking_code,
  checkoutUrl: revolutOrder.checkoutUrl,
};

  } catch (error) {
    console.error("submitCheckout error:", error);

    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Unexpected checkout error.",
    };
  }
}
