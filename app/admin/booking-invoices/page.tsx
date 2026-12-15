"use client";

import { useState, useRef } from "react";
import Link from "next/link";
import { buildBookingInvoicePayload, type BookingInvoiceDetails } from "@/lib/alegra/bookingInvoicePayload";

function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export default function BookingInvoicesPage() {
  const [property, setProperty] = useState<"marina" | "sun" | "">("");
  const [bookingNumber, setBookingNumber] = useState("");
  const [guestName, setGuestName] = useState("");
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [total, setTotal] = useState("");
  const [bookingTotal, setBookingTotal] = useState("");
  const [amountConfirmed, setAmountConfirmed] = useState(false);
  const [amountDialog, setAmountDialog] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "card" | "">("");
  const [paymentDate, setPaymentDate] = useState(today);
  const [preview, setPreview] = useState<ReturnType<typeof buildBookingInvoicePayload> | null>(null);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [candidates, setCandidates] = useState<{id: string; number: string; reason: string; status: string}[] | null>(null);
  const [pdfUrl, setPdfUrl] = useState("");
  const [reviewedDetails, setReviewedDetails] = useState<BookingInvoiceDetails | null>(null);
  const [issuing, setIssuing] = useState(false);
  const issueLock = useRef(false);
  const [issueResult, setIssueResult] = useState<{ invoiceId?: string; invoiceNumber?: string; pdfUrl?: string; paid?: boolean; needsReview?: boolean } | null>(null);
  const [attempted, setAttempted] = useState(false);
  async function issueInvoice() {
    if (!reviewedDetails || !amountConfirmed || issueLock.current || attempted || pdfLoading || checking || reading) return;
    if (!window.confirm("Issue a REAL paid invoice for booking " + reviewedDetails.bookingNumber + " — EUR " + (reviewedDetails.totalCents / 100).toFixed(2) + " — " + reviewedDetails.paymentMethod.toUpperCase() + " received " + reviewedDetails.paymentDate + "?")) return;
    issueLock.current = true;
    setIssuing(true); setAttempted(true); setError(""); setIssueResult(null);
    try {
      const response = await fetch("/api/admin/booking-invoices/issue", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({...reviewedDetails, confirmed:true, amountConfirmed:true}) });
      const result = await response.json();
      if (result.invoiceId) setIssueResult(result);
      if (!response.ok) {
        setError((result.error || "Issuance failed.") + (result.existing ? " Registry: " + result.existing.status + " " + (result.existing.invoice_number || "") : "") + (Array.isArray(result.candidates) ? " " + result.candidates.map((x: {number:string}) => x.number).join(", ") : ""));
        return;
      }
      setIssueResult(result);
    } catch { setError("Invoice outcome unknown. Verify Alegra before any retry."); }
    finally { setIssuing(false); issueLock.current = false; }
  }
  async function loadAlegraPreview() {
    if (!reviewedDetails || pdfLoading || issuing || attempted) return;
    setPdfLoading(true); setError(""); setPdfUrl("");
    try {
      const response = await fetch("/api/admin/booking-invoices/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(reviewedDetails) });
      const result = await response.json();
      if (!response.ok || !result.pdfUrl) throw new Error(result.error || "Preview unavailable.");
      setPdfUrl(result.pdfUrl);
    } catch (e) { setError(e instanceof Error ? e.message : "Preview unavailable."); }
    finally { setPdfLoading(false); }
  }
  async function readScreenshot(file: File) {
    if (reading || pdfLoading || checking || issuing) return;
    setReading(true); setAmountConfirmed(false); setAmountDialog(false); setBookingTotal(""); setAttempted(false); setIssueResult(null); setCandidates(null); setPdfUrl(""); setReviewedDetails(null); setProperty(""); setPreview(null); setError(""); setBookingNumber(""); setGuestName(""); setCheckIn(""); setCheckOut(""); setTotal(""); setPaymentMethod(""); setPaymentDate(today());
    try {
      const { readBookingScreenshot } = await import("@/lib/booking/readScreenshot");
      const result = await readBookingScreenshot(file);
      setProperty(result.property); setBookingNumber(result.bookingNumber); setGuestName(result.guestName); setCheckIn(result.checkIn); setCheckOut(result.checkOut); setTotal(result.total); setBookingTotal(result.total);
      const missing = Object.entries(result).filter(([, value]) => !value).map(([key]) => key);
      if (missing.length) setError("Could not read: " + missing.join(", ") + ". Please review and complete."); 
    } catch (e) { setError(e instanceof Error ? e.message : "Screenshot recognition failed."); }
    finally { setReading(false); }
  }
  const field = "w-full rounded-lg border p-3";
  return (
    <main className="mx-auto max-w-xl space-y-4 p-5" onPaste={e => { const file = Array.from(e.clipboardData.files).find(f => f.type.startsWith("image/")); if (file) { e.preventDefault(); void readScreenshot(file); } }}>
      <Link href="/admin" className="text-sm underline">← Admin</Link>
      <h1 className="text-2xl font-bold">Auto Invoice | Booking</h1>
      <p className="text-sm text-gray-600">Review all extracted details before issuing.</p>
      <label tabIndex={0} className="block cursor-pointer rounded-xl border-2 border-dashed p-6 text-center">
        <span className="block font-bold">{reading ? "Reading screenshot…" : "Paste Booking screenshot (Ctrl+V)"}</span>
        <span className="text-sm">Or click to select an image</span>
        <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={reading} onChange={e => {const file = e.target.files?.[0]; if (file) void readScreenshot(file); e.target.value = "";}}/>
      </label>
      <form className="space-y-3" onChange={() => {setAmountConfirmed(false); setCandidates(null); setPreview(null); setPdfUrl(""); setReviewedDetails(null); setError("");}} onSubmit={async e => {
        e.preventDefault();
        if (checking || issuing || attempted) return;
        setChecking(true); setCandidates(null); setPreview(null); setReviewedDetails(null); setPdfUrl(""); setError("");
        try {
          if (!property) throw new Error("Select the property.");
          if (!paymentMethod) throw new Error("Select CASH or CARD.");
          if (!/^\d+(?:[.,]\d{1,2})?$/.test(total) || Number(total.replace(",", ".")) <= 0) throw new Error("Invalid amount.");
          if (!amountConfirmed) { setAmountDialog(true); return; }
          const details: BookingInvoiceDetails = { property, bookingNumber, guestName, checkIn, checkOut, totalCents: Math.round(Number(total.replace(",", ".")) * 100), paymentDate, paymentMethod };
          const payload = buildBookingInvoicePayload(details, "1", today());
          const response = await fetch("/api/admin/booking-invoices/check", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(details)});
          const result = await response.json();
          if (!response.ok || !Array.isArray(result.candidates)) throw new Error(result.error || "Unable to check invoice history.");
          setCandidates(result.candidates);
          if (result.candidates.length) return;
          setPreview(payload);
          setReviewedDetails(details); setPdfUrl("");
          setError("");
        } catch (e) { setPreview(null); setError(e instanceof Error ? e.message : "Invalid details."); }
        finally { setChecking(false); }
      }}>
        <fieldset disabled={pdfLoading || reading || checking || issuing || attempted} className="space-y-3"><label className="block">Property<select className={field} required value={property} onChange={e => setProperty(e.target.value as "marina" | "sun" | "")}><option value="">Select property</option><option value="marina">Marina &amp; Beach</option><option value="sun">Sun &amp; Balcony</option></select></label>
        <label className="block">Booking number<input className={field} required value={bookingNumber} onChange={e => setBookingNumber(e.target.value)} inputMode="numeric"/></label>
        <label className="block">Guest<input className={field} required value={guestName} onChange={e => setGuestName(e.target.value)}/></label>
        <div className="grid grid-cols-2 gap-3">
          <label>Check-in<input className={field} type="date" required value={checkIn} onChange={e => setCheckIn(e.target.value)}/></label>
          <label>Check-out<input className={field} type="date" required value={checkOut} onChange={e => setCheckOut(e.target.value)}/></label>
        </div>
        {bookingTotal && <p className="text-sm">Booking total: EUR {bookingTotal}</p>}
        <label className="block">Amount received (EUR)<input className={field} id="received-amount" required inputMode="decimal" value={total} onChange={e => setTotal(e.target.value)}/></label>
        <label className="block">Payment date<input className={field} type="date" required max={today()} value={paymentDate} onChange={e => setPaymentDate(e.target.value)}/></label>
        <fieldset><legend>Payment method</legend><div className="grid grid-cols-2 gap-3">{(["cash","card"] as const).map(method => <button key={method} type="button" aria-pressed={paymentMethod === method} className={"rounded-lg border p-4 font-bold " + (paymentMethod === method ? "bg-black text-white" : "")} onClick={() => {setPaymentMethod(method); setAmountConfirmed(false); setCandidates(null); setPreview(null); setPdfUrl(""); setReviewedDetails(null);}}>{method.toUpperCase()}</button>)}</div></fieldset>
        <button disabled={reading || checking} className="w-full rounded-lg bg-blue-700 p-3 font-bold text-white">{checking ? "Checking Alegra history…" : "Preview invoice"}</button></fieldset>
      </form>
      {amountDialog && <div role="dialog" aria-modal="true" aria-labelledby="amount-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"><div className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 text-black"><h2 id="amount-title" className="text-lg font-bold">Confirm payment amount</h2><p>Was EUR {total} the amount actually received?</p><button type="button" className="w-full rounded-lg bg-green-700 p-3 font-bold text-white" onClick={() => {setAmountConfirmed(true); setAmountDialog(false);}}>Yes, correct</button><button type="button" className="w-full rounded-lg border p-3 font-bold" onClick={() => {setAmountConfirmed(false); setAmountDialog(false); document.getElementById("received-amount")?.focus();}}>No, edit amount</button></div></div>}
      {amountConfirmed && !preview && <p className="text-green-700">Amount confirmed. Click Preview invoice to continue.</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {candidates && candidates.length > 0 && <section role="alert" className="space-y-2 rounded-xl border border-red-500 bg-red-50 p-4 text-red-900"><h2 className="font-bold">Possible duplicate — blocked</h2>{candidates.map(candidate => <p key={candidate.id}>{candidate.number} · {candidate.status} · {candidate.reason}</p>)}<p>Verify the existing invoice in Alegra before proceeding.</p></section>}
      {preview && <section className="space-y-2 rounded-xl border p-4">
        <h2 className="font-bold">BOOK · Invoice preview</h2>
        <p className="text-green-700">No matching historical invoices found.</p>
        <p>Invoice date: {preview.date}</p>
        <p>Payment date: {preview.payments?.[0]?.date}</p>
        <p>Nights: {preview.items[0].quantity}</p>
        <p>Net unit price: {preview.items[0].price.toFixed(6)} EUR</p>
        <p>IVA: 10%</p>
        <p className="text-xl font-bold">Total: {preview.payments?.[0]?.amount.toFixed(2)} EUR</p>
        {!attempted && <p className="text-sm">No invoice has been issued.</p>}
        {attempted && !issueResult && <p className="text-amber-700">Issuance attempted. Verify the result before retrying.</p>}
        <button type="button" disabled={pdfLoading || issuing || attempted} onClick={() => void loadAlegraPreview()} className="w-full rounded-lg border p-3 font-bold">{pdfLoading ? "Generating PDF…" : "Preview Alegra (PDF)"}</button>
        {pdfUrl && <a href={pdfUrl} target="_blank" rel="noopener noreferrer" className="block rounded-lg bg-blue-700 p-3 text-center font-bold text-white">Open Alegra PDF ↗</a>}
        {!attempted && <button type="button" disabled={pdfLoading || issuing || !pdfUrl} onClick={() => void issueInvoice()} className="w-full rounded-lg bg-green-700 p-3 font-bold text-white disabled:opacity-50">Issue paid invoice</button>}
        {issuing && <p role="status">Issuing invoice… Do not close this page.</p>}
        {issueResult && <div role="status" className="space-y-2 rounded-lg border p-3">
          <p className="font-bold">{issueResult.paid ? "Invoice issued and paid" : "Invoice requires verification"} — {issueResult.invoiceNumber || issueResult.invoiceId}</p>
          {issueResult.pdfUrl && /^https:\/\//i.test(issueResult.pdfUrl) && <a href={issueResult.pdfUrl} target="_blank" rel="noopener noreferrer" className="underline">Open issued invoice PDF</a>}
        </div>}
      </section>}
    </main>
  );
}
