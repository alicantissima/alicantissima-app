"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const categories = {
  off: { label: "Alicia · Days off", color: "bg-orange-100 text-orange-900", dot: "bg-orange-500" },
  event: { label: "City events", color: "bg-blue-100 text-blue-900", dot: "bg-blue-500" },
  marina: { label: "Marina & Beach", color: "bg-teal-100 text-teal-900", dot: "bg-teal-500" },
  sun: { label: "Sun & Balcony", color: "bg-emerald-100 text-emerald-900", dot: "bg-emerald-500" },
  porreira: { label: "Porreira", color: "bg-violet-100 text-violet-900", dot: "bg-violet-500" },
} as const;
type Kind = keyof typeof categories;
type Entry = { id: string; start_day: string; end_day: string; kind: Kind; title: string };
const kinds: Kind[] = ["off", "event", "marina", "sun", "porreira"];
const editableKinds = ["event", "marina", "sun", "porreira"] as const;
const button = "rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-900 hover:bg-gray-50 disabled:opacity-50";
const dateInput = "w-full rounded-xl border border-gray-300 bg-white p-2 text-sm text-gray-900";

function dateOf(date: string) { return new Date(date + "T00:00:00Z"); }
function iso(date: Date) { return date.toISOString().slice(0, 10); }
function shiftMonth(month: string, delta: number) {
  const date = dateOf(month + "-01");
  date.setUTCMonth(date.getUTCMonth() + delta);
  return iso(date).slice(0, 7);
}
function formatDate(day: string) {
  return dateOf(day).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}

