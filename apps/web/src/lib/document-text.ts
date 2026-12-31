const MAX_DOCUMENT_BYTES=5*1024*1024;
const MAX_DOCUMENT_CHARS=18000;
const DOCX_MAMMOTH_URL="https://cdn.jsdelivr.net/npm/mammoth@1.11.0/+esm";
const XLSX_URL="https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm";
const JSZIP_URL="https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm";

function clip(text:string){return text.slice(0,MAX_DOCUMENT_CHARS)+(text.length>MAX_DOCUMENT_CHARS?"\n[تم اختصار النص المستخرج عند الحد الآمن.]":"");}
function cleanXmlText(xml:string){const doc=new DOMParser().parseFromString(xml,"application/xml");return Array.from(doc.getElementsByTagName("*")).filter(node=>node.localName==="t"||node.localName==="v").map(node=>node.textContent||"").filter(Boolean).join(" ").replace(/\s+/g," ").trim();}

export async function extractOfficeDocumentText(file:File):Promise<string>{
 if(!file.size)throw new Error("ملف المستند فارغ.");
 if(file.size>MAX_DOCUMENT_BYTES)throw new Error("حجم المستند يتجاوز 5MB.");
 const ext=file.name.split(".").pop()?.toLowerCase()||"";
 if(ext==="docx"){
  const mammoth=await import(/* @vite-ignore */ DOCX_MAMMOTH_URL) as {extractRawText:(input:{arrayBuffer:ArrayBuffer})=>Promise<{value:string}>};
  const result=await mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()});
  const text=result.value.trim();if(!text)throw new Error("لم يُعثر على نص قابل للقراءة داخل مستند Word.");
  return clip(text);
 }
 if(ext==="xlsx"||ext==="xls"){
  const xlsx=await import(/* @vite-ignore */ XLSX_URL) as any;
  const workbook=xlsx.read(await file.arrayBuffer(),{type:"array",cellText:true});
  const sections:string[]=[];
  for(const name of workbook.SheetNames as string[]){
   const sheet=workbook.Sheets[name];
   const csv=xlsx.utils.sheet_to_csv(sheet,{blankrows:false});
   if(csv.trim())sections.push("[ورقة: "+name+"]\n"+csv);
  }
  const text=sections.join("\n\n").trim();if(!text)throw new Error("لم يُعثر على بيانات قابلة للقراءة داخل جدول Excel.");
  return clip(text);
 }
 if(ext==="pptx"){
  const JSZip=await import(/* @vite-ignore */ JSZIP_URL) as any;
  const zip=await JSZip.default.loadAsync(await file.arrayBuffer());
  const slideNames=Object.keys(zip.files).filter(name=>/^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a,b)=>Number(a.match(/slide(\d+)/)?.[1])-Number(b.match(/slide(\d+)/)?.[1]));
  const slides:string[]=[];
  for(const name of slideNames){const xml=await zip.files[name].async("text");const text=cleanXmlText(xml);if(text)slides.push("["+name.split("/").pop()+"]\n"+text);}
  const text=slides.join("\n\n").trim();if(!text)throw new Error("لم يُعثر على نص قابل للقراءة داخل عرض PowerPoint.");
  return clip(text);
 }
 throw new Error("صيغة المستند غير مدعومة. الصيغ المدعومة: DOCX وXLSX وXLS وPPTX.");
}
