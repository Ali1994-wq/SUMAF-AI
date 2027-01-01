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
      const actionPattern = new RegExp(action, "gi");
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
