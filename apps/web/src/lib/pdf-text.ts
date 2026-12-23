const PDFJS_VERSION = "4.10.38";
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_PDF_PAGES = 20;
const MAX_EXTRACTED_CHARS = 18000;

type PdfJsPage = {
  getTextContent: () => Promise<{ items: Array<{ str?: string; hasEOL?: boolean }> }>;
};
type PdfJsDocument = {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfJsPage>;
  destroy: () => Promise<void>;
};
type PdfJsModule = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (options: Record<string, unknown>) => {
    promise: Promise<PdfJsDocument>;
  };
};

let pdfJsPromise: Promise<PdfJsModule> | null = null;

async function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = (async () => {
      const base = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/`;
      const moduleUrl = base + "pdf.min.mjs";
      const pdfjs = (await import(/* @vite-ignore */ moduleUrl)) as PdfJsModule;
      pdfjs.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.mjs";
      return pdfjs;
    })().catch((error) => {
      pdfJsPromise = null;
      throw error;
    });
  }
  return pdfJsPromise;
}

export async function extractPdfText(file: File): Promise<string> {
  if (file.size === 0) throw new Error("ملف PDF فارغ.");
  if (file.size > MAX_PDF_BYTES) throw new Error("حجم ملف PDF يتجاوز 5MB.");
  const signature = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  if (new TextDecoder().decode(signature) !== "%PDF-") {
    throw new Error("الملف لا يحمل توقيع PDF صالحاً.");
  }

  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({
    data: await file.arrayBuffer(),
    isEvalSupported: false,
    disableAutoFetch: true,
    disableStream: true,
  });
  let document: PdfJsDocument | null = null;
  try {
    document = await task.promise;
    if (document.numPages > MAX_PDF_PAGES) {
      throw new Error(`ملف PDF يتجاوز الحد المسموح: ${MAX_PDF_PAGES} صفحة.`);
    }
    const pages: string[] = [];
    let totalChars = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => item.str || "")
        .filter(Boolean)
        .join(" ");
      if (text) {
        const remaining = MAX_EXTRACTED_CHARS - totalChars;
        if (remaining <= 0) break;
        const clipped = text.slice(0, remaining);
        pages.push(`[Page ${pageNumber}]\n${clipped}`);
        totalChars += clipped.length;
      }
    }
    const extracted = pages.join("\n\n").trim();
    if (!extracted) {
      throw new Error("لم يُعثر على نص قابل للاستخراج. قد يكون PDF ممسوحاً ضوئياً؛ OCR غير مدعوم حالياً.");
    }
    if (totalChars >= MAX_EXTRACTED_CHARS) {
      return extracted + "\n[تم اختصار النص عند حد الاستخراج الآمن.]";
    }
    return extracted;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/password|encrypted/i.test(message)) {
      throw new Error("ملفات PDF المحمية بكلمة مرور غير مدعومة حالياً.");
    }
    throw error;
  } finally {
    if (document) await document.destroy().catch(() => undefined);
  }
}
