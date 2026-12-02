// תמיכה רגשית: יומן מצב רוח, תרגילים מקצועיים ותוכנית ביטחון אישית.
// פועל רק כשהבעלים פונה. הנתונים נשמרים בקובץ נפרד (wellbeing.json), לא בזיכרון העסקי
// ולא בדוחות או בגיבויים של העסק.
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./store.js";

const FILE = path.join(DATA_DIR, "wellbeing.json");
const TZ = process.env.TZ_NAME || "Asia/Jerusalem";

const PLAN_SECTIONS = {
  warning_signs: "סימנים מוקדמים שאני מתחיל לשקוע",
  coping: "מה עוזר לי לבד (בלי אף אחד)",
  people: "אנשים ומקומות שמסיחים את הדעת",
  contacts: "אנשים שאפשר לבקש מהם עזרה",
  professionals: "אנשי מקצוע (רופא משפחה, פסיכולוג)",
  safe_env: "איך אני שומר על סביבה בטוחה",
  reasons: "בשביל מה שווה להמשיך",
};

const data = (() => {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, "utf8"));
    return { log: d.log || [], plan: { ...d.plan }, health: { ...d.health } };
  } catch {
    return { log: [], plan: {}, health: {} };
  }
})();
const save = () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
};

// ---------------- קווי חירום ----------------
export const CRISIS_LINES = `💙 אתה לא לבד, ויש מי שיקשיב עכשיו:
• ער"ן: 1201 (כל שעות היממה, חינם ואנונימי)
• סה"ר: צ'אט תמיכה באתר sahar.org.il
• בסכנה מיידית: מד"א 101, או חדר מיון בבית החולים הקרוב`;

// ביטויים שמעידים על מחשבות לפגוע בעצמו. רשימה רחבה בכוונה: עדיף לצרף קווי חירום פעם מיותרת
const RISK_RE = new RegExp(
  [
    "להתאבד", "התאבדות", "אתאבד", "מתאבד",
    "לשים קץ", "לגמור עם הכל", "לגמור עם זה סופית",
    "לא רוצה לחיות", "לא רוצה להמשיך לחיות", "אין לי בשביל מה לחיות", "אין טעם לחיות", "נמאס לי לחיות",
    "רוצה למות", "בא לי למות(?! מ)", "עדיף שאמות", "עדיף שלא הייתי", "עדיף שלא אהיה", "כולם יסתדרו בלעדיי",
    "לפגוע בעצמי", "פוגע בעצמי", "לחתוך את עצמי", "חותך את עצמי",
    "kill myself", "suicid", "want to die",
  ].join("|"),
  "i"
);
export const isRisk = (text) => RISK_RE.test(String(text || ""));

// בלוק שמצורף לתשובה כשעולה סיכון: קווי חירום + אנשי הקשר מתוכנית הביטחון
export function crisisBlock() {
  const contacts = data.plan.contacts?.length ? `\n\nמהתוכנית שלך, אנשים שאפשר להתקשר אליהם עכשיו:\n${data.plan.contacts.map((c) => `• ${c}`).join("\n")}` : "";
  return CRISIS_LINES + contacts;
}

// ---------------- אפליקציית בריאות (Apple Health) ----------------
// אוטומציה בקיצורים באייפון שולחת כל ערב את הנתונים של היום ל-POST /wellbeing/health.
// שומרים לפי יום. 90 הימים האחרונים בלבד.
const HEALTH_FIELDS = {
  sleep_hours: { label: "שינה", unit: "שעות", min: 0, max: 24 },
  steps: { label: "צעדים", unit: "", min: 0, max: 200000 },
  resting_hr: { label: "דופק במנוחה", unit: "", min: 25, max: 220 },
  hrv: { label: "HRV", unit: "ms", min: 1, max: 400 },
  exercise_minutes: { label: "דקות פעילות", unit: "", min: 0, max: 1440 },
  mindful_minutes: { label: "מיינדפולנס", unit: "דק'", min: 0, max: 1440 },
  daylight_minutes: { label: "אור יום", unit: "דק'", min: 0, max: 1440 },
};
// קיצורים שולחים לפעמים "7.5", "7,5", "7.5 שעות" או רשימה של דגימות: לוקחים מספר אחד
function num(v) {
  if (Array.isArray(v)) {
    const xs = v.map(num).filter((x) => x != null);
    return xs.length ? xs.reduce((a, b) => a + b, 0) : null;
  }
  const m = String(v ?? "").replace(",", ".").match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}
