import { useRef, useState } from "react";
import { Download, FilePlus2, FileText, RotateCw, Trash2, X } from "lucide-react";

async function loadPdfLib() {
  const library = await import("pdf-lib");
  return { PDFDocument: library.PDFDocument, degrees: library.degrees };
}
function downloadBytes(bytes: Uint8Array, filename: string) {
  const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = filename;
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
async function createArabicPdf(text: string): Promise<Uint8Array> {
  const { PDFDocument } = await loadPdfLib();
  const pdf = await PDFDocument.create();
  const pageWidth = 595.28, pageHeight = 841.89, margin = 44;
  const canvas = document.createElement("canvas"); canvas.width = 1240; canvas.height = 1754;
  const ctx = canvas.getContext("2d"); if (!ctx) throw new Error("تعذر تهيئة مساحة إنشاء PDF.");
  const scale = canvas.width / pageWidth;
  const fontSize = 23 * scale, lineHeight = 38 * scale;
  ctx.font = `500 ${fontSize}px Arial, sans-serif`;
  ctx.direction = "rtl";
  const maxWidth = canvas.width - margin * 2 * scale;
  const paragraphs = text.replace(/\r/g, "").split("\n");
  let lines: string[] = [];
  for (const paragraph of paragraphs) {
    if (!paragraph.trim()) { lines.push(""); continue; }
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? line + " " + word : word;
      if (ctx.measureText(candidate).width > maxWidth && line) { lines.push(line); line = word; }
      else line = candidate;
    }
    if (line) lines.push(line);
  }
  const linesPerPage = Math.floor((canvas.height - 2 * margin * scale) / lineHeight);
  const chunks: string[][] = [];
  for (let i = 0; i < lines.length; i += linesPerPage) chunks.push(lines.slice(i, i + linesPerPage));
  for (const chunk of chunks.length ? chunks : [[]]) {
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#111827"; ctx.font = `500 ${fontSize}px Arial, sans-serif`;
    ctx.direction = "rtl"; ctx.textAlign = "right"; ctx.textBaseline = "top";
    let y = margin * scale;
    for (const line of chunk) { if (line) ctx.fillText(line, canvas.width - margin * scale, y, maxWidth); y += lineHeight; }
    const png = await new Promise<Uint8Array>((resolve, reject) => canvas.toBlob(async (blob) => {
      if (!blob) { reject(new Error("تعذر تحويل الصفحة إلى صورة PDF.")); return; }
      resolve(new Uint8Array(await blob.arrayBuffer()));
    }, "image/png"));
    const image = await pdf.embedPng(png);
    const page = pdf.addPage([pageWidth, pageHeight]);
    page.drawImage(image, { x: 0, y: 0, width: pageWidth, height: pageHeight });
  }
  canvas.width = 0; canvas.height = 0;
  return await pdf.save();
}

