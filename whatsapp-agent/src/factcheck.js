// בודק עובדות: אחרי כל תשובה לבעלים, מוח שני בודק שכל עובדה בתשובה נשענת על משהו שנבדק באמת:
// תוצאה של כלי שהופעל באותו תור, חיפוש באינטרנט, הזיכרון, או מה שהבעלים עצמו כתב.
// טענה שלא נתמכת: היועצת מקבלת הזדמנות אחת לבדוק ולתקן, ואם עדיין לא אומתה, הבעלים רואה אזהרה.

// הראיות של התור הנוכחי (מתאפס בתחילת כל תשובה)
export const turnEvidence = [];
export function recordEvidence(tool, input, out) {
  let inp = "";
  try { inp = JSON.stringify(input ?? {}); } catch {}
  turnEvidence.push({ tool, input: inp.slice(0, 300), out: String(out ?? "").slice(0, 2500) });
}

export const CHECK_SYSTEM = `את בודקת עובדות לתשובה של עוזרת אישית לבעלים של מעבדת תיקון טלפונים בישראל.
מקבלים: ההודעה של הבעלים, התשובה של העוזרת, והראיות: תוצאות כלים שהופעלו עכשיו (כולל חיפוש באינטרנט), הזיכרון שלה, והודעות אחרונות בשיחה.

משימה: למצוא בתשובה טענות עובדתיות שאין להן תמיכה בראיות. מה בודקים:
1. נתונים מהמערכות: מלאי, תיקונים, לקוחות, מחירים, תשלומים, תזכורות, שיחות השכמה (שעות וימים), רשימות.
2. טענה שמשהו בוצע, נשמר, נשלח, נקבע או עודכן, כשאין כלי שעשה את זה בתור הזה.
3. מספרים, תאריכים, שעות וסכומים שלא מופיעים בראיות.
4. מידע על חוקים, מסים, רשויות, טפסים, ביטוח לאומי, מע"מ, עוסק פטור/מורשה, תקרות והליכים, שלא הגיע מחיפוש באינטרנט בתור הזה. כאן מחמירים: זה מידע שמשתנה ושטעות בו עולה כסף.
5. טענה שסותרת את הראיות (למשל הכלי אמר "ימים א'-ו'" והתשובה אומרת "כל יום").

לא לסמן: עצות כלליות, שאלות, הצעות, כוונות ("אבדוק"), ניסוחים רגשיים, ידע כללי פשוט שלא משתנה, ודברים שהבעלים עצמו אמר.
אם התשובה כבר אומרת במפורש שמשהו לא נבדק, זה בסדר.

החזירי JSON בלבד, בלי טקסט נוסף:
{"issues":[{"claim":"הטענה בקצרה","why":"למה היא לא נתמכת"}]}
אם הכל נתמך: {"issues":[]}`;

export function buildCheckInput({ question, reply, context }) {
  const ev = turnEvidence.length
    ? turnEvidence.map((e, i) => `[${i + 1}] כלי ${e.tool} ${e.input}\nתוצאה: ${e.out}`).join("\n\n")
    : "(לא הופעל שום כלי בתור הזה)";
  return `הודעת הבעלים:\n${String(question || "").slice(0, 2000)}\n\nתשובת העוזרת:\n${String(reply || "").slice(0, 4000)}\n\nראיות מהתור הזה:\n${ev.slice(0, 14000)}\n\nזיכרון והקשר:\n${String(context || "").slice(0, 6000)}`;
}

export function parseIssues(raw) {
  const s = String(raw || "");
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    if (!Array.isArray(j.issues)) return null;
    return j.issues
      .filter((x) => x && typeof x.claim === "string" && x.claim.trim())
      .slice(0, 5)
      .map((x) => ({ claim: x.claim.trim().slice(0, 200), why: String(x.why || "").trim().slice(0, 200) }));
  } catch {
    return null;
  }
}

// call(system, text) => טקסט. מחזיר רשימת בעיות, או null אם הבדיקה לא הצליחה לרוץ (אז לא חוסמים)
export async function factCheck({ question, reply, context, call }) {
  if (!reply || String(reply).trim().length < 25) return [];
  try {
    const raw = await call(CHECK_SYSTEM, buildCheckInput({ question, reply, context }));
    return parseIssues(raw);
  } catch (e) {
    console.log(`⚠️ בודק העובדות לא רץ: ${String(e?.message || e).slice(0, 120)}`);
    return null;
  }
}

export const retryNote = (issues) =>
  `(מערכת: בודק העובדות מצא בתשובה הקודמת טענות שלא נבדקו:\n${issues.map((x) => `- ${x.claim} (${x.why})`).join("\n")}\nבדקי אותן עכשיו בכלים: נתוני מערכת בכלי המערכת, חוקים ומסים בחיפוש באינטרנט במקור רשמי (gov.il, רשות המסים, ביטוח לאומי). אחר כך כתבי שוב את התשובה המלאה והמתוקנת לבעלים, בלי להזכיר את הבדיקה. מה שאי אפשר לבדוק, כתבי במפורש "לא בדקתי". אל תבצעי שוב שינויים שכבר בוצעו.)`;

export const warnText = (issues) =>
  `⚠️ בדיקת עובדות: את הדברים האלה לא הצלחתי לאמת, אל תסתמך עליהם:\n${issues.map((x) => `• ${x.claim}`).join("\n")}`;
