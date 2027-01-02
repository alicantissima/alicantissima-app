"use client";

import { useId, useRef, useState } from "react";

const fields = [
  { label: "Company name", value: "ALICANTISSIMA, S.R.L." },
  { label: "NIF", value: "B13797089" },
  { label: "Address", value: "Calle San Fernando, 17" },
  { label: "Floor / Door", value: "Entreplanta, derecha" },
  { label: "Postal code", value: "03002" },
  { label: "City", value: "Alicante" },
  { label: "Country", value: "España" },
  { label: "Email", value: "info@alicantissima.es" },
] as const;

const allDetails = [
  fields[0].value,
  "NIF: " + fields[1].value,
  fields[2].value,
  fields[3].value,
  fields[4].value + " " + fields[5].value + ", " + fields[6].value,
  fields[7].value,
].join("\n");

export default function CompanyDetails() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [copied, setCopied] = useState("");
  const [fallback, setFallback] = useState("");

  async function copy(label: string, value: string) {
    setCopied("");
    setFallback("");
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
    } catch {
      // Allow manual copying if the browser blocks clipboard access.
      setFallback(value);
    }
  }

  return (
    <>
      <button
        type="button"
        className="inline-flex h-11 items-center justify-center rounded-xl border border-gray-300 bg-white px-5 text-sm font-semibold text-gray-900 shadow-sm hover:bg-gray-50"
        onClick={() => {
          setCopied("");
          setFallback("");
          dialogRef.current?.showModal();
        }}
      >
        Company Details
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border border-gray-200 bg-white p-5 text-gray-900 shadow-xl backdrop:bg-black/40"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-xl font-bold">Company Details</h2>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium hover:bg-gray-50"
          >
            Close
          </button>
        </div>

        <dl className="divide-y divide-gray-200">
          {fields.map(({ label, value }) => (
            <div key={label} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <dt className="text-xs text-gray-500">{label}</dt>
                <dd className="select-text break-words font-semibold">{value}</dd>
              </div>
              <button
                type="button"
                aria-label={"Copy " + label}
                onClick={() => void copy(label, value)}
                className="shrink-0 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium hover:bg-gray-50"
              >
                {copied === label ? "Copied!" : "Copy"}
              </button>
            </div>
          ))}
        </dl>

        <button
          type="button"
          className="mt-4 w-full rounded-xl bg-gray-900 px-4 py-3 text-sm font-semibold text-white hover:bg-gray-700"
          onClick={() => void copy("All company details", allDetails)}
        >
          {copied === "All company details" ? "Copied!" : "Copy all company details"}
        </button>
        <p role="status" className="mt-2 text-sm text-gray-600">
          {copied ? copied + " copied to clipboard." : fallback ? "Automatic copy unavailable. Select and copy the text below." : ""}
        </p>
        {fallback && (
          <textarea
            aria-label="Text to copy"
            readOnly
            value={fallback}
            onFocus={(event) => event.currentTarget.select()}
            className="mt-2 w-full rounded-lg border border-gray-300 p-2 text-sm"
            rows={Math.min(6, fallback.split("\n").length + 1)}
          />
        )}
      </dialog>
    </>
  );
}
