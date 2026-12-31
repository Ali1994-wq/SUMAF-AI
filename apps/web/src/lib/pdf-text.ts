const PDFJS_VERSION = "6.5.438";
const TESSERACT_VERSION = "6.0.1";
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_PDF_PAGES = 20;
const MAX_OCR_PAGES = 5;
const MAX_EXTRACTED_CHARS = 18000;
const MAX_OCR_IMAGE_SIDE = 1800;

export type OcrProgress = {
  stage: "loading" | "recognizing";
  progress: number;
  page?: number;
  totalPages?: number;
};
type ProgressHandler = (progress: OcrProgress) => void;
type PdfJsPage = {
  getTextContent: () => Promise<{ items: Array<{ str?: string; hasEOL?: boolean }> }>;
  getViewport: (options: { scale: number }) => { width: number; height: number };
  render: (options: { canvasContext: CanvasRenderingContext2D; viewport: unknown }) => { promise: Promise<void> };
};
type PdfJsDocument = {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfJsPage>;
  destroy: () => Promise<void>;
};
type PdfJsLoadingTask = {
  promise: Promise<PdfJsDocument>;
  destroy: () => Promise<void>;
};
type PdfJsModule = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (options: Record<string, unknown>) => PdfJsLoadingTask;
};
type TesseractWorker = {
  recognize: (image: File | HTMLCanvasElement) => Promise<{ data: { text: string; confidence: number } }>;
  terminate: () => Promise<void>;
};
type TesseractModule = {
  createWorker: (languages: string, oem: number, options: Record<string, unknown>) => Promise<TesseractWorker>;
};
let pdfJsPromise: Promise<PdfJsModule> | null = null;

async function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = (async () => {
      const base = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/`;
      const pdfjs = (await import(/* @vite-ignore */ (base + "pdf.mjs"))) as PdfJsModule;
      pdfjs.GlobalWorkerOptions.workerSrc = base + "pdf.worker.mjs";
      return pdfjs;
    })().catch((error) => {
      pdfJsPromise = null;
      throw error;
    });
  }
  return pdfJsPromise;
}

async function createOcrWorker(onProgress?: ProgressHandler): Promise<TesseractWorker> {
  const base = `https://cdn.jsdelivr.net/npm/tesseract.js@${TESSERACT_VERSION}/`;
  const tesseract = (await import(/* @vite-ignore */ (base + "+esm"))) as TesseractModule;
  return tesseract.createWorker("ara+eng", 1, {
    workerPath: base + "dist/worker.min.js",
    corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0",
    langPath: "https://tessdata.projectnaptha.com/4.0.0",
    logger: (event: { status?: string; progress?: number }) => {
      onProgress?.({
        stage: /recogniz/i.test(event.status || "") ? "recognizing" : "loading",
        progress: Math.max(0, Math.min(1, event.progress || 0)),
      });
    },
  });
}

export async function extractImageText(file: File, onProgress?: ProgressHandler): Promise<string> {
  if (file.size === 0) throw new Error("ملف الصورة فارغ.");
  if (file.size > MAX_PDF_BYTES) throw new Error("حجم الصورة يتجاوز 5MB.");
  const worker = await createOcrWorker(onProgress);
  try {
    const result = await worker.recognize(file);
    const text = result.data.text.trim();
    return result.data.confidence >= 25 && text.length > 2 ? text.slice(0, MAX_EXTRACTED_CHARS) : "";
  } finally {
    await worker.terminate().catch(() => undefined);
  }
}

async function extractScannedPdfText(document: PdfJsDocument, onProgress?: ProgressHandler): Promise<string> {
  const totalPages = Math.min(document.numPages, MAX_OCR_PAGES);
  let currentPage = 1;
  const worker = await createOcrWorker((progress) => {
    onProgress?.({ ...progress, page: currentPage, totalPages });
  });
  const canvas = window.document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    await worker.terminate().catch(() => undefined);
    throw new Error("تعذر تهيئة مساحة OCR داخل المتصفح.");
  }
  const extracted: string[] = [];
  let totalChars = 0;
  try {
    for (currentPage = 1; currentPage <= totalPages; currentPage += 1) {
      onProgress?.({ stage: "recognizing", progress: (currentPage - 1) / totalPages, page: currentPage, totalPages });
      const page = await document.getPage(currentPage);
      const initialViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(1.6, MAX_OCR_IMAGE_SIDE / Math.max(initialViewport.width, initialViewport.height));
      const viewport = page.getViewport({ scale });
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      await page.render({ canvasContext: context, viewport }).promise;
      const result = await worker.recognize(canvas);
      const text = result.data.text.trim();
      if (text && result.data.confidence >= 20) {
        const remaining = MAX_EXTRACTED_CHARS - totalChars;
        if (remaining <= 0) break;
        const clipped = text.slice(0, remaining);
        extracted.push(`[OCR Page ${currentPage}]\n${clipped}`);
        totalChars += clipped.length;
      }
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    await worker.terminate().catch(() => undefined);
  }
  if (document.numPages > MAX_OCR_PAGES) {
    extracted.push(`[تمت معالجة أول ${MAX_OCR_PAGES} صفحات فقط عبر OCR لتقليل استهلاك موارد الجهاز.]`);
  }
  return extracted.join("\n\n").trim();
}

export async function extractPdfText(file: File, onProgress?: ProgressHandler): Promise<string> {
  if (file.size === 0) throw new Error("ملف PDF فارغ.");
  if (file.size > MAX_PDF_BYTES) throw new Error("حجم ملف PDF يتجاوز 5MB.");
  const signature = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  if (new TextDecoder().decode(signature) !== "%PDF-") throw new Error("الملف لا يحمل توقيع PDF صالحاً.");
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({
    data: await file.arrayBuffer(),
    isEvalSupported: false,
    disableAutoFetch: true,
    disableStream: true,
  });
  try {
    const document = await task.promise;
    if (document.numPages > MAX_PDF_PAGES) throw new Error(`ملف PDF يتجاوز الحد المسموح: ${MAX_PDF_PAGES} صفحة.`);
    const pages: string[] = [];
    let totalChars = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items.map((item) => item.str || "").filter(Boolean).join(" ");
      if (text) {
        const remaining = MAX_EXTRACTED_CHARS - totalChars;
        if (remaining <= 0) break;
        const clipped = text.slice(0, remaining);
        pages.push(`[Page ${pageNumber}]\n${clipped}`);
        totalChars += clipped.length;
      }
    }
    const extracted = pages.join("\n\n").trim();
    if (extracted) {
      return totalChars >= MAX_EXTRACTED_CHARS ? extracted + "\n[تم اختصار النص عند حد الاستخراج الآمن.]" : extracted;
    }
    onProgress?.({ stage: "loading", progress: 0 });
    const ocrText = await extractScannedPdfText(document, onProgress);
    if (!ocrText) throw new Error("لم يُعثر على نص واضح داخل PDF. تحقق من جودة المسح الضوئي أو وضوح الصفحات.");
    return ocrText;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/password|encrypted/i.test(message)) throw new Error("ملفات PDF المحمية بكلمة مرور غير مدعومة حالياً.");
    throw error;
  } finally {
    // PDF.js owns the worker and document lifecycle through the loading task.
    // Destroying the resolved document is not a public PDF.js API and can throw
    // after OCR has completed, turning a successful extraction into a failure.
    await task.destroy().catch(() => undefined);
  }
}
