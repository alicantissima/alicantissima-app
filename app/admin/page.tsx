

import Link from "next/link";
import CompanyDetails from "@/components/company-details";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AdminQrScanner from "@/components/admin-qr-scanner";
import LogoutButton from "@/components/logout-button";
import AdminAutoRefresh from "./AdminAutoRefresh";
import AdminSourceSelect from "@/components/admin-source-select";
import AdminPaymentMethodSelect from "@/components/admin-payment-method-select";
import AdminStatusSelect from "@/components/admin-status-select";

export const revalidate = 0;

type BookingRow = {
  id: string;
  created_at: string;
  booking_code: string;
  customer_name: string;
  customer_email: string;
  total_amount: number;
  currency: string;
  status: string;
  source?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
  refund_status?: string | null;
  city?: string | null;
  service_date?: string | null;
  booking_date?: string | null;
  check_in_time?: string | null;
  check_out_time?: string | null;
};

type BookingItemRow = {
  booking_id: string;
  quantity: number;
  line_total: number;
  title?: string | null;
  product_type?: string | null;
  meta: {
    product_code?: string;
    time_in?: string;
    time_out?: string;
    city?: string;
    checkout_time?: string;
    date?: string;
    dropOffTime?: string | null;
    pickUpTime?: string | null;
    showerTime?: string | null;
shower_time?: string | null;
showerStartTime?: string | null;
shower_start_time?: string | null;
comments?: string | null;
    breakdown?: Array<{
      label: string;
      quantity: number;
      unitPrice: number;
      totalPrice: number;
    }>;
  } | null;
};

type BookingMetaSummary = {
  bags: number;
  showers: number;
  combo: number;
  date: string | null;
  drop_off: string | null;
  pick_up: string | null;
  shower_time: string | null;
  time_in: string | null;
  time_out: string | null;
  city: string | null;
  checkout_time: string | null;
};

function formatServiceDate(value?: string | null) {
  if (!value) return "—";

  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "—";

  const weekdayMap = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
  const weekday = weekdayMap[date.getDay()];

  const dayMonth = new Intl.DateTimeFormat("pt-PT", {
    timeZone: "Europe/Madrid",
    day: "2-digit",
    month: "2-digit",
  }).format(date);

  return `${weekday}.${dayMonth}`;
}

function getFirstTimeSlot(value?: string | null) {
  if (!value) return "-";
  return value.split("-")[0]?.trim() || "-";
}

function getSortableTime(value?: string | null) {
  if (!value) return "99:99";
  return getFirstTimeSlot(value).replace("h", ":");
}

function getAdminShowerSortTime(meta: BookingMetaSummary) {
  const hasShower = meta.showers > 0 || meta.combo > 0;

  if (!hasShower) return null;

  return (
    meta.shower_time ||
    meta.time_out ||
    meta.checkout_time ||
    null
  );
}

function sortByShowerTimeThenLuggage(
  bookings: BookingRow[],
  bookingMetaMap: Map<string, BookingMetaSummary>
) {
  return bookings.sort((a, b) => {
    const aMeta = bookingMetaMap.get(a.id) ?? emptyMeta();
    const bMeta = bookingMetaMap.get(b.id) ?? emptyMeta();

    const aShowerTime = getAdminShowerSortTime(aMeta);
    const bShowerTime = getAdminShowerSortTime(bMeta);

    if (aShowerTime && bShowerTime) {
      return getSortableTime(aShowerTime).localeCompare(
        getSortableTime(bShowerTime)
      );
    }

    if (aShowerTime && !bShowerTime) return -1;
    if (!aShowerTime && bShowerTime) return 1;

    return getSortableTime(aMeta.time_in || aMeta.drop_off).localeCompare(
      getSortableTime(bMeta.time_in || bMeta.drop_off)
    );
  });
}

function formatCurrency(amount: number, currency: string) {
  return new Intl.NumberFormat("pt-PT", {
    style: "currency",
    currency,
  }).format(amount);
}

