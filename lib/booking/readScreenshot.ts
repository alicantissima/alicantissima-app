import { createWorker, PSM } from "tesseract.js";

export async function readBookingScreenshot(file: File) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 12 * 1024 * 1024) throw new Error("Choose a PNG, JPEG or WebP under 12 MB.");
  const worker = await createWorker("eng");
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
    const { data } = await worker.recognize(file, {}, { blocks: true });
    const all = data.text;
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width * 2;
    canvas.height = Math.min(bitmap.height, Math.max(55, Math.round(bitmap.height * 0.1))) * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) { bitmap.close(); throw new Error("Cannot read image."); }
    ctx.drawImage(bitmap, 0, 0, bitmap.width * 2, bitmap.height * 2);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const v = (pixels.data[i] + pixels.data[i+1] + pixels.data[i+2]) / 3;
      const out = v > 150 ? 0 : 255;
      pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = out;
    }
    ctx.putImageData(pixels, 0, 0);
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const header = (await worker.recognize(canvas)).data.text;
    const combined = all + "\n" + header;
    const marina = /\b10501374\b|marina\s*(?:&|and)?\s*beach/i.test(combined);
    const sun = /\b17740832\b|sun\s*(?:&|and)?\s*balcony/i.test(combined);

    // Locate column starts from individual words, not merged OCR lines.
    const words = (data.blocks ?? []).flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(l => l.words)));
    const guestAnchor = words.find(w => /^guest$/i.test(w.text));
    const checkAnchor = words.find(w => /^check.?in$/i.test(w.text));
    const leftStart = checkAnchor ? Math.max(0, checkAnchor.bbox.x0 - 12) : 0;
    const split = guestAnchor ? Math.max(leftStart + 80, guestAnchor.bbox.x0 - 12) : Math.round(bitmap.width * 0.39);
    const top = Math.max(0, Math.min(guestAnchor?.bbox.y0 ?? bitmap.height * 0.3, checkAnchor?.bbox.y0 ?? bitmap.height * 0.3) - 25);
    async function readColumn(x: number, width: number) {
      const col = document.createElement("canvas");
      col.width = Math.max(1, Math.round(width * 2));
      col.height = Math.max(1, Math.round((bitmap.height - top) * 2));
      const context = col.getContext("2d");
      if (!context) throw new Error("Cannot read column.");
      context.drawImage(bitmap, x, top, width, bitmap.height - top, 0, 0, col.width, col.height);
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
      return (await worker.recognize(col)).data.text;
    }
    const left = await readColumn(leftStart, split - leftStart);
    const right = await readColumn(split, bitmap.width - split);
    bitmap.close();
    function field(source: string, label: RegExp, value: RegExp) {
      const rows = source.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      for (let i=0; i<rows.length; i++) {
        const match = rows[i].match(label);
        if (!match) continue;
        const inline = rows[i].slice((match.index ?? 0) + match[0].length).trim().match(value);
        if (inline) return inline[0];
        const next = rows[i+1]?.match(value);
        if (next) return next[0];
      }
      return "";
    }
    const datePattern = /\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{4}\b/i;
    function iso(value: string) {
      const m = value.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
      if (!m) return "";
      const month = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(m[2].toLowerCase())+1;
      return m[3]+"-"+String(month).padStart(2,"0")+"-"+m[1].padStart(2,"0");
    }
    const bookingNumber = field(right, /Booking number\s*:?/i, /\b\d{10}\b/);
    const rawGuestName = field(right, /Guest name\s*:?/i, /^[\p{L}][\p{L}\p{M} .’'-]+/u).replace(/\s+Genius\s*$/i,"").trim();
    const guestName = /^(check.?in|check.?out|guest name|received|booking number)$/i.test(rawGuestName) ? "" : rawGuestName;
    const checkIn = iso(field(left, /Check.in\s*:?/i,datePattern));
    const checkOut = iso(field(left, /Check.out\s*:?/i,datePattern));
    const total = field(left, /Total price\s*:?/i, /€\s*\d[\d,.]*/).replace(/€|\s/g,"").replace(/,(?=\d{3}(?:[.,]|$))/g,"").replace(",",".");
    const property = marina === sun ? "" as const : sun ? "sun" as const : "marina" as const;
    return { property, bookingNumber, guestName, checkIn, checkOut, total: /^\d+(?:\.\d{1,2})?$/.test(total) ? total : "" };
  } finally { await worker.terminate(); }
}
