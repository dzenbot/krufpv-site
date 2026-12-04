// Read certificates locally; only the extracted fields enter the preview store.
const PDF_MODULE = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs";
const PDF_WORKER = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
const OCR_SCRIPT = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
let ocrLibrary;

export function parseCertificate(text) {
  const normalized = text.replace(/\s+/g, " ");
  const account = normalized.match(/\bTC\s*([0-9]{8,12})\b/i);
  const number = normalized.match(/\bPC\s*([0-9]{8,12})\b/i);
  const type = normalized.match(/\b(Basic|Advanced|Level\s*1\s*Complex)\s+Operations\b/i);
  const issued = normalized.match(/Issued\s+on\s+([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/i);
  const months = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december"
  ];
  const month = issued ? months.indexOf(issued[1].toLowerCase()) : -1;
  const issueDate =
    month >= 0
      ? `${issued[3]}-${String(month + 1).padStart(2, "0")}-${issued[2].padStart(2, "0")}`
      : "";
  if (!/Pilot\s+certificate/i.test(normalized) || !account || !type || !issueDate) {
    throw new Error(
      "We couldn’t read all certificate details. Upload a clearer English-language certificate PDF or image."
    );
  }
  const date = new Date(`${issueDate}T12:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== issueDate) {
    throw new Error("The certificate issue date could not be read. Please upload a clearer copy.");
  }
  return {
    name: "Pilot certificate — Remotely Piloted Aircraft (RPA)",
    type: `${type[1][0].toUpperCase()}${type[1].slice(1).toLowerCase()} Operations`,
    issueDate,
    accountNumber: `TC${account[1]}`,
    certificateNumber: number ? `PC${number[1]}` : ""
  };
}

async function recognize(image) {
  ocrLibrary ||= new Promise((resolve, reject) => {
    if (window.Tesseract) return resolve(window.Tesseract);
    const script = document.createElement("script");
    script.src = OCR_SCRIPT;
    script.onload = () => resolve(window.Tesseract);
    script.onerror = () => {
      ocrLibrary = null;
      reject(
        new Error("Unable to load document recognition. Check your connection and try again.")
      );
    };
    document.head.append(script);
  });
  const library = await ocrLibrary;
  const worker = await library.createWorker("eng");
  try {
    const result = await worker.recognize(image);
    return result.data.text;
  } finally {
    await worker.terminate();
  }
}

export async function readCertificate(file) {
  if (file.size > 10 * 1024 * 1024) throw new Error("Choose a PDF or image smaller than 10 MB.");
  const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (!pdf && !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Choose a PDF, JPG, PNG or WebP certificate.");
  }
  if (!pdf) return parseCertificate(await recognize(file));
  const library = await import(PDF_MODULE);
  library.GlobalWorkerOptions.workerSrc = PDF_WORKER;
  const document = await library.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false
  }).promise;
  try {
    // The English certificate is normally on the first page, with French below it.
    const page = await document.getPage(1);
    const content = await page.getTextContent();
    try {
      return parseCertificate(content.items.map((item) => item.str).join(" "));
    } catch {
      const viewport = page.getViewport({ scale: 2 });
      if (viewport.width * viewport.height > 20000000)
        throw new Error("This PDF page is too large. Please upload a smaller copy.");
      const canvas = window.document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
      return parseCertificate(await recognize(canvas));
    }
  } finally {
    await document.destroy();
  }
}