function formatRealTime(value?: string | null) {
  if (!value) return "-";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";

  return new Intl.DateTimeFormat("pt-PT", {
    timeZone: "Europe/Madrid",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function normalizeStatus(status?: string | null) {
  if (status === "received") return "booked";
  if (status === "pending") return "booked";
  if (status === "pending_payment") return "pending_payment";
  if (status === "inside") return "inside";
  if (status === "completed") return "completed";
  if (status === "finished") return "completed";
  if (status === "cancelled") return "cancelled";
  if (status === "no_show") return "no_show";
  if (status === "refunded") return "refunded";
  return "booked";
}

function isPendingPaymentBooking(booking: BookingRow) {
  return (
    normalizeStatus(booking.status) === "pending_payment" ||
    booking.payment_status === "pending_payment"
  );
}

function isRefundedBooking(booking: BookingRow) {
  return (
    normalizeStatus(booking.status) === "refunded" ||
    booking.payment_status === "refunded" ||
    booking.refund_status === "refunded"
  );
}

function countsForRevenue(booking: BookingRow) {
  const status = normalizeStatus(booking.status);

  if (status === "pending_payment") return false;
  if (status === "cancelled") return false;
  if (status === "refunded") return false;
  if (isRefundedBooking(booking)) return false;

  return true;
}

function getSourceRowClass(source?: string | null) {
  return "";
}

function getItemCode(item: BookingItemRow) {
  const productCode = item.meta?.product_code?.toLowerCase().trim() ?? "";
  const productType = item.product_type?.toLowerCase().trim() ?? "";
  const title = item.title?.toLowerCase().trim() ?? "";

  const dropOffTime =
    typeof item.meta?.dropOffTime === "string" ? item.meta.dropOffTime.trim() : "";
  const pickUpTime =
    typeof item.meta?.pickUpTime === "string" ? item.meta.pickUpTime.trim() : "";
  const showerTime =
    typeof item.meta?.showerTime === "string" ? item.meta.showerTime.trim() : "";

  const hasBagSignal = !!dropOffTime || !!pickUpTime;
  const hasShowerSignal = !!showerTime;

  const text = [productCode, productType, title].filter(Boolean).join(" ");

  const hasBagWord =
  text.includes("equipaje") ||
  text.includes("luggage") ||
  text.includes("bag") ||
  text.includes("bags") ||
  text.includes("bagagem") ||
  text.includes("mala") ||
  text.includes("malas") ||
  text.includes("maleta") ||
  text.includes("maletas") ||
  text.includes("valise") ||
  text.includes("valises") ||
  text.includes("bagagli") ||
  text.includes("bagaglio") ||
  text.includes("bagaż") ||
  text.includes("bagaz") ||
  text.includes("walizk");

  const hasShowerWord =
    text.includes("shower") ||
    text.includes("showers") ||
    text.includes("ducha") ||
    text.includes("duche") ||
    text.includes("doccia") ||
    text.includes("prysznic") ||
    text.includes("douche") ||
    text.includes("dusche");

  if (
    productCode === "combo" ||
    productType === "combo" ||
    text.includes("combo") ||
    (hasBagSignal && hasShowerSignal) ||
    (hasBagWord && hasShowerWord)
  ) {
    return "combo";
  }

  if (
    productCode === "shower" ||
    productType === "shower" ||
    productCode === "extra_shower" ||
    productType === "extra_shower" ||
    hasShowerSignal ||
    hasShowerWord
  ) {
    return "shower";
  }

  if (
    productCode === "luggage" ||
    productType === "luggage" ||
    productCode === "extra_luggage" ||
    productType === "extra_luggage" ||
    hasBagSignal ||
    hasBagWord
  ) {
    return "luggage";
  }

  return null;
}

function getBreakdown(item: BookingItemRow) {
  return Array.isArray(item.meta?.breakdown) ? item.meta.breakdown : [];
}

function getExtraCounts(item: BookingItemRow) {
  const breakdown = Array.isArray(item.meta?.breakdown) ? item.meta.breakdown : [];

  return breakdown.reduce(
    (acc, part) => {
      const label = (part.label ?? "")
        .toString()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim();

      const qty = Number(part.quantity || 0);
      if (!qty) return acc;

      const isExtra =
  label.includes("additional") ||
  label.includes("extra") ||
  label.includes("ekstra") ||
  label.includes("adicional") ||
  label.includes("supplementaire") ||
  label.includes("suplementar") ||
  label.includes("zusatz") ||
  label.includes("dodatk") ||
  label.includes("aggiunt") ||
  label.includes("lisas");

      const isBag =
  label.includes("luggage") ||
  label.includes("bag") ||
  label.includes("bagagem") ||
  label.includes("bagaglio") ||
  label.includes("bagagli") ||
  label.includes("mala") ||
  label.includes("maleta") ||
  label.includes("equipaje") ||
  label.includes("valise") ||
  label.includes("bagag") ||
  label.includes("baga") ||
  label.includes("waliz") ||
  label.includes("gepack") ||
  label.includes("gepaeck");

      const isShower =
  label.includes("shower") ||
  label.includes("ducha") ||
  label.includes("duche") ||
  label.includes("doccia") ||
  label.includes("douche") ||
  label.includes("dusche") ||
  label.includes("prysznic") ||
  label.includes("suihku");

      if (isExtra && isBag) {
        acc.bags += qty;
      }

      if (isExtra && isShower) {
        acc.showers += qty;
      }

      return acc;
    },
    { bags: 0, showers: 0 }
  );
}

function getTodayString() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function isToday(date: string | null) {
  if (!date) return false;
  return date === getTodayString();
}

function isFuture(date: string | null) {
  if (!date) return false;
  return date > getTodayString();
}

function emptyMeta(): BookingMetaSummary {
  return {
    bags: 0,
    showers: 0,
    combo: 0,
    date: null,
    drop_off: null,
    pick_up: null,
    shower_time: null,
    time_in: null,
    time_out: null,
    city: null,
    checkout_time: null,
  };
}

function getBookingDate(booking: BookingRow, meta: BookingMetaSummary) {
  return (
    booking.service_date ||
    booking.booking_date ||
    meta.date ||
    null
  );
}

function renderSectionTable({
  title,
  bookings,
  bookingMetaMap,
  codeFilter,
  cancelled = false,
  topContent = null,
  showColumnTotals = false,
}: {
  title: string;
  bookings: BookingRow[];
  bookingMetaMap: Map<string, BookingMetaSummary>;
  codeFilter: string | null;
  cancelled?: boolean;
  topContent?: React.ReactNode;
  showColumnTotals?: boolean;
}) {

  if (!bookings.length && !topContent) return null;

const columnTotals = bookings
  .filter(countsForRevenue)
  .reduce(
    (acc, booking) => {
      const meta = bookingMetaMap.get(booking.id) ?? emptyMeta();

      acc.bags += meta.bags;
      acc.showers += meta.showers;
      acc.combos += meta.combo;

      return acc;
    },
    { bags: 0, showers: 0, combos: 0 }
  );


  return (
    <section className="space-y-2">
      <div className="flex items-center gap-3">
  <h2 className="text-lg font-bold">{title}</h2>
  <div
    className={`rounded-xl border px-3 py-1 text-sm ${
      cancelled
        ? "border-red-200 bg-red-50 text-red-700"
        : "border-gray-200 bg-gray-50 text-gray-700"
    }`}
  >
    {bookings.length}
  </div>
</div>

{topContent}

{bookings.length > 0 && (
      <section
        className={`overflow-x-auto rounded-2xl border ${
          cancelled ? "border-red-200" : ""
        }`}
      >
        <table className="w-full min-w-[1220px] text-sm">
          <thead className={cancelled ? "bg-red-50" : "bg-gray-50"}>
            <tr className="border-b text-left text-[13px]">
              <th className="px-2 py-2">Date</th>
              <th className="px-2 py-2">Client</th>
              <th className="px-2 py-2">City</th>
              <th className="w-[108px] px-2 py-2">Source</th>
              <th className="w-[116px] px-2 py-2">Payment</th>
              <th className="w-[118px] px-2 py-2">Status</th>
<th className="px-2 py-2 text-center">
  <div>Bags</div>
  {showColumnTotals && (
    <div className="mt-0.5 text-[11px] font-bold text-amber-700">
      {columnTotals.bags}
    </div>
  )}
</th>

<th className="px-2 py-2 text-center">
  <div>Shws</div>
  {showColumnTotals && (
    <div className="mt-0.5 text-[11px] font-bold text-blue-700">
      {columnTotals.showers}
    </div>
  )}
</th>

<th className="px-2 py-2 text-center">
  <div>Lug + Shw</div>
  {showColumnTotals && (
    <div className="mt-0.5 text-[11px] font-bold text-violet-700">
      {columnTotals.combos}
    </div>
  )}
</th>
              <th className="px-2 py-2">In</th>
              <th className="px-2 py-2">Out</th>
              <th className="px-2 py-2">Total</th>
            </tr>
          </thead>

          <tbody>
            {bookings.map((booking) => {
              const meta = bookingMetaMap.get(booking.id) ?? emptyMeta();

              const normalizedStatus = normalizeStatus(booking.status);
              const isFilteredMatch = codeFilter === booking.booking_code;
              const sourceRowClass = getSourceRowClass(booking.source ?? null);
              const isFinished = normalizedStatus === "completed";
const isCancelledLike =
  normalizedStatus === "cancelled" ||
  normalizedStatus === "no_show" ||
  normalizedStatus === "refunded";

const bookingHref = `/desk/booking/${booking.id}?back=admin`;

const isUnpaidPayment =
  (booking.payment_method ?? "").toLowerCase().trim() === "unpaid";

              const rowClass = isCancelledLike
  ? "bg-red-50/60 border-l-4 border-red-400"
  : cancelled
  ? "bg-red-50/40"
  : isFilteredMatch
  ? "bg-blue-50 border-l-4 border-blue-400"
  : normalizedStatus === "inside"
  ? "bg-green-50 border-l-4 border-green-400"
  : sourceRowClass;

              const cellLinkClass =
                "block h-full w-full px-2 py-2 hover:bg-black/[0.03]";

              return (
                <tr
                  key={booking.id}
                  className={`border-b transition ${rowClass}`}
                  title={`Open booking ${booking.booking_code}`}
                >
                  <td className="whitespace-nowrap text-[12px] align-top">
  <Link href={bookingHref} className={cellLinkClass}>
    <div className="leading-tight">
      {formatServiceDate(getBookingDate(booking, meta))}
    </div>
    <div className="mt-1 text-[11px] leading-tight text-gray-500">
      {booking.booking_code}
    </div>
  </Link>
</td>

                  <td className="align-top">
                    <Link href={bookingHref} className={cellLinkClass}>
                      <div className="max-w-[190px] text-[13px] leading-tight font-medium">
                        {booking.customer_name}
                      </div>
                      <div className="text-[11px] leading-tight text-gray-500">
                        {booking.source === "viator"
                          ? "-"
                          : booking.customer_email || "-"}
                      </div>
                    </Link>
                  </td>

                  <td className="align-top text-[12px] leading-tight max-w-[90px]">
                    <Link href={bookingHref} className={cellLinkClass}>
                      {booking.city ?? meta.city ?? "-"}
                    </Link>
                  </td>

                  <td className="w-[108px] px-2 py-2 align-top">
                    <AdminSourceSelect
                      bookingId={booking.id}
                      value={booking.source ?? "choose"}
                    />
                  </td>

                  <td
  className={`w-[116px] px-2 py-2 align-top ${
    isUnpaidPayment ? "bg-red-50" : ""
  }`}
>
  <div
    className={
      isUnpaidPayment
        ? "rounded-xl border-2 border-red-400 bg-red-100 p-1"
        : ""
    }
  >
    <AdminPaymentMethodSelect
      bookingId={booking.id}
      value={booking.payment_method ?? "unpaid"}
    />
  </div>
</td>

                  <td className="w-[118px] px-2 py-2 align-top">
                    <AdminStatusSelect
                      bookingId={booking.id}
                      value={normalizeStatus(booking.status)}
                    />
                  </td>

                  <td className="align-top text-center text-[12px]">
                    <Link href={bookingHref} className={cellLinkClass}>
                      {meta.bags || "-"}
                    </Link>
                  </td>

<td className="align-top text-center text-[12px]">                    <Link href={bookingHref} className={cellLinkClass}>
                      {meta.showers || "-"}
                    </Link>
                  </td>

<td className="align-top text-center text-[12px]">                    <Link href={bookingHref} className={cellLinkClass}>
                      {meta.combo || "-"}
                    </Link>
                  </td>

                  <td className="align-top text-[12px] leading-tight whitespace-nowrap">
                    <Link href={bookingHref} className={cellLinkClass}>
                      {isFinished
                        ? formatRealTime(booking.check_in_time)
                        : getFirstTimeSlot(meta.time_in || meta.drop_off)}
                    </Link>
                  </td>

                  <td className="align-top text-[12px] leading-tight whitespace-nowrap">
                    <Link href={bookingHref} className={cellLinkClass}>
                      {isFinished
                        ? formatRealTime(booking.check_out_time)
                        : getFirstTimeSlot(
                            meta.time_out || meta.pick_up || meta.shower_time
                          )}
                    </Link>
                  </td>

                  <td className="align-top text-[12px] font-medium whitespace-nowrap">
                    <Link href={bookingHref} className={cellLinkClass}>
                      {formatCurrency(Number(booking.total_amount), booking.currency)}
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
)}
    </section>
  );
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const params = await searchParams;
  const codeFilter = params.code?.trim() || null;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, email, role")
    .eq("id", user.id)
    .single();

  if (!profile || profile.role !== "admin") {
    redirect("/desk");
  }

  let bookingsQuery = supabase
  .from("bookings")
  .select("*")
  .gte("service_date", getTodayString())
  .order("service_date", { ascending: true })
  .order("created_at", { ascending: true })
  .limit(2000);

  if (codeFilter) {
    bookingsQuery = bookingsQuery.eq("booking_code", codeFilter);
  }

  const { data: bookings } = await bookingsQuery;

const visibleBookings = ((bookings as BookingRow[]) ?? []).filter(
  (booking) => !isPendingPaymentBooking(booking)
);

const bookingIds = visibleBookings.map((b) => b.id);

let items: BookingItemRow[] = [];

if (bookingIds.length > 0) {
  const chunkSize = 100;

  for (let i = 0; i < bookingIds.length; i += chunkSize) {
    const chunk = bookingIds.slice(i, i + chunkSize);

    const { data, error } = await supabase
      .from("booking_items")
      .select("booking_id, quantity, line_total, title, product_type, meta")
      .in("booking_id", chunk);

    if (error) {
      console.error("booking_items chunk error:", error);
    }

    if (data) {
      items = [...items, ...(data as BookingItemRow[])];
    }
  }
}

  const bookingMetaMap = new Map<string, BookingMetaSummary>();

  for (const item of ((items as BookingItemRow[]) ?? [])) {
    const current = bookingMetaMap.get(item.booking_id) ?? emptyMeta();
    const code = getItemCode(item);

    let bags = current.bags;
    let showers = current.showers;
    let combo = current.combo;

    const extraCounts = getExtraCounts(item);

    if (code === "luggage") bags += item.quantity;
    if (code === "shower") showers += item.quantity;
    if (code === "combo") combo += item.quantity;

    bags += extraCounts.bags;
    showers += extraCounts.showers;

    const timeIn =
      typeof item.meta?.time_in === "string" && item.meta.time_in.trim() !== ""
        ? item.meta.time_in
        : typeof item.meta?.dropOffTime === "string" &&
          item.meta.dropOffTime.trim() !== ""
        ? item.meta.dropOffTime
        : current.time_in;

    const timeOut =
      typeof item.meta?.time_out === "string" && item.meta.time_out.trim() !== ""
        ? item.meta.time_out
        : typeof item.meta?.pickUpTime === "string" &&
          item.meta.pickUpTime.trim() !== ""
        ? item.meta.pickUpTime
        : typeof item.meta?.showerTime === "string" &&
          item.meta.showerTime.trim() !== ""
        ? item.meta.showerTime
        : current.time_out;

    const city =
      typeof item.meta?.city === "string" && item.meta.city.trim() !== ""
        ? item.meta.city
        : current.city;

    const checkoutTime =
      typeof item.meta?.checkout_time === "string" &&
      item.meta.checkout_time.trim() !== ""
        ? item.meta.checkout_time
        : current.checkout_time;

    const date =
      typeof item.meta?.date === "string" && item.meta.date.trim() !== ""
        ? item.meta.date
        : current.date;

    const dropOff =
      typeof item.meta?.dropOffTime === "string"
        ? item.meta.dropOffTime
        : current.drop_off;

    const pickUp =
      typeof item.meta?.pickUpTime === "string"
        ? item.meta.pickUpTime
        : current.pick_up;

    const showerTime =
  typeof item.meta?.showerTime === "string" && item.meta.showerTime.trim() !== ""
    ? item.meta.showerTime
    : typeof item.meta?.shower_time === "string" &&
      item.meta.shower_time.trim() !== ""
    ? item.meta.shower_time
    : typeof item.meta?.showerStartTime === "string" &&
      item.meta.showerStartTime.trim() !== ""
    ? item.meta.showerStartTime
    : typeof item.meta?.shower_start_time === "string" &&
      item.meta.shower_start_time.trim() !== ""
    ? item.meta.shower_start_time
    : current.shower_time;

    bookingMetaMap.set(item.booking_id, {
      bags,
      showers,
      combo,
      date,
      drop_off: dropOff,
      pick_up: pickUp,
      shower_time: showerTime,
      time_in: timeIn,
      time_out: timeOut,
      city,
      checkout_time: checkoutTime,
    });
  }

  let bagsToday = 0;
  let showersToday = 0;
  let combosToday = 0;
  let revenueToday = 0;


  const sourceKeys = [
    "choose",
    "site",
    "viator",
    "walkin",
    "turismo",
    "hector",
    "pilar",
    "melia",
    "other_host",
    "other",
  ] as const;

  type SourceKey = (typeof sourceKeys)[number];

  const paymentKeys = ["unpaid", "card", "cash", "revolut", "viator"] as const;
  type PaymentKey = (typeof paymentKeys)[number];

  const sourceTodayCounts: Record<SourceKey, number> = {
    choose: 0,
    site: 0,
    viator: 0,
    walkin: 0,
    turismo: 0,
    hector: 0,
    pilar: 0,
    melia: 0,
    other_host: 0,
    other: 0,
  };

  const sourceTodayRevenue: Record<SourceKey, number> = {
    choose: 0,
    site: 0,
    viator: 0,
    walkin: 0,
    turismo: 0,
    hector: 0,
    pilar: 0,
    melia: 0,
    other_host: 0,
    other: 0,
  };

  const paymentTodayCounts: Record<PaymentKey, number> = {
  unpaid: 0,
  card: 0,
  cash: 0,
  revolut: 0,
  viator: 0,
};

const paymentTodayRevenue: Record<PaymentKey, number> = {
  unpaid: 0,
  card: 0,
  cash: 0,
  revolut: 0,
  viator: 0,
};

  const citiesTodayCounts: Record<string, number> = {};

  for (const booking of visibleBookings) {
    const normalizedStatus = normalizeStatus(booking.status);
    const meta = bookingMetaMap.get(booking.id) ?? emptyMeta();
    const bookingDate = getBookingDate(booking, meta);

    const itemsForBooking =
      (items as BookingItemRow[])?.filter((i) => i.booking_id === booking.id) ?? [];

    if (isToday(bookingDate) && countsForRevenue(booking)) {

      const currentSource = (booking.source ?? "choose") as SourceKey;
      const bookingRevenue = Number(booking.total_amount || 0);
      const rawPayment = (booking.payment_method ?? "").toLowerCase().trim();
const currentPayment = (rawPayment || "unpaid") as PaymentKey;

      revenueToday += bookingRevenue;

      if (currentSource in sourceTodayCounts) {
        sourceTodayCounts[currentSource]++;
        sourceTodayRevenue[currentSource] += bookingRevenue;
      }

      if (currentPayment in paymentTodayCounts) {
        paymentTodayCounts[currentPayment]++;
        paymentTodayRevenue[currentPayment] += bookingRevenue;
      }

      for (const item of itemsForBooking) {
        const code = getItemCode(item);
        const extraCounts = getExtraCounts(item);

        if (code === "luggage") bagsToday += item.quantity;
        if (code === "shower") showersToday += item.quantity;
        if (code === "combo") combosToday += item.quantity;

        bagsToday += extraCounts.bags;
        showersToday += extraCounts.showers;
      }

      const cityName = (booking.city ?? meta.city ?? "").trim();

      if (cityName) {
        citiesTodayCounts[cityName] = (citiesTodayCounts[cityName] ?? 0) + 1;
      }
    }
  }

  const sortedBookings = [...visibleBookings].sort((a, b) => {
    const aMeta = bookingMetaMap.get(a.id) ?? emptyMeta();
    const bMeta = bookingMetaMap.get(b.id) ?? emptyMeta();

    const aDate = getBookingDate(a, aMeta) || a.created_at;
const bDate = getBookingDate(b, bMeta) || b.created_at;

    return new Date(aDate).getTime() - new Date(bDate).getTime();
  });

  const citiesTodayList = Object.entries(citiesTodayCounts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12);

  const todayBookings: BookingRow[] = [];
const insideBookings: BookingRow[] = [];
const finishedBookings: BookingRow[] = [];
const tomorrowBookings: BookingRow[] = [];
const afterTomorrowBookings: BookingRow[] = [];
const upcomingBookings: BookingRow[] = [];

function getTomorrowString() {
  const now = new Date();
  const madridNow = new Date(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Europe/Madrid",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now)
  );

  madridNow.setDate(madridNow.getDate() + 1);

  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(madridNow);
}

function getAfterTomorrowString() {
  const now = new Date();
  const madridNow = new Date(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Europe/Madrid",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now)
  );

  madridNow.setDate(madridNow.getDate() + 2);

  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(madridNow);
}

function isTomorrow(date: string | null) {
  if (!date) return false;
  return date === getTomorrowString();
}

function isAfterTomorrow(date: string | null) {
  if (!date) return false;
  return date === getAfterTomorrowString();
}

function isUpcoming(date: string | null) {
  if (!date) return false;
  return date > getAfterTomorrowString();
}

  for (const booking of sortedBookings) {
  const meta = bookingMetaMap.get(booking.id) ?? emptyMeta();
  const date = getBookingDate(booking, meta);
  const status = normalizeStatus(booking.status);

  if (status === "inside") {
    insideBookings.push(booking);
    continue;
  }

  if (
  status === "completed" ||
  status === "cancelled" ||
  status === "no_show" ||
  status === "refunded"
) {
  if (isToday(date)) {
    finishedBookings.push(booking);
  }

  if (isTomorrow(date)) {
    tomorrowBookings.push(booking);
  }

  if (isAfterTomorrow(date)) {
    afterTomorrowBookings.push(booking);
  }

  if (isUpcoming(date)) {
    upcomingBookings.push(booking);
  }

  continue;
}

if (status === "pending_payment") {
  continue;
}

if (isToday(date)) {
  todayBookings.push(booking);
  continue;
}

  if (isTomorrow(date)) {
    tomorrowBookings.push(booking);
    continue;
  }

  if (isAfterTomorrow(date)) {
    afterTomorrowBookings.push(booking);
    continue;
  }

  if (isUpcoming(date)) {
    upcomingBookings.push(booking);
    continue;
  }
}

sortByShowerTimeThenLuggage(todayBookings, bookingMetaMap);
sortByShowerTimeThenLuggage(insideBookings, bookingMetaMap);
sortByShowerTimeThenLuggage(tomorrowBookings, bookingMetaMap);
sortByShowerTimeThenLuggage(afterTomorrowBookings, bookingMetaMap);

  finishedBookings.sort((a, b) => {
    const aTime = a.check_out_time ? new Date(a.check_out_time).getTime() : 0;
    const bTime = b.check_out_time ? new Date(b.check_out_time).getTime() : 0;

    return bTime - aTime;
  });

  const upcomingTotal = upcomingBookings.reduce(
    (sum, booking) => sum + Number(booking.total_amount || 0),
    0
  );

function renderRevenueBar(bookingsList: BookingRow[], label: string) {
  if (!bookingsList.length) return null;

  const revenueBookings = bookingsList.filter(countsForRevenue);

  const total = revenueBookings.reduce(
    (sum, booking) => sum + Number(booking.total_amount || 0),
    0
  );

  const counts: Record<SourceKey, number> = {
    choose: 0,
    site: 0,
    viator: 0,
    walkin: 0,
    turismo: 0,
    hector: 0,
    pilar: 0,
    melia: 0,
    other_host: 0,
    other: 0,
  };

  const revenue: Record<SourceKey, number> = {
    choose: 0,
    site: 0,
    viator: 0,
    walkin: 0,
    turismo: 0,
    hector: 0,
    pilar: 0,
    melia: 0,
    other_host: 0,
    other: 0,
  };

  for (const booking of revenueBookings) {
    const source = (booking.source ?? "choose") as SourceKey;
    const amount = Number(booking.total_amount || 0);

    if (source in counts) {
      counts[source]++;
      revenue[source] += amount;
    }
  }

  return (
    <section className="rounded-xl border px-3 py-2">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
          <span className="mr-1 font-semibold text-gray-700">{label}</span>

          {sourceKeys
            .filter((key) => counts[key] > 0 || revenue[key] > 0)
            .map((key) => {
              const colorClass =
                key === "choose"
                  ? "bg-zinc-100 text-zinc-800"
                  : key === "site"
                  ? "bg-pink-100 text-pink-800"
                  : key === "viator"
                  ? "bg-green-100 text-green-800"
                  : key === "walkin"
                  ? "bg-orange-100 text-orange-800"
                  : key === "turismo"
                  ? "bg-sky-100 text-sky-800"
                  : key === "hector" ||
                    key === "pilar" ||
                    key === "melia" ||
                    key === "other_host"
                  ? "bg-yellow-100 text-yellow-800"
                  : "bg-purple-100 text-purple-800";

              return (
                <span
                  key={key}
                  className={`rounded-full px-2 py-0.5 ${colorClass}`}
                >
                  {key}: {counts[key]} · {formatCurrency(revenue[key], "EUR")}
                </span>
              );
            })}
        </div>

        <div className="shrink-0 text-xs font-semibold text-gray-900 lg:text-right">
          {revenueBookings.length} · {formatCurrency(total, "EUR")}
        </div>
      </div>
    </section>
  );
}

function renderTodayResultsBar() {
  return (
    <section className="rounded-xl border px-3 py-2">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="mr-1 font-semibold text-gray-700">
              Today by source
            </span>

            {sourceKeys
              .filter(
                (key) =>
                  sourceTodayCounts[key] > 0 || sourceTodayRevenue[key] > 0
              )
              .map((key) => {
                const colorClass =
                  key === "choose"
                    ? "bg-zinc-100 text-zinc-800"
                    : key === "site"
                    ? "bg-pink-100 text-pink-800"
                    : key === "viator"
                    ? "bg-green-100 text-green-800"
                    : key === "walkin"
                    ? "bg-orange-100 text-orange-800"
                    : key === "turismo"
                    ? "bg-sky-100 text-sky-800"
                    : key === "hector" ||
                      key === "pilar" ||
                      key === "melia" ||
                      key === "other_host"
                    ? "bg-yellow-100 text-yellow-800"
                    : "bg-purple-100 text-purple-800";

                return (
                  <span
                    key={key}
                    className={`rounded-full px-2 py-0.5 ${colorClass}`}
                  >
                    {key}: {sourceTodayCounts[key]} ·{" "}
                    {formatCurrency(sourceTodayRevenue[key], "EUR")}
                  </span>
                );
              })}
          </div>
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-xs lg:justify-end">
            <span className="mr-1 font-semibold text-gray-700">
              Payments
            </span>

            {paymentKeys
              .filter(
                (key) =>
                  paymentTodayCounts[key] > 0 || paymentTodayRevenue[key] > 0
              )
              .map((key) => {
                const colorClass =
  key === "unpaid"
    ? "bg-red-100 text-red-800"
    : key === "card"
    ? "bg-blue-100 text-blue-800"
    : key === "cash"
    ? "bg-amber-100 text-amber-800"
    : key === "revolut"
    ? "bg-gray-950 text-white"
    : "bg-green-100 text-green-800";

                return (
                  <span
                    key={key}
                    className={`rounded-full px-2 py-0.5 ${colorClass}`}
                  >
                    {key}: {paymentTodayCounts[key]} ·{" "}
                    {formatCurrency(paymentTodayRevenue[key], "EUR")}
                  </span>
                );
              })}
          </div>
        </div>
      </div>
    </section>
  );
}

  return (

 <main className="mx-auto max-w-7xl space-y-6 p-6">
          <AdminAutoRefresh intervalMs={60000} />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
  <div>
    <h1 className="text-2xl font-bold">Admin · Reservas</h1>
    <p className="text-sm text-gray-500">Sessão: {profile.email}</p>
  </div>

  <div className="w-full lg:w-auto">
    <div className="flex flex-wrap items-center gap-3">
  <Link
    href="/desk"
    className="inline-flex h-11 items-center justify-center rounded-xl border border-gray-300 bg-white px-5 text-sm font-semibold text-gray-900 shadow-sm hover:bg-gray-50"
  >
    Desk
  </Link>

  <Link
    href="/admin/shower-blocks"
    className="inline-flex h-11 items-center justify-center rounded-xl border border-gray-300 bg-white px-5 text-sm font-semibold text-gray-900 shadow-sm hover:bg-gray-50"
  >
    Shw block
  </Link>

  <Link
    href="/admin/history"
    className="inline-flex h-11 items-center justify-center rounded-xl border border-gray-300 bg-white px-5 text-sm font-semibold text-gray-900 shadow-sm hover:bg-gray-50"
  >
    Histórico
  </Link>

  <Link
    href="/admin/booking-invoices"
    className="inline-flex h-11 items-center justify-center rounded-xl border border-blue-300 bg-blue-50 px-5 text-sm font-semibold text-blue-900 shadow-sm hover:bg-blue-100"
  >
    Booking Invoices
  </Link>

</div>
    </div>
  </div>

      {codeFilter && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          Showing booking: <strong>{codeFilter}</strong>
          <Link href="/admin" className="ml-3 underline">
            Clear filter
          </Link>
        </div>
      )}

      <section className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border px-4 py-3">
          <div className="text-xs text-gray-500">Bags</div>
          <div className="text-xl font-bold">{bagsToday}</div>
        </div>

        <div className="rounded-xl border px-4 py-3">
          <div className="text-xs text-gray-500">Showers</div>
          <div className="text-xl font-bold">{showersToday}</div>
        </div>

        <div className="rounded-xl border px-4 py-3">
          <div className="text-xs text-gray-500">Combos</div>
          <div className="text-xl font-bold">{combosToday}</div>
        </div>

        <div className="rounded-xl border px-4 py-3 bg-green-50">
          <div className="text-xs text-gray-500">Revenue today</div>
          <div className="text-xl font-bold">
            {formatCurrency(revenueToday, "EUR")}
          </div>
        </div>
      </section>

      <section className="rounded-xl border px-3 py-2">
  <div className="flex flex-wrap items-center gap-1.5 text-xs">
    <span className="mr-1 font-semibold text-gray-700">Cities</span>

    {citiesTodayList.length ? (
      citiesTodayList.map(([city, count]) => (
        <span
          key={city}
          className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-700"
        >
          {city}: {count}
        </span>
      ))
    ) : (
      <span className="text-gray-500">No cities yet today.</span>
    )}
  </div>
</section>

            {renderSectionTable({
  title: "Today",
  bookings: todayBookings,
  bookingMetaMap,
  codeFilter,
  topContent: renderTodayResultsBar(),
})}

      {renderSectionTable({
        title: "Inside",
        bookings: insideBookings,
        bookingMetaMap,
        codeFilter,
      })}

      {renderSectionTable({
        title: "Finished",
        bookings: finishedBookings,
        bookingMetaMap,
        codeFilter,
      })}

      {renderSectionTable({
  title: "Tomorrow",
  bookings: tomorrowBookings,
  bookingMetaMap,
  codeFilter,
  topContent: renderRevenueBar(tomorrowBookings, "Results by source tomorrow"),
showColumnTotals: true,
})}

{renderSectionTable({
  title: "After tomorrow",
  bookings: afterTomorrowBookings,
  bookingMetaMap,
  codeFilter,
  topContent: renderRevenueBar(
    afterTomorrowBookings,
    "Results by source after tomorrow"
  ),
showColumnTotals: true,
})}

{upcomingBookings.length > 0 && <div className="border-t pt-3" />}

{renderSectionTable({
  title: "Upcoming",
  bookings: upcomingBookings,
  bookingMetaMap,
  codeFilter,
  topContent: renderRevenueBar(upcomingBookings, "Results by source upcoming"),
showColumnTotals: true,
})}

<section className="mt-8 flex flex-col items-center gap-3">
  <div className="flex flex-wrap items-center justify-center gap-3">
    <Link
      href="/admin/situation-room"
      className="inline-flex h-11 items-center justify-center rounded-xl border border-amber-300 bg-amber-50 px-5 text-sm font-semibold text-amber-950 shadow-sm hover:bg-amber-100"
    >
      Situation Room
    </Link>
    <CompanyDetails />
    <Link href="/desk/agenda?from=admin" className="inline-flex h-11 items-center justify-center rounded-xl border border-gray-300 bg-white px-5 text-sm font-semibold text-gray-900 shadow-sm hover:bg-gray-50">Agenda</Link>
    <Link
      href="/admin/partners"
      className="inline-flex h-11 items-center justify-center rounded-xl border border-gray-300 bg-white px-5 text-sm font-semibold text-gray-900 shadow-sm hover:bg-gray-50"
    >
      Partners · Promo codes
    </Link>
  </div>
  <div className="[&_button]:h-11 [&_button]:rounded-xl [&_button]:border [&_button]:border-gray-300 [&_button]:bg-white [&_button]:px-5 [&_button]:text-sm [&_button]:font-semibold [&_button]:text-gray-900 [&_button]:shadow-sm [&_button:hover]:bg-gray-50">
    <LogoutButton />
  </div>
</section>

</main>
  );
}