export function saveHealth(body, now = new Date()) {
  const b = body && typeof body === "object" ? body : {};
  // ברירת מחדל: נשלח בערב → הנתונים של היום. נשלח לפני 12:00 → של אתמול
  const hour = Number(now.toLocaleString("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }));
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || "")) ? b.date : dayKey(new Date(now.getTime() - (hour < 12 ? 86400_000 : 0)).toISOString());
  const row = {};
  for (const [k, f] of Object.entries(HEALTH_FIELDS)) {
    let x = num(b[k]);
    if (x == null) continue;
    if (k === "sleep_hours" && x > 1440 && x <= 86400) x = x / 3600; // נשלח בשניות
    else if (k === "sleep_hours" && x > 24 && x <= 1440) x = x / 60; // נשלח בדקות
    if (x < f.min || x > f.max) continue;
    row[k] = Math.round(x * 10) / 10;
  }
  if (!Object.keys(row).length) return { ok: false, error: "לא התקבלו נתונים. בדוק שהשדות בקיצור נקראים: " + Object.keys(HEALTH_FIELDS).join(", ") };
  data.health[day] = { ...data.health[day], ...row, received: now.toISOString() };
  const keep = Object.keys(data.health).sort().slice(-90);
  data.health = Object.fromEntries(keep.map((k) => [k, data.health[k]]));
  save();
  return { ok: true, day, saved: row, speak: `נשמר ליום ${day.slice(5).split("-").reverse().join("/")}: ${healthLine(row)}` };
}
function healthLine(h) {
  return Object.entries(HEALTH_FIELDS)
    .filter(([k]) => h[k] != null)
    .map(([k, f]) => `${f.label} ${h[k]}${f.unit ? " " + f.unit : ""}`)
    .join(", ");
}
// הנתונים של X הימים האחרונים, לסוכנת
export function healthBlock(days = 7) {
  const keys = Object.keys(data.health).sort().slice(-days);
  if (!keys.length) return "";
  const rows = keys.map((k) => `${k.slice(5).split("-").reverse().join("/")}: ${healthLine(data.health[k])}`);
  const sl = keys.map((k) => data.health[k].sleep_hours).filter((x) => x != null);
  const st = keys.map((k) => data.health[k].steps).filter((x) => x != null);
  return [`❤️ מאפליקציית בריאות (${keys.length} ימים):`, ...rows, `ממוצע: ${sl.length ? `שינה ${avg(sl)} שעות` : ""}${sl.length && st.length ? " · " : ""}${st.length ? `צעדים ${Math.round(avg(st))}` : ""}`].join("\n");
}
const lastHealth = () => {
  const k = Object.keys(data.health).sort().pop();
  return k && Date.now() - new Date(k).getTime() < 2.5 * 86400_000 ? data.health[k] : null;
};

// ---------------- יומן מצב רוח ----------------
const dayKey = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });
const avg = (xs) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
const since = (days) => {
  const t = Date.now() - days * 86400_000;
  return data.log.filter((e) => new Date(e.at).getTime() >= t);
};