export default function AgendaCalendar({ today }: { today: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState(today);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loadedMonth, setLoadedMonth] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<Exclude<Kind, "off">>("event");
  const [title, setTitle] = useState("");
  const [end, setEnd] = useState(today);
  const [adding, setAdding] = useState(false);
  const first = month + "-01";
  const next = shiftMonth(month, 1) + "-01";
  const last = new Date(dateOf(next).getTime() - 86400000);
  const days = Array.from({ length: last.getUTCDate() }, (_, i) => month + "-" + String(i + 1).padStart(2, "0"));
  const offset = (dateOf(first).getUTCDay() + 6) % 7;
  const ready = loadedMonth === month && !loading;

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError("");
      const { data, error: failure } = await supabase.from("team_agenda")
        .select("id,start_day,end_day,kind,title")
        .lt("start_day", next).gte("end_day", first).order("start_day").order("title");
      if (!active) return;
      if (failure) {
        setEntries([]);
        setLoadedMonth("");
        setError("Could not load the agenda. Please retry.");
      } else {
        setEntries((data ?? []) as Entry[]);
        setLoadedMonth(month);
      }
      setLoading(false);
    }
    void load();
    return () => { active = false; };
  }, [supabase, first, next, month, revision]);

  function selectDay(day: string) {
    setSelected(day);
    setEnd(day);
    setAdding(false);
    setTitle("");
  }

  function goMonth(target: string) {
    setMonth(target);
    if (target !== month) setLoadedMonth("");
    selectDay(target === today.slice(0, 7) ? today : target + "-01");
  }

  const items = (day: string) => ready ? entries.filter(entry => entry.start_day <= day && entry.end_day >= day) : [];
  const selectedItems = items(selected);
  const off = selectedItems.find(entry => entry.kind === "off");
  const offCount = ready ? entries.filter(entry => entry.kind === "off").length : 0;

  async function remove(entry: Entry, confirmDelete = true) {
    if (confirmDelete && !window.confirm("Remove " + entry.title + " from the agenda?")) return;
    setSaving(true);
    setError("");
    try {
      const { data, error: failure } = await supabase.from("team_agenda").delete().eq("id", entry.id).select("id");
      if (failure || !data?.length) throw new Error("Delete failed");
      setEntries(previous => previous.filter(item => item.id !== entry.id));
    } catch { setError("Could not remove this entry. Please try again."); }
    finally { setSaving(false); }
  }

  async function add(entry: Omit<Entry, "id">) {
    setSaving(true);
    setError("");
    try {
      const { data, error: failure } = await supabase.from("team_agenda").insert(entry)
        .select("id,start_day,end_day,kind,title").single();
      if (failure || !data) throw new Error("Save failed");
      setEntries(previous => [...previous, data as Entry]);
      setAdding(false);
      setTitle("");
    } catch { setError("Could not save this entry. Refresh and retry."); }
    finally { setSaving(false); }
  }

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-3 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <button type="button" className={button} aria-label="Previous month" disabled={saving} onClick={() => goMonth(shiftMonth(month, -1))}>←</button>
          <div className="text-center">
            <h2 className="text-xl font-bold">{dateOf(first).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}</h2>
            <p className="text-xs text-gray-600">{ready ? offCount + " days off · Alicia" : "Loading agenda…"}</p>
          </div>
          <button type="button" className={button} aria-label="Next month" disabled={saving} onClick={() => goMonth(shiftMonth(month, 1))}>→</button>
        </div>
        <div className="flex justify-center gap-2">
          <button type="button" className={button} disabled={saving} onClick={() => goMonth(today.slice(0, 7))}>Today</button>
          <button type="button" className={button} disabled={saving || loading} onClick={() => setRevision(value => value + 1)}>Refresh</button>
        </div>
        <div className="grid grid-cols-7 gap-1 sm:gap-2">
          {["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(day => <div key={day} className="text-center text-xs font-medium text-gray-500">{day}</div>)}
          {Array.from({ length: offset }, (_, i) => <div key={"empty"+i} />)}
          {days.map(day => {
            const dayItems = items(day);
            const isOff = dayItems.some(entry => entry.kind === "off");
            const markers = editableKinds.filter(category => dayItems.some(entry => entry.kind === category));
            return (
              <button key={day} type="button" aria-pressed={selected === day} aria-label={formatDate(day) + (isOff ? ", Alicia day off" : "")}
                disabled={saving} onClick={() => selectDay(day)}
                className={"flex min-h-12 flex-col items-center justify-center gap-1 rounded-lg border text-sm font-semibold sm:min-h-16 " + (isOff ? "bg-orange-400 text-orange-950 border-orange-400" : "bg-lime-50 text-gray-900 border-lime-100") + (selected === day ? " ring-2 ring-gray-900 ring-inset" : "") + (day === today ? " underline" : "")}>
                {Number(day.slice(-2))}
                <span className="flex min-h-2 gap-0.5">
                  {markers.map(marker => <span key={marker} className={"h-1.5 w-1.5 rounded-full " + categories[marker].dot} />)}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-2 text-xs text-gray-700">
          {kinds.map(category => <span key={category} className="flex items-center gap-1.5"><span className={"h-2.5 w-2.5 rounded-full " + categories[category].dot}/>{categories[category].label}</span>)}
        </div>
      </section>

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5">
        <h2 className="text-xl font-bold">{formatDate(selected)}</h2>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-gray-50 p-3">
          <div><p className="font-semibold">Alicia</p><p className="text-sm text-gray-600">{off ? "Day off" : ready ? "No day off marked" : "Loading…"}</p></div>
          <button type="button" disabled={!ready || saving} className={off ? button : "rounded-xl bg-orange-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"} onClick={() => off ? void remove(off, false) : void add({kind:"off", title:"Alicia", start_day:selected, end_day:selected})}>
            {off ? "Remove day off" : "Mark day off"}
          </button>
        </div>
        {selectedItems.filter(entry => entry.kind !== "off").map(entry => (
          <div key={entry.id} className={"flex items-center justify-between gap-3 rounded-xl p-3 " + categories[entry.kind].color}>
            <div className="min-w-0"><p className="text-xs font-medium">{categories[entry.kind].label}</p><p className="break-words font-semibold">{entry.title}</p><p className="text-xs">{entry.start_day} — {entry.end_day}</p>{entry.kind !== "event" && <p className="text-xs">{selected === entry.start_day ? "Check-in" : selected === entry.end_day ? "Check-out" : "Stay"}</p>}</div>
            <button type="button" className={button} disabled={saving} onClick={() => void remove(entry)}>Remove</button>
          </div>
        ))}
        <button type="button" className={button} disabled={!ready || saving} onClick={() => setAdding(value => !value)}>{adding ? "Cancel" : "+ Add event or stay"}</button>
        {adding && <form className="space-y-3 rounded-xl border p-3" onSubmit={event => {
          event.preventDefault();
          if (!title.trim() || end < selected) return;
          void add({title:title.trim(),kind,start_day:selected,end_day:end});
        }}>
          <label className="block space-y-1 text-sm font-medium">Category<select className={dateInput} value={kind} onChange={event => setKind(event.target.value as Exclude<Kind,"off">)}>{editableKinds.map(category => <option value={category} key={category}>{categories[category].label}</option>)}</select></label>
          <label className="block space-y-1 text-sm font-medium">{kind === "event" ? "Event" : "Guest / stay reference"}<input className={dateInput} required maxLength={200} value={title} onChange={event => setTitle(event.target.value)} placeholder={kind === "event" ? "Event name" : "Guest or booking reference"} /></label>
          <label className="block space-y-1 text-sm font-medium">{kind === "event" ? "Last day" : "Check-out date"}<input className={dateInput} type="date" required min={selected} max={iso(new Date(dateOf(selected).getTime()+366*86400000))} value={end} onChange={event => setEnd(event.target.value)} /></label>
          <button type="submit" disabled={saving || !title.trim()} className="w-full rounded-xl bg-gray-900 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">Save</button>
        </form>}
      </section>

      <section className="hidden overflow-x-auto rounded-2xl border border-gray-200 bg-white p-4 md:block">
        <h2 className="pb-3 text-lg font-bold">Month overview</h2>
        <table className="w-full table-fixed text-left text-xs">
          <thead><tr className="border-b"><th className="w-16 p-2">Date</th>{kinds.map(category => <th key={category} className="p-2">{categories[category].label}</th>)}</tr></thead>
          <tbody>{days.map(day => <tr key={day} className="border-b last:border-0"><td className="p-2"><button type="button" onClick={() => selectDay(day)} className="font-medium underline">{dateOf(day).toLocaleDateString("en-GB",{ weekday:"short",day:"numeric",timeZone:"UTC" })}</button></td>{kinds.map(category => <td key={category} className="p-1">{items(day).filter(entry => entry.kind === category).map(entry => <div key={entry.id} className={"mb-1 rounded p-1 break-words " + categories[category].color}>{entry.kind === "off" ? "Day off" : entry.title}</div>)}</td>)}</tr>)}</tbody>
        </table>
      </section>
    </div>
  );
}
