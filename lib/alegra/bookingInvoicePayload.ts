import type { CreateAlegraInvoiceInput } from "@/lib/alegra/types";

export const BOOKING_INVOICE_CONFIG = {
  numberTemplateId: "5",
  taxId: "2",
  properties: {
    marina: { bookingPropertyId: "10501374", itemId: "6", reference: "BOOK-MARINA&BEACH" },
    sun: { bookingPropertyId: "17740832", itemId: "7", reference: "BOOK-SUB&BALCONY" },
  },
  accounts: { cash: "2", card: "3" },
} as const;

export type BookingInvoiceDetails = {
  property: keyof typeof BOOKING_INVOICE_CONFIG.properties;
  bookingNumber: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  totalCents: number;
  paymentMethod: "cash" | "card";
  paymentDate: string;
};

function dateValue(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Invalid date.");
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error("Invalid date.");
  return date.getTime();
}

export function buildBookingInvoicePayload(
  details: BookingInvoiceDetails,
  contactId: string,
  invoiceDate: string,
): CreateAlegraInvoiceInput {
  const property = BOOKING_INVOICE_CONFIG.properties[details.property];
  const account = BOOKING_INVOICE_CONFIG.accounts[details.paymentMethod];
  if (!property || !account || !contactId || !/^\d{6,20}$/.test(details.bookingNumber) || !details.guestName.trim()) throw new Error("Missing or invalid invoice details.");
  const nights = (dateValue(details.checkOut) - dateValue(details.checkIn)) / 86400000;
  if (!Number.isInteger(nights) || nights < 1) throw new Error("Invalid stay dates.");
  if (!Number.isSafeInteger(details.totalCents) || details.totalCents <= 0) throw new Error("Invalid total.");
  if (dateValue(details.paymentDate) > dateValue(invoiceDate)) throw new Error("Payment date cannot be after invoice date.");
  const total = details.totalCents / 100;
  const price = Math.round(total / nights / 1.1 * 1e6) / 1e6;
  if (Math.round(price * nights * 1.1 * 100) !== details.totalCents) throw new Error("Invoice total does not reconcile.");
  const method = details.paymentMethod === "cash" ? "cash" : "credit-card";
  const reference = "Booking.com: " + details.bookingNumber;
  return {
    date: invoiceDate,
    dueDate: invoiceDate,
    client: { id: contactId },
    numberTemplate: { id: BOOKING_INVOICE_CONFIG.numberTemplateId },
    paymentMethod: method,
    items: [{
      id: property.itemId,
      reference: property.reference,
      quantity: nights,
      price,
      tax: [{ id: BOOKING_INVOICE_CONFIG.taxId }],
      description: details.guestName.trim() + " | Check-in " + details.checkIn + " | Check-out " + details.checkOut,
    }],
    payments: [{
      date: details.paymentDate,
      account: { id: account },
      amount: total,
      paymentMethod: method,
      observations: reference,
    }],
    observations: reference,
  };
}