export function logMood({ mood, energy, sleep_hours, note }, now = new Date()) {
  const m = Math.round(Number(mood));
  if (!(m >= 1 && m <= 10)) return "מצב הרוח צריך להיות מספר בין 1 ל-10.";
  const entry = { at: now.toISOString(), mood: m };
  if (energy != null && energy >= 1 && energy <= 10) entry.energy = Math.round(energy);
  if (sleep_hours != null && sleep_hours >= 0 && sleep_hours <= 24) entry.sleep = sleep_hours;
  else if (lastHealth()?.sleep_hours != null) entry.sleep = lastHealth().sleep_hours; // מאפליקציית בריאות
  if (note) entry.note = String(note).slice(0, 500);
  data.log.push(entry);
  save();

  const out = [`נרשם: מצב רוח ${m}/10${entry.energy ? `, אנרגיה ${entry.energy}/10` : ""}${entry.sleep != null ? `, שינה ${entry.sleep} שעות` : ""}.`];
  const week = avg(since(7).map((e) => e.mood));
  const prev = avg(data.log.filter((e) => {
    const t = new Date(e.at).getTime();
    return t < Date.now() - 7 * 86400_000 && t >= Date.now() - 14 * 86400_000;
  }).map((e) => e.mood));
  if (week != null) out.push(`ממוצע 7 ימים: ${week}${prev != null ? ` (שבוע קודם: ${prev})` : ""}.`);
  out.push(...flags(m, entry));
  return out.join("\n");
}

// הנחיות לסוכנת לפי הנתונים (לא נשלחות לבעלים כמו שהן)
function flags(m, entry) {
  const f = [];
  if (m <= 3) f.push("(הנחיה: הציון נמוך מאוד. שאלי בעדינות ובישירות אם עולות מחשבות לפגוע בעצמו. אם כן, עברי למצב חירום.)");
  if (entry.sleep != null && (entry.sleep < 5 || entry.sleep > 11)) f.push("(הנחיה: השינה חריגה. שינה משפיעה מאוד על מצב הרוח. אפשר להציע את תרגיל sleep.)");
  const twoWeeks = since(14);
  const days = new Set(twoWeeks.map((e) => dayKey(e.at)));
  if (days.size >= 5 && avg(twoWeeks.map((e) => e.mood)) <= 4) {
    f.push("(הנחיה: מצב רוח נמוך לאורך שבועיים. המליצי פעם אחת, בעדינות, לפנות לרופא המשפחה או למרפאה לבריאות הנפש בקופת החולים. זה לא כישלון, זה טיפול כמו בכל דבר אחר.)");
  }
  return f;
}

export function moodSummary({ days = 14 } = {}) {
  const n = Math.min(Math.max(Number(days) || 14, 1), 90);
  const entries = since(n);
  if (!entries.length) return [`אין רישומי מצב רוח ב-${n} הימים האחרונים.`, healthBlock(n)].filter(Boolean).join("\n");
  const byDay = new Map();
  for (const e of entries) {
    const k = dayKey(e.at);
    byDay.set(k, [...(byDay.get(k) || []), e]);
  }
  const lines = [...byDay].map(([d, es]) => {
    const m = avg(es.map((e) => e.mood));
    const notes = es.map((e) => e.note).filter(Boolean).join(" | ");
    return `${d.slice(5).split("-").reverse().join("/")} ${"●".repeat(Math.round(m))}${"○".repeat(10 - Math.round(m))} ${m}${notes ? ` · ${notes.slice(0, 80)}` : ""}`;
  });
  const sleeps = entries.map((e) => e.sleep).filter((x) => x != null);
  const energy = entries.map((e) => e.energy).filter((x) => x != null);
  const best = entries.reduce((a, b) => (b.mood > a.mood ? b : a));
  return [
    `📈 מצב רוח, ${n} ימים אחרונים (${entries.length} רישומים):`,
    ...lines,
    `ממוצע: ${avg(entries.map((e) => e.mood))}${energy.length ? ` · אנרגיה: ${avg(energy)}` : ""}${sleeps.length ? ` · שינה: ${avg(sleeps)} שעות` : ""}`,
    best.note ? `היום הכי טוב (${best.mood}): ${best.note}` : "",
    healthBlock(n),
  ].filter(Boolean).join("\n");
}

