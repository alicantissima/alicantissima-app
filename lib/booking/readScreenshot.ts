import { createWorker, PSM } from "tesseract.js";

export async function readBookingScreenshot(file: File) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 12 * 1024 * 1024) throw new Error("Choose a PNG, JPEG or WebP under 12 MB.");
  const worker = await createWorker("eng");
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
    const { data } = await worker.recognize(file, {}, { blocks: true });
    const lines = (data.blocks ?? []).flatMap(b => b.paragraphs.flatMap(p => p.lines)).map(l => ({ text: l.text.trim(), x: l.bbox.x0, y: l.bbox.y0, bottom: l.bbox.y1 }));
    const all = data.text;
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width * 2;
    canvas.height = Math.min(bitmap.height, Math.max(55, Math.round(bitmap.height * 0.1))) * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) { bitmap.close(); throw new Error("Cannot read image."); }
    ctx.drawImage(bitmap, 0, 0, bitmap.width * 2, bitmap.height * 2);
    bitmap.close();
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
    if (marina === sun) throw new Error("Cannot identify the property reliably. Include the blue Booking header or enter the details manually.");
    function field(label: RegExp, value: RegExp) {
      const anchors = lines.filter(l => label.test(l.text));
      for (const anchor of anchors) {
        const inline = anchor.text.replace(label, "").trim().match(value);
        if (inline) return inline[0];
        const candidates = lines.filter(l => l.y >= anchor.y + 3 && l.y <= anchor.bottom + 65 && Math.abs(l.x - anchor.x) < 70).sort((a,b) => a.y-b.y || Math.abs(a.x-anchor.x)-Math.abs(b.x-anchor.x));
        for (const candidate of candidates) {
          const match = candidate.text.match(value);
          if (match) return match[0];
        }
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
    const bookingNumber = field(/Booking number\s*:?/i, /\b\d{10}\b/);
    const guestName = field(/Guest name\s*:?/i, /^[\p{L}][\p{L}\p{M} .’'-]+/u).replace(/\s+Genius\s*$/i,"").trim();
    const checkIn = iso(field(/Check.in\s*:?/i,datePattern));
    const checkOut = iso(field(/Check.out\s*:?/i,datePattern));
    const total = field(/Total price\s*:?/i, /€\s*\d[\d,.]*/).replace(/€|\s/g,"").replace(/,(?=\d{3}(?:[.,]|$))/g,"").replace(",",".");
    if (!bookingNumber || !guestName || !checkIn || !checkOut || !total || !/^\d+(?:\.\d{1,2})?$/.test(total)) throw new Error("Some fields could not be read reliably. Try a clearer screenshot or enter them manually.");
    return { property: sun ? "sun" as const : "marina" as const, bookingNumber, guestName, checkIn, checkOut, total };
  } finally { await worker.terminate(); }
}