export default function PdfStudio({ open, onClose }: { open: boolean; onClose: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"create" | "edit">("create");
  const [content, setContent] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  if (!open) return null;

  async function loadPdf(selected: File) {
    if (selected.size > 25 * 1024 * 1024) throw new Error("الحد الأقصى لحجم PDF هو 25MB.");
    const { PDFDocument } = await loadPdfLib();
    const pdf = await PDFDocument.load(await selected.arrayBuffer(), { updateMetadata: false });
    if (pdf.getPageCount() < 1 || pdf.getPageCount() > 200) throw new Error("عدد صفحات PDF يجب أن يكون بين 1 و200 صفحة.");
    setFile(selected); setPageCount(pdf.getPageCount()); setPageNumber(1);
  }
  async function editAndExport(action: "rotate" | "delete" | "blank") {
    if (!file) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { PDFDocument, degrees } = await loadPdfLib();
      const pdf = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
      const index = Math.max(0, Math.min(pdf.getPageCount() - 1, pageNumber - 1));
      if (action === "rotate") { const page = pdf.getPage(index); page.setRotation(degrees((page.getRotation().angle + 90) % 360)); }
      if (action === "delete") {
        if (pdf.getPageCount() <= 1) throw new Error("لا يمكن حذف الصفحة الأخيرة من المستند.");
        pdf.removePage(index);
      }
      if (action === "blank") pdf.addPage([595.28, 841.89]);
      const bytes = await pdf.save();
      downloadBytes(bytes, file.name.replace(/\.pdf$/i, "") + "-edited.pdf");
      setPageCount(pdf.getPageCount()); setPageNumber(Math.min(pageNumber, pdf.getPageCount()));
      setNotice("تم إنشاء نسخة معدّلة. الملف الأصلي لم يتغير.");
    } catch (e) { setError(e instanceof Error ? e.message : "تعذر تعديل PDF."); }
    finally { setBusy(false); }
  }
  async function createAndExport() {
    if (!content.trim()) return;
    setBusy(true); setError(""); setNotice("");
    try { const bytes = await createArabicPdf(content.trim()); downloadBytes(bytes, "sumaf-document.pdf"); setNotice("تم إنشاء ملف PDF وتنزيله."); }
    catch (e) { setError(e instanceof Error ? e.message : "تعذر إنشاء PDF."); }
    finally { setBusy(false); }
  }
  return <div className="sumaf-modal-backdrop" role="presentation" onClick={() => !busy && onClose()}>
    <section className="sumaf-modal pdf-studio" role="dialog" aria-modal="true" aria-label="استوديو PDF" onClick={(event) => event.stopPropagation()}>
      <div className="modal-heading"><div><small>SUMAF DOCUMENT STUDIO</small><h2>إنشاء وتعديل PDF</h2></div><button className="icon-button" onClick={onClose} disabled={busy} aria-label="إغلاق"><X size={18}/></button></div>
      <div className="image-mode-tabs"><button className={mode === "create" ? "selected" : ""} onClick={() => { setMode("create"); setError(""); }}>إنشاء مستند</button><button className={mode === "edit" ? "selected" : ""} onClick={() => { setMode("edit"); setError(""); }}>تعديل ملف PDF</button></div>
      {mode === "create" ? <><label>محتوى المستند<textarea value={content} onChange={(event) => setContent(event.target.value)} rows={12} maxLength={50000} placeholder="اكتب النص العربي أو الإنجليزي الذي تريد تحويله إلى PDF..."/></label><small className="muted">يُحافظ التصدير على اتجاه النص العربي. الصفحات الناتجة مبنية كصور للحفاظ على تشكيل العربية وتخطيطها.</small><button className="primary full" onClick={() => void createAndExport()} disabled={busy || !content.trim()}><Download size={15}/> {busy ? "جارٍ إنشاء PDF…" : "إنشاء وتنزيل PDF"}</button></> : <>
        <input ref={inputRef} type="file" accept="application/pdf,.pdf" hidden onChange={(event) => { const selected = event.target.files?.[0]; event.target.value = ""; if (selected) void loadPdf(selected).then(() => { setError(""); setNotice("تم فتح نسخة العمل. التعديلات لن تمس الملف الأصلي."); }).catch((e) => setError(e instanceof Error ? e.message : "تعذر فتح PDF.")); }}/>
        <button className="secondary full" onClick={() => inputRef.current?.click()} disabled={busy}><FileText size={15}/> {file ? file.name : "اختيار ملف PDF من الجهاز"}</button>
        {file && <><div className="pdf-page-control"><span>الصفحة المحددة: {pageNumber} من {pageCount}</span><input type="number" min={1} max={pageCount} value={pageNumber} onChange={(event) => setPageNumber(Math.max(1, Math.min(pageCount || 1, Number(event.target.value) || 1)))}/></div><div className="pdf-edit-actions"><button className="secondary" onClick={() => void editAndExport("rotate")} disabled={busy}><RotateCw size={15}/> تدوير 90°</button><button className="secondary" onClick={() => void editAndExport("blank")} disabled={busy}><FilePlus2 size={15}/> إضافة صفحة</button><button className="danger" onClick={() => void editAndExport("delete")} disabled={busy || pageCount <= 1}><Trash2 size={15}/> حذف الصفحة</button></div><small className="muted">كل عملية تصدّر نسخة جديدة باسم -edited.pdf، ولا تستبدل الملف الأصلي.</small></>}
      </>}
      {notice && <div className="notice info" role="status">{notice}</div>}{error && <div className="notice error" role="alert">{error}</div>}
      <div className="modal-actions"><button className="secondary" onClick={onClose} disabled={busy}>إغلاق</button></div>
    </section>
  </div>;
}