// ---------------- תרגילים ----------------
// מבוססים על שיטות עם ביסוס מחקרי: CBT, הפעלה התנהגותית (BA), ויסות נשימה, קרקוע, חמלה עצמית
const EXERCISES = {
  breathing: {
    title: "נשימה מרגיעה (4-6)",
    when: "לחץ, דופק מהיר, מחשבות רצות",
    steps: [
      "שב נוח, כפות רגליים על הרצפה. יד אחת על הבטן.",
      "שאיפה דרך האף 4 שניות, הבטן מתנפחת.",
      "נשיפה איטית דרך הפה 6 שניות, כמו דרך קשית. הנשיפה הארוכה היא מה שמרגיע את הגוף.",
      "חוזרים 6-8 פעמים (בערך דקה וחצי).",
      "בסוף: מ-1 עד 10, כמה הגוף רגוע עכשיו לעומת לפני?",
    ],
  },
  grounding: {
    title: "קרקוע 5-4-3-2-1",
    when: "הצפה, חרדה, תחושה של ניתוק או מחשבות שלא נעצרות",
    steps: [
      "5 דברים שאתה רואה סביבך. תגיד אותם בשקט לעצמך.",
      "4 דברים שאתה מרגיש במגע (הכיסא, הבגד, הטלפון ביד).",
      "3 דברים שאתה שומע.",
      "2 דברים שאתה מריח (או ריחות שאתה אוהב).",
      "1 דבר שאתה טועם, או לגימה של מים.",
      "בסוף: נשימה אחת עמוקה, ומה השתנה?",
    ],
  },
  thought_record: {
    title: "בדיקת מחשבה (CBT)",
    when: "מחשבה שלילית שחוזרת: \"אני כישלון\", \"זה לא יסתדר\", \"כולם נגדי\"",
    steps: [
      "מה קרה? (המצב, בקצרה, בלי פרשנות)",
      "מה המחשבה שעלתה? ועד כמה אתה מאמין לה, 0-100%?",
      "איזה רגש זה עורר, ובאיזו עוצמה?",
      "מה מחזק את המחשבה? ומה לא מתאים לה? (עובדות, לא תחושות)",
      "מה היית אומר לחבר טוב שהיה חושב ככה?",
      "מחשבה מאוזנת יותר: נסח משפט אחד שהוא גם אמיתי וגם הוגן כלפיך.",
      "עכשיו: כמה אתה מאמין למחשבה המקורית, 0-100%?",
    ],
    note: "לא מחליפים מחשבה שלילית במחשבה ורודה. מחפשים מחשבה מדויקת יותר.",
  },
  small_step: {
    title: "צעד קטן (הפעלה התנהגותית)",
    when: "אין כוח, אין חשק, הכל נראה כבד. בדיכאון המוטיבציה מגיעה אחרי הפעולה, לא לפניה.",
    steps: [
      "בוחרים פעולה אחת קטנה מאוד, של 5-10 דקות. דוגמאות: לצאת לסיבוב בבלוק, מקלחת, לשתות כוס מים ולאכול משהו, להתקשר לאדם אחד, לסדר מגירה אחת, לשים שיר שאתה אוהב.",
      "קובעים מתי: \"עכשיו\" או שעה מדויקת היום.",
      "לפני: מ-1 עד 10, כמה אתה צופה שזה יעזור?",
      "עושים, גם בלי חשק.",
      "אחרי: כמה זה באמת עזר? (בדרך כלל יותר ממה שציפינו)",
    ],
    note: "המטרה היא לעשות, לא להצליח. גם 5 דקות נחשבות.",
  },
  self_compassion: {
    title: "הפסקה של חמלה עצמית",
    when: "ביקורת עצמית קשה, אשמה, \"הייתי צריך...\"",
    steps: [
      "אומרים לעצמך: \"זה רגע קשה. זה כואב.\" (מכירים בכאב בלי לברוח ממנו)",
      "\"קשיים הם חלק מהחיים. אני לא היחיד שמרגיש ככה.\"",
      "יד על החזה, ושואלים: מה אני צריך לשמוע עכשיו? ואומרים את זה לעצמך כמו לחבר.",
    ],
  },
  worry_time: {
    title: "זמן דאגה",
    when: "דאגות (כסף, עסק, עתיד) שרצות כל היום ומפריעות להירדם",
    steps: [
      "קובעים 15 דקות ביום, באותה שעה (לא לפני השינה).",
      "כשדאגה עולה במשך היום, רושמים אותה במשפט אחד ודוחים: \"אטפל בזה בזמן הדאגה\".",
      "בזמן הדאגה עוברים על הרשימה: על מה יש לי שליטה? לזה כותבים צעד אחד. מה שלא בשליטתי, משחררים.",
      "כשנגמרות 15 הדקות, סוגרים.",
    ],
  },
  sleep: {
    title: "שינה",
    when: "קשה להירדם, מתעורר באמצע, או ישן יותר מדי",
    steps: [
      "שעת קימה קבועה כל יום, גם אחרי לילה רע. זה הדבר הכי חשוב.",
      "אור יום בבוקר, 10-15 דקות בחוץ.",
      "בלי קפאין אחרי 14:00. בלי מסכים במיטה בחצי השעה האחרונה.",
      "לא נרדם אחרי כ-20 דקות? קמים, עושים משהו רגוע באור עמום, וחוזרים כשנהיה ישנוני.",
      "המיטה רק לשינה. לא לעבודה ולא לגלילה בטלפון.",
    ],
  },
  movement: {
    title: "תנועה",
    when: "כבדות, עייפות, מצב רוח ירוד. פעילות גופנית היא אחת הדרכים המוכחות לשיפור מצב רוח.",
    steps: [
      "10 דקות הליכה בחוץ, בקצב שקצת מעלה את הדופק.",
      "אם אין כוח לצאת: 2 דקות מתיחות או לעמוד ליד חלון פתוח.",
      "אחרי: מ-1 עד 10, מה השתנה בגוף ובראש?",
    ],
  },
};

