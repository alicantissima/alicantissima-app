import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AgendaCalendar from "./AgendaCalendar";

export const dynamic = "force-dynamic";

export default async function AgendaPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: membership } = await supabase.from("agenda_members")
    .select("user_id").eq("user_id", user.id).maybeSingle();
  if (!membership) redirect("/desk");
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  const params = await searchParams;
  const back = params.from === "admin" && profile?.role === "admin" ? "/admin" : "/desk";
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const today = ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");

  return (
    <main className="mx-auto max-w-5xl space-y-5 p-4 md:p-6">
      <Link href={back} className="text-sm underline">← Back to {back === "/admin" ? "Admin" : "Desk"}</Link>
      <h1 className="text-3xl font-bold">Agenda</h1>
      <AgendaCalendar today={today} />
    </main>
  );
}
