import { alegraRequest } from "@/lib/alegra/client";
import { BOOKING_INVOICE_CONFIG, type BookingInvoiceDetails } from "@/lib/alegra/bookingInvoicePayload";

type HistoricalInvoice = {
  id: string;
  externalId?: string | null;
  observations?: string | null;
  anotation?: string | null;
  status?: string;
  total?: number | string;
  numberTemplate?: { fullNumber?: string };
  items?: { id: string | number; description?: string }[];
};

function normalize(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function dateForms(iso: string) {
  const [year, month, day] = iso.split("-");
  const date = new Date(iso + "T00:00:00Z");
  const short = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
  return [iso, day + "/" + month + "/" + year, short, Number(day) + "/" + Number(month) + "/" + year].map(normalize);
}

export async function findBookingInvoiceCandidates(details: BookingInvoiceDetails) {
  const itemId = BOOKING_INVOICE_CONFIG.properties[details.property].itemId;
  const guest = normalize(details.guestName);
  const candidates: { id: string; number: string; reason: string; status: string }[] = [];
  const seen = new Set<string>();
  const limit = 30;
  for (let start = 0; start < 30000; start += limit) {
    const rows = await alegraRequest<HistoricalInvoice[]>("/invoices?item_id=" + encodeURIComponent(itemId) + "&start=" + start + "&limit=" + limit);
    if (!Array.isArray(rows)) throw new Error("Invoice history unavailable.");
    if (!rows.length) return candidates;
    for (const invoice of rows) {
      if (!invoice.id || seen.has(String(invoice.id))) throw new Error("Invoice history pagination could not be verified.");
      seen.add(String(invoice.id));
      const reference = [invoice.externalId, invoice.observations, invoice.anotation, ...(invoice.items ?? []).map(i => i.description)].filter(Boolean).join(" ");
      const exact = new RegExp("\\b" + details.bookingNumber + "\\b").test(reference);
      const descriptions = (invoice.items ?? []).filter(i => String(i.id) === itemId).map(i => normalize(i.description ?? ""));
      const sameName = descriptions.some(d => guest.length > 2 && d.includes(guest));
      const sameDates = descriptions.some(d => dateForms(details.checkIn).some(f => d.includes(f)) && dateForms(details.checkOut).some(f => d.includes(f)));
      const sameTotal = Math.round(Number(invoice.total) * 100) === details.totalCents;
      if (exact || (sameName && (sameDates || sameTotal)) || (sameDates && sameTotal)) {
        candidates.push({ id: String(invoice.id), number: invoice.numberTemplate?.fullNumber ?? String(invoice.id), reason: exact ? "Booking number" : "Historical guest, dates or amount match", status: invoice.status ?? "unknown" });
      }
    }
    if (rows.length < limit) return candidates;
  }
  throw new Error("Invoice history too large to verify safely.");
}