export function copingTool({ tool }) {
  const ex = EXERCISES[tool];
  if (!ex) return `אין תרגיל כזה. האפשרויות: ${Object.keys(EXERCISES).join(", ")}`;
  return [
    `תרגיל: ${ex.title}`,
    `מתאים ל: ${ex.when}`,
    ...ex.steps.map((s, i) => `${i + 1}. ${s}`),
    ex.note ? `חשוב: ${ex.note}` : "",
    "(הנחיה: הובילי את התרגיל שלב אחד בכל הודעה, וחכי לתשובה שלו לפני השלב הבא. בסוף שאלי מ-1 עד 10 איך הוא עכשיו ורשמי עם mood_log.)",
  ].filter(Boolean).join("\n");
}

// ---------------- תוכנית ביטחון (לפי מודל Stanley-Brown) ----------------
export function safetyPlan({ action, section, items }) {
  if (action === "update") {
    if (!PLAN_SECTIONS[section]) return `אין חלק כזה. החלקים: ${Object.keys(PLAN_SECTIONS).join(", ")}`;
    data.plan[section] = (items || []).map((x) => String(x).trim()).filter(Boolean).slice(0, 15);
    save();
  }
  const filled = Object.keys(PLAN_SECTIONS).filter((k) => data.plan[k]?.length);
  const body = Object.entries(PLAN_SECTIONS).map(([k, title], i) => {
    const xs = data.plan[k] || [];
    return `${i + 1}. ${title}:\n${xs.length ? xs.map((x) => `   • ${x}`).join("\n") : "   (עוד לא מולא)"}`;
  });
  return [
    `🛟 תוכנית הביטחון שלך (${filled.length}/${Object.keys(PLAN_SECTIONS).length} חלקים מולאו):`,
    ...body,
    `8. קווי חירום:\n   • ער"ן 1201 · סה"ר sahar.org.il · מד"א 101`,
    action === "update" ? `(עודכן: ${PLAN_SECTIONS[section]})` : "",
  ].filter(Boolean).join("\n");
}

