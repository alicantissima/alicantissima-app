import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { buildBookingInvoicePayload, type BookingInvoiceDetails } from "@/lib/alegra/bookingInvoicePayload";
import { findBookingInvoiceCandidates } from "@/lib/alegra/findBookingInvoice";

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const details = await request.json() as BookingInvoiceDetails;
    if (!["marina", "sun"].includes(details.property) || !["cash", "card"].includes(details.paymentMethod) || typeof details.guestName !== "string" || details.guestName.length > 200 || typeof details.bookingNumber !== "string") return NextResponse.json({ error: "Invalid booking details." }, { status: 400 });
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    buildBookingInvoicePayload(details, "1", date);
    const candidates = await findBookingInvoiceCandidates(details);
    return NextResponse.json({ candidates }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Unable to verify invoice history. Do not issue this invoice." }, { status: 503 });
  }
}
