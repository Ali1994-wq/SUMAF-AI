const ACTIONS = [
  "edit","modify","update","change","remove","delete","fix","refactor","insert","append",
  "عدل","تعديل","حدث","تحديث","غير","احذف","حذف","ازل","امسح","اصلاح","اصلح","صحح","اضف","ادرج","ادخل","اضافة"
];
const TARGETS = [
  "code","file","files","function","component","line","section","script","bug","button","element",
  "الكود","كود","ملف","ملفات","الملف","الدالة","المكون","السطر","الجزء","الخاصية","الزر","زر","العنصر","الخطا","المشكلة"
];
const normalize = (value) => String(value ?? "")
  .normalize("NFKC")
  .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
  .replace(/[أإآ]/g, "ا")
  .toLocaleLowerCase();

const clauseSplit = /[.!?؟؛;،,\n]+|\b(?:but|however)\b|(?:لكن|بل)/i;
const negationAtEnd = /(?:^|\s)(?:ولا|لا|لم|لن|دون|بدون|ممنوع|عدم|not|never|without|don't|dont|do\s+not)(?:\s+(?:اريد|تريد|تقوم\s+ب|ان))?\s*(?:[تني]\s*)?$/i;

function isNegatedBefore(text, actionIndex) {
  const prefix = text.slice(0, actionIndex);
  const recent = prefix.slice(Math.max(0, prefix.length - 48));
  const coordinatedNegation = /(?:^|\s)(?:do\s+not|dont|don't|never|without|not)(?:\s|$)/i.test(prefix);
  return negationAtEnd.test(recent) || coordinatedNegation;
}

export function detectCodeEditIntent(input) {
  const text = normalize(input);
  const clauses = text.split(clauseSplit).filter(Boolean);
  for (const clause of clauses) {
    for (const action of ACTIONS) {
      // Match complete action words. Substring matching treated the verb "يغيّر"
      // (changes) as the imperative "غيّر" and misrouted first-build requests
      // mentioning an interactive button into the existing-file editor.
      const arabicAction = /[\u0600-\u06FF]/.test(action);
      const suffix = arabicAction ? "(?:ها|ه|هم|هن|ني|نا|ك)?" : "";
      const actionPattern = new RegExp("(?<![\\p{L}\\p{N}])" + action + suffix + "(?![\\p{L}\\p{N}])", "giu");
      let match;
      while ((match = actionPattern.exec(clause)) !== null) {
        const start = match.index;
        const end = start + match[0].length;
        if (isNegatedBefore(clause, start)) continue;
        const before = clause.slice(Math.max(0, start - 100), start);
        const after = clause.slice(end, end + 100);
        const targetPattern = new RegExp(TARGETS.join("|"), "i");
        if (targetPattern.test(before) || targetPattern.test(after)) return true;
      }
    }
  }
  return false;
}

export function detectProjectInspectionIntent(input) {
  const text = normalize(input);
  return /(?:(?:حلل|راجع|افحص|فحص|تدقيق|analy[sz]e|review|inspect|audit).{0,100}(?:المشروع الحالي|مشروع قائم|المشروع|الكود|ملفات المشروع|المستودع|repository|repo|codebase|source code|project files)|(?:الكود|ملفات المشروع|المستودع|repository|repo|codebase|source code|project files).{0,100}(?:حلل|راجع|افحص|فحص|تدقيق|analy[sz]e|review|inspect|audit))/i.test(text);
}

export function detectAnalysisOnlyIntent(input) {
  const text = normalize(input);
  const asksForAnalysis = /(?:تحليل|حلل|حللي|مراجعة|راجع|افحص|فحص|تقييم|قيّم|قيم|تصميم معماري|هيكل المشروع|هيكل النظام|المتطلبات|التقنيات|خطة التنفيذ|دراسة|analy[sz]e|analysis|review|inspect|audit|assess|evaluate|requirements|architecture|technical plan|design proposal|plan the)/i.test(text);
  const forbidsExecution = /(?:لا|لن|دون|بدون|عدم|ممنوع)[^.!?؟؛;\n]{0,120}(?:تنفذ|تنفيذ|تنشئ|انشئ|انشاء|إنشاء|تعدل|تعديل|تغيّر|تغيير|تكتب|كتابة|تضيف|اضافة|تحذف|حذف|تطبق|تطبيق|تبدأ بالتنفيذ|عمليات|ملفات|مشاريع)|(?:do\s+not|don't|dont|never|without|no)\s+(?:actually\s+)?(?:create|build|implement|write|modify|edit|change|add|delete|apply|execute|run|make)|(?:analysis|analyze|review|plan|architecture)[^.!?]{0,100}(?:only|without\s+(?:creating|building|implementing|modifying)|no\s+(?:changes|implementation|code))/i.test(text);
  return asksForAnalysis && forbidsExecution && !detectCodeEditIntent(text);
}


export function detectStudioPreviewIntent(input) {
  const text = normalize(input);
  const action = /(?:حول|حوّل|انقل|اعرض|افتح|شغل|شغّل|عايز|اريد|أريد|جهز|جهّز|اعمل|make|move|open|show|run|prepare|preview)/i;
  const studio = /(?:الاستديو|الاستوديو|استديو|استوديو|studio)/i;
  const preview = /(?:المعاينه|معاينه|المعاينة|معاينة|preview|live\\s+preview)/i;
  return (action.test(text) && studio.test(text) && preview.test(text)) ||
    /(?:حول|حوّل|انقل|اعرض|افتح|شغل|شغّل).{0,90}(?:التطبيق|الموقع|الصفحه|الصفحة|المشروع|app|website|site).{0,90}(?:الاستديو|الاستوديو|studio).{0,50}(?:المعاينه|معاينه|المعاينة|معاينة|preview)/i.test(text);
}
