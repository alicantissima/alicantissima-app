import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { alegraRequest } from "@/lib/alegra/client";
import { buildBookingInvoicePayload, type BookingInvoiceDetails } from "@/lib/alegra/bookingInvoicePayload";

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const details = await request.json() as BookingInvoiceDetails;
    if (!["marina", "sun"].includes(details.property) || !["cash", "card"].includes(details.paymentMethod) || typeof details.guestName !== "string" || details.guestName.length > 200 || typeof details.bookingNumber !== "string") return NextResponse.json({ error: "Invalid booking details." }, { status: 400 });
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const payload = buildBookingInvoicePayload(details, "1", date);
    const result = await alegraRequest<{ pdfUrl?: string }>("/invoices/preview", { method: "POST", body: JSON.stringify(payload) });
    if (!result.pdfUrl || new URL(result.pdfUrl).protocol !== "https:") throw new Error("Missing preview URL");
    return NextResponse.json({ pdfUrl: result.pdfUrl }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Unable to generate Alegra preview. Verify session, configuration and invoice details." }, { status: 400 });
  }
}