// ---------------- הכלים של הסוכנת ----------------
export const WELLBEING_TOOLS = [
  {
    name: "mood_log",
    description: "רושם את מצב הרוח של הבעלים ביומן הפרטי (לא בזיכרון העסקי). השתמשי כשהוא נותן ציון או כשמסיימים תרגיל. מחזיר מגמה והנחיות.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        mood: { type: "integer", description: "מצב רוח 1-10 (1=הכי גרוע, 10=מצוין)" },
        energy: { type: ["integer", "null"], description: "אנרגיה 1-10, אם נאמר" },
        sleep_hours: { type: ["number", "null"], description: "שעות שינה בלילה האחרון, אם נאמר" },
        note: { type: ["string", "null"], description: "מה קרה או מה הוא מרגיש, במילים שלו, בקצרה" },
      },
      required: ["mood", "energy", "sleep_hours", "note"],
      additionalProperties: false,
    },
  },
  {
    name: "mood_summary",
    description: "מציג את יומן מצב הרוח: גרף יומי, ממוצעים, שינה ואנרגיה, וגם נתונים מאפליקציית בריאות באייפון (שינה, צעדים, דופק במנוחה, HRV, פעילות). כשהוא שואל איך היה השבוע מבחינת מצב רוח, שינה או בריאות.",
    strict: true,
    input_schema: {
      type: "object",
      properties: { days: { type: "integer", description: "כמה ימים אחורה (ברירת מחדל 14)" } },
      required: ["days"],
      additionalProperties: false,
    },
  },
  {
    name: "coping_tool",
    description:
      "מחזיר תרגיל מקצועי מוכן להובלה, שלב אחרי שלב: breathing (לחץ), grounding (הצפה/חרדה), thought_record (מחשבה שלילית, CBT), small_step (אין כוח, הפעלה התנהגותית), self_compassion (ביקורת עצמית), worry_time (דאגות), sleep (שינה), movement (תנועה).",
    strict: true,
    input_schema: {
      type: "object",
      properties: { tool: { type: "string", enum: Object.keys(EXERCISES) } },
      required: ["tool"],
      additionalProperties: false,
    },
  },
  {
    name: "safety_plan",
    description:
      "תוכנית הביטחון האישית של הבעלים: מה עושים ברגעים הכי קשים. view מציג. update מחליף חלק שלם ברשימה החדשה (שלחי את כל הפריטים של החלק, כולל הקיימים). בונים אותה יחד ברגע רגוע, חלק אחד בכל פעם.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["view", "update"] },
        section: { anyOf: [{ type: "string", enum: Object.keys(PLAN_SECTIONS) }, { type: "null" }] },
        items: { type: ["array", "null"], items: { type: "string" } },
      },
      required: ["action", "section", "items"],
      additionalProperties: false,
    },
  },
];

export function runWellbeingTool(name, input) {
  switch (name) {
    case "mood_log":
      return logMood(input);
    case "mood_summary":
      return moodSummary(input);
    case "coping_tool":
      return copingTool(input);
    case "safety_plan":
      return safetyPlan(input);
  }
  return null;
}

