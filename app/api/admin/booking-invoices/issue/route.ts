import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildBookingInvoicePayload, type BookingInvoiceDetails } from "@/lib/alegra/bookingInvoicePayload";
import { findBookingInvoiceCandidates } from "@/lib/alegra/findBookingInvoice";
import { createAlegraInvoice, extractAlegraInvoiceNumber, getAlegraInvoiceWithPdf, extractAlegraInvoicePdfUrl } from "@/lib/alegra/invoices";

export async function POST(request: Request) {
  const reply = (data: object, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    const allowed = (process.env.BOOKING_INVOICE_ALLOWED_EMAILS ?? "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    if (error || !user || !allowed.includes(user.email?.toLowerCase() ?? "")) return reply({ error: "Not authorized to issue Booking invoices." }, 403);
    if (process.env.BOOKING_INVOICE_ISSUE_ENABLED !== "true") return reply({ error: "Invoice issuance is disabled." }, 503);
    const details = await request.json() as BookingInvoiceDetails & { confirmed?: boolean; amountConfirmed?: boolean };
    if (details.confirmed !== true || details.amountConfirmed !== true || !["marina", "sun"].includes(details.property) || !["cash", "card"].includes(details.paymentMethod) || typeof details.guestName !== "string" || details.guestName.length > 200 || typeof details.bookingNumber !== "string") return reply({ error: "Invalid or unconfirmed invoice details." }, 400);
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const payload = buildBookingInvoicePayload(details, "1", date);
    const db = createAdminClient();
    const { data: existing, error: lookupError } = await db.from("booking_invoice_registry").select("status,invoice_number,invoice_id").eq("booking_number", details.bookingNumber).maybeSingle();
    if (lookupError) return reply({error:"Unable to verify registry."},503);
    if (existing) return reply({error:"Booking already registered. Verify before retrying.", existing},409);
    const candidates = await findBookingInvoiceCandidates(details);
    if (candidates.length) return reply({error:"Possible duplicate — blocked.", candidates},409);
    const { error: lockError } = await db.from("booking_invoice_registry").insert({booking_number:details.bookingNumber,property:details.property,status:"issuing",total_cents:details.totalCents,payment_date:details.paymentDate,payment_method:details.paymentMethod});
    if (lockError) return reply({error:"Unable to acquire unique invoice lock. No invoice requested."},409);
    let invoiceId: string | null = null;
    let invoiceNumber: string | null = null;
    try {
      const invoice = await createAlegraInvoice(payload);
      invoiceId = String(invoice.id);
      invoiceNumber = extractAlegraInvoiceNumber(invoice);
      const verified = await getAlegraInvoiceWithPdf(invoiceId);
      const paid = Number(verified.totalPaid);
      const balance = Number(verified.balance);
      const total = Number(verified.total);
      const paidCorrectly = Number.isFinite(paid) && Number.isFinite(balance) && Math.round(paid*100) === details.totalCents && Math.round(total*100) === details.totalCents && balance === 0;
      const { error: saveError } = await db.from("booking_invoice_registry").update({status:paidCorrectly?"issued":"needs_review",invoice_id:invoiceId,invoice_number:invoiceNumber,updated_at:new Date().toISOString()}).eq("booking_number",details.bookingNumber).eq("status","issuing");
      if (saveError) throw new Error("Registry update failed");
      return reply({invoiceId,invoiceNumber,pdfUrl:extractAlegraInvoicePdfUrl(verified),paid:paidCorrectly,needsReview:!paidCorrectly});
    } catch {
      await db.from("booking_invoice_registry").update({status:"needs_review",invoice_id:invoiceId,invoice_number:invoiceNumber,updated_at:new Date().toISOString()}).eq("booking_number",details.bookingNumber).eq("status","issuing");
      return reply({error:"Invoice outcome uncertain. Check Alegra before any retry.",invoiceId,invoiceNumber},503);
    }
  } catch {
    return reply({error:"Unable to validate or check invoice. No automatic retry."},503);
  }
}