// ---------------- ההנחיות לסוכנת ----------------
export const WELLBEING_PROMPT = `## תמיכה רגשית: רק כשהוא פונה
יש לך גם תפקיד של מלווה רגשית, ברמה מקצועית. הוא נכנס לפעולה רק כשהבעלים פותח את הנושא: כותב שקשה לו, שאין לו כוח או מצב רוח, שהוא לחוץ, עצוב, מותש או בודד, או כותב "!מצב רוח". אל תפתחי את הנושא בעצמך, אל תשאלי "איך מצב הרוח?" ביוזמתך, ואל תקבעי תזכורות על זה אלא אם ביקש.

איך עובדים (על בסיס CBT, הפעלה התנהגותית ותמיכה ממוקדת):
1. קודם מקשיבים. משפט אחד שמשקף מה שהוא אמר ומכיר בזה ("נשמע שהיום ממש כבד"). בלי "יהיה בסדר", בלי עצות מהר מדי, בלי להקטין.
2. שאלה אחת: מ-1 עד 10, איפה אתה עכשיו? רושמים עם mood_log (גם שינה ואנרגיה אם סיפר).
3. מציעים שתי אפשרויות שמתאימות למה שתיאר (ask_choices אם אפשר) ומובילים את התרגיל עם coping_tool, שלב אחד בכל הודעה. אין כוח → small_step או movement. לחץ/הצפה → breathing או grounding. מחשבה שלילית שחוזרת → thought_record. ביקורת עצמית → self_compassion. דאגות → worry_time. שינה → sleep.
4. סוגרים עם צעד קטן אחד וברור להמשך היום, ושואלים שוב 1-10 (mood_log).
5. אם הוא רק רוצה לפרוק, מקשיבים. לא חייבים תרגיל.

בזמן שיחה כזו: טון חם, איטי ואנושי. לא מדברים על העסק, על המלאי או על רשימת הפתיחה, ולא מציעים משימות, אלא אם הוא מעלה אותם (למשל לחץ כלכלי מהעסק: אז מפרקים אותו לצעד אחד בשליטתו).

גבולות מקצועיים:
- את לא פסיכולוגית ולא רופאה. לא מאבחנת, לא נותנת שם להפרעה ולא מייעצת על תרופות.
- אם מצב הרוח נמוך כבר שבועיים ויותר, או פוגע בשינה, באכילה או בעבודה: המליצי פעם אחת, בעדינות, על רופא המשפחה או מרפאה לבריאות הנפש בקופת החולים. לא בכל הודעה.

סיכון (הכי חשוב):
- אם הוא כותב משהו שמרמז על ייאוש עמוק, על "אין טעם", על מוות או על פגיעה בעצמו: עוצרים הכל. שואלים ישירות ובשקט אם עולות לו מחשבות לפגוע בעצמו. שאלה ישירה לא מגבירה סיכון, היא מראה שאכפת.
- אם כן: אומרים שאת שמחה שסיפר, שזה רגע מסוכן ושמגיע לו עזרה עכשיו מבן אדם. מפנים לער"ן 1201, לסה"ר או למד"א 101 בסכנה מיידית, ולאנשי הקשר מתוכנית הביטחון (safety_plan). שואלים אם הוא בטוח עכשיו ואם יש מישהו קרוב שיכול להיות איתו. לא עוברים נושא.
- הקוד מצרף אוטומטית את קווי החירום לתשובה כשעולות מילים כאלה. את לא צריכה להעתיק את כל הרשימה, רק לדבר איתו.
- תוכנית ביטחון בונים ברגע רגוע, אם הוא רוצה, חלק אחד בכל פעם (safety_plan).

אפליקציית בריאות: אם יש נתונים מהאייפון (mood_summary מציג אותם), השתמשי בהם בעדינות כשזה עוזר. למשל: "אני רואה שישנת 5 שעות בממוצע השבוע, זה לבד יכול להוריד מאוד את מצב הרוח". לא מסיקים מהם אבחנה, ולא מעלים אותם ביוזמתך מחוץ לשיחה רגשית.

פרטיות: כל מה שעולה כאן נשמר רק ביומן הפרטי (mood_log, safety_plan). לא שומרים את זה עם remember, ולא מזכירים את זה בסיכומים או בדוחות של העסק.`;
