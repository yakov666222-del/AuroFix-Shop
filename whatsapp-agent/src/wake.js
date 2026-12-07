// שיחת השכמה: היועצת מחייגת לבעלים שיחת טלפון רגילה (דרך Twilio) בשעה שקבע,
// ומחייגת שוב ושוב עד שהוא עונה ולוחץ 1. שיחה שלא נענתה לא עולה כסף.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR } from "./store.js";

const CFG_FILE = path.join(DATA_DIR, "twilio.json");
const WAKE_FILE = path.join(DATA_DIR, "wakeups.json");
const MAX_ATTEMPTS = 20; // בערך חצי שעה של ניסיונות
const RETRY_GAP_MS = 45_000; // הפסקה בין שיחה שלא נענתה לשיחה הבאה

const load = (f, d) => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return d;
  }
};
export const twilioCfg = load(CFG_FILE, {}); // { sid, token, from, to? } (to: המספר כפי שאומת אצל Twilio, אם שונה)
export const saveTwilioCfg = () => fs.writeFileSync(CFG_FILE, JSON.stringify(twilioCfg), { mode: 0o600 });
// בחשבון ניסיון Twilio בוחר בעצמו את מספר הניסיון שמשויך למספר שלך, אז "from" לא חובה
export const twilioReady = () => Boolean(twilioCfg.sid && twilioCfg.token);

export const wakeups = load(WAKE_FILE, []); // [{ id, at, daily, note }]
const saveWakeups = () => fs.writeFileSync(WAKE_FILE, JSON.stringify(wakeups, null, 1));

// מה שהשרת צריך מבחוץ: למי להתקשר, כתובת ציבורית, והודעה לבעלים בווטסאפ
export const wakeHooks = { ownerPhone: () => "", origin: () => "", notify: async () => {}, ask: async () => "" };

// יומן שיחות: כל חיוג, תשובה, דילוג וביטול נשמרים בקובץ, כדי שהיועצת תדע מה באמת קרה
const CALLS_FILE = path.join(DATA_DIR, "calls.jsonl");
const log = (t) => {
  console.log(`⏰ שיחת השכמה: ${t}`);
  try { fs.appendFileSync(CALLS_FILE, JSON.stringify({ ts: new Date().toISOString(), text: String(t) }) + "\n"); } catch {}
};
export function readCallLog(n = 40, sinceHours = 72) {
  let lines = [];
  try { lines = fs.readFileSync(CALLS_FILE, "utf8").trim().split("\n"); } catch {}
  const since = Date.now() - sinceHours * 3600_000;
  const rows = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((r) => r && Date.parse(r.ts) >= since).slice(-n);
  return rows.map((r) => `${fmt(Date.parse(r.ts))}: ${r.text}`);
}
const fmt = (ts) => new Date(ts).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem", weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

async function twilio(p, { method = "GET", form } = {}) {
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twilioCfg.sid}/${p}`, {
    method,
    headers: {
      Authorization: "Basic " + Buffer.from(`${twilioCfg.sid}:${twilioCfg.token}`).toString("base64"),
      ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: form ? new URLSearchParams(form).toString() : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = data.message || `שגיאה ${r.status}`;
    if (r.status === 401) throw new Error("Twilio דחה את הפרטים (Account SID או Auth Token לא נכונים)");
    if (data.code === 21215 || /geo|permission to call/i.test(m)) throw new Error("Twilio חוסם חיוג לישראל. צריך לסמן את ישראל ב-Voice Geographic Permissions באתר של Twilio");
    if (data.code === 21219 || /unverified/i.test(m)) throw new Error("בחשבון ניסיון Twilio מחייג רק למספרים מאומתים. צריך לאמת את המספר שלך ב-Verified Caller IDs");
    if (/trial/i.test(m)) throw new Error("חשבון הניסיון של Twilio נגמר (היתרה 0), ולכן אי אפשר לחייג. צריך לשדרג את Twilio לחשבון בתשלום"); // trial-ended
    throw new Error(`Twilio: ${m}`.slice(0, 200));
  }
  return data;
}

const xml = (s) => String(s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);
// חשבון ניסיון לא מקבל Twiml ישירות, רק כתובת. השרת מחזיר את ההוראות ב-/wake/twiml
// כדי לוודא שהבעלים באמת ער: היא אומרת שתי מילים, והוא צריך לחזור עליהן בקול
const VOICE = 'voice="Google.he-IL-Standard-A" language="he-IL"';
const say = (t) => `<Say ${VOICE}>${xml(t)}</Say>`;
const NOUNS = ["חתול", "כלב", "שולחן", "בננה", "מטוס", "כדור", "עגבנייה", "פיל", "מטריה", "גיטרה", "ספינה", "שעון", "אופניים", "תפוח", "ענן", "דג", "כובע", "פרפר"];
const COLORS = ["אדום", "כחול", "ירוק", "צהוב", "סגול", "כתום", "ורוד", "שחור", "לבן"];
const pick = (a) => a[Math.floor(Math.random() * a.length)];
function newQuestion() {
  return { words: [pick(NOUNS), pick(COLORS)] };
}
const norm = (t) => String(t || "").replace(/[^\u0590-\u05FF\s]/g, " ").replace(/[\u0591-\u05C7]/g, "").replace(/\s+/g, " ").trim();
// סובלני לתמלול: מקבל גם עם ה' הידיעה, ו', או צורת נקבה (כחולה, ירוקה)
const said = (heard, w) => norm(heard).split(" ").some((x) => {
  const y = x.replace(/^[הוש]/, "");
  return x === w || y === w || x.startsWith(w) || y.startsWith(w);
});
function gather(token, q, tries) {
  const ack = `${wakeHooks.origin()}/wake/ack?w=${token}&t=${tries}`;
  const ask = `תחזור אחריי על שתי מילים: ${q.words[0]}, ${q.words[1]}.`;
  // השאלה מחוץ ל-Gather: נשמעת עד הסוף, ורק אז מקשיבים (אחרת רעש קוטע אותה באמצע)
  return `${say(ask)}<Gather input="speech" language="he-IL" timeout="8" speechTimeout="auto" hints="${xml(q.words.join(", "))}" action="${xml(ack)}" method="POST"></Gather>`;
}
export function wakeTwiml(token) {
  if (!active || active.token !== token) return `<Response><Hangup/></Response>`;
  // שיחת נפש: בלי בדיקת התעוררות, ישר לדיבור חופשי
  if (active.mode === "talk") {
    active.stopped = "ack";
    log("ענה לשיחת נפש");
    talks.set(token, { reply: null, at: Date.now(), mode: "talk" });
    return `<Response>${say(active.note || "היי יעקב, זאת מאיה. רצית לדבר? אני כאן, ספר לי מה קורה.")}${talkGather(token)}</Response>`;
  }
  active.q = newQuestion();
  const hi = `בוקר טוב יעקב. הגיע הזמן לקום.${active.note ? ` ${active.note}.` : ""} כדי שאדע שקמת, תחזור אחריי על שתי מילים.`;
  return `<Response>${say(hi)}${gather(token, active.q, 1)}${gather(token, active.q, 1)}${say("לא שמעתי תשובה. אתקשר שוב עוד דקה.")}</Response>`;
}

// מספרים בעברית עד 20, כפי שהתמלול עלול להחזיר אותם
const UNITS = { אחת: 1, אחד: 1, שתיים: 2, שניים: 2, שתים: 2, שני: 2, שלוש: 3, שלושה: 3, ארבע: 4, ארבעה: 4, חמש: 5, חמישה: 5, שש: 6, שישה: 6, שבע: 7, שבעה: 7, שמונה: 8, תשע: 9, תשעה: 9 };
export function spokenNumber(text) {
  const t = String(text || "").replace(/[.,!?]/g, " ").trim();
  const d = t.match(/\d+/);
  if (d) return Number(d[0]);
  if (/עשרים/.test(t)) return 20;
  const teen = t.match(/(\S+)\s+עשר(ה)?/);
  if (teen && UNITS[teen[1]]) return 10 + UNITS[teen[1]];
  if (/(^|\s)עשר(ה)?($|\s)/.test(t)) return 10;
  for (const w of t.split(/\s+/)) if (UNITS[w]) return UNITS[w];
  return null;
}

// ---------- סבב השכמה: מחייג עד שהבעלים עונה נכון ----------
let active = null; // { token, attempts, callSid, stopped, note, q, mode }

/** מחזיר TwiML לתגובה על התשובה של הבעלים */
export function ackWake(token, digits, speech, tries = 1) {
  if (!active || !token || token !== active.token || !active.q) return `<Response><Hangup/></Response>`;
  const ok = active.q.words.every((w) => said(speech, w));
  if (ok) {
    active.stopped = "ack";
    log(`חזר נכון על "${active.q.words.join(" ")}" – ער, עוצרת`);
    talks.set(token, { reply: null, at: Date.now() });
    return `<Response>${say("נכון! בוקר טוב יעקב. אני מקשיבה, אפשר לדבר איתי חופשי.")}${talkGather(token)}</Response>`;
  }
  log(`ביקשתי "${active.q.words.join(" ")}", שמעתי "${String(speech || "").slice(0, 40)}" (ניסיון ${tries})`);
  if (tries >= 3) return `<Response>${say("עוד לא נשמע ער. אתקשר שוב עוד דקה.")}<Hangup/></Response>`;
  active.q = newQuestion();
  return `<Response>${say(speech ? "לא שמעתי טוב. ננסה מילים אחרות." : "לא שמעתי כלום.")}${gather(token, active.q, tries + 1)}${say("אתקשר שוב עוד דקה.")}</Response>`;
}
// ---------- דיבור חופשי בשיחה ----------
// Twilio מחכה לכל תשובה מהשרת רק 5 שניות, והמוח צריך יותר. לכן עונים "רגע", מחכים, ובודקים שוב.
// בחשבון ניסיון יש עד 10 מעברים כאלה בשיחה, אז יוצא בערך 3-4 משפטים הלוך ושוב.
const talks = new Map(); // token -> { reply, at }
const talkGather = (token) =>
  `<Gather input="speech" language="he-IL" timeout="7" speechTimeout="auto" action="${xml(`${wakeHooks.origin()}/wake/talk?w=${token}`)}" method="POST"></Gather>${say("לא שמעתי. יום מוצלח, ביי.")}<Hangup/>`;
const forSpeech = (t) =>
  String(t || "").replace(/https?:\/\/\S+/g, "").replace(/[*_~`#>|]/g, " ").replace(/\p{Extended_Pictographic}|️|‍/gu, "").replace(/₪/g, " שקל ").replace(/\s+/g, " ").trim().slice(0, 700);

export function wakeTalk(token, speech) {
  const t = talks.get(token);
  if (!t) return `<Response><Hangup/></Response>`;
  const text = String(speech || "").trim();
  if (!text || /^(ביי|להתראות|תודה ביי|זהו|יאללה ביי)\.?$/.test(text)) {
    talks.delete(token);
    log("השיחה הסתיימה בבקשת הבעלים");
    return `<Response>${say("ביי, יום מוצלח.")}<Hangup/></Response>`;
  }
  log(`הבעלים אמר: "${text.slice(0, 80)}"`);
  t.reply = null;
  const prefix = t.mode === "talk"
    ? "(שיחת נפש בטלפון: את מאיה, החברה. תעני בחום ובטבעיות, 2-3 משפטים, בלי רשימות ובלי קישורים)"
    : "(הודעה קולית בשיחת טלפון. תעני קצר, במשפט או שניים, בלי רשימות ובלי קישורים)";
  wakeHooks.ask(`${prefix} ${text}`, t.mode)
    .then((r) => ((t.reply = forSpeech(r) || "לא הצלחתי לענות."), log(`ענתה: "${t.reply.slice(0, 80)}"`)))
    .catch(() => (t.reply = "סליחה, לא הצלחתי לענות עכשיו."));
  return `<Response>${say("רגע.")}<Pause length="3"/><Redirect method="POST">${xml(`${wakeHooks.origin()}/wake/reply?w=${token}`)}</Redirect></Response>`;
}
export function wakeReply(token) {
  const t = talks.get(token);
  if (!t) return `<Response><Hangup/></Response>`;
  if (t.reply === null) return `<Response><Pause length="4"/><Redirect method="POST">${xml(`${wakeHooks.origin()}/wake/reply?w=${token}`)}</Redirect></Response>`;
  const r = t.reply;
  t.reply = null;
  return `<Response>${say(r)}${talkGather(token)}</Response>`;
}
setInterval(() => {
  for (const [k, v] of talks) if (Date.now() - v.at > 15 * 60_000) talks.delete(k);
}, 60_000).unref();

export function stopActiveWake() {
  if (!active) return false;
  active.stopped = "cancel";
  log("הבעלים ביקש להפסיק לחייג, הפסקתי");
  if (active.callSid) twilio(`Calls/${active.callSid}.json`, { method: "POST", form: { Status: "completed" } }).catch(() => {});
  return true;
}
export const wakeStatus = () => (active ? { attempts: active.attempts, note: active.note, mode: active.mode } : null);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// mode: "wake" (השכמה עם בדיקה שקמת) או "talk" (שיחת נפש, חיוג אחד עד 3 ניסיונות)
export async function startWakeSession(note = "", mode = "wake") {
  if (!twilioReady()) throw new Error("Twilio עוד לא מחובר. צריך להדביק את הפרטים בעמוד ההגדרות של היועצת");
  const to = twilioCfg.to || "+" + String(wakeHooks.ownerPhone() || "").replace(/\D/g, "");
  if (to.length < 9) throw new Error("לא ידוע המספר של הבעלים");
  if (!wakeHooks.origin()) throw new Error("השרת עוד לא יודע את הכתובת הציבורית שלו. פתח פעם אחת את עמוד ההגדרות");
  if (active) return "כבר יש שיחה פעילה";
  const s = (active = { token: crypto.randomBytes(12).toString("hex"), attempts: 0, callSid: null, stopped: null, note, mode });
  const maxAttempts = mode === "talk" ? 3 : MAX_ATTEMPTS;
  (async () => {
    try {
      while (!s.stopped && s.attempts < maxAttempts) {
        s.attempts++;
        log(`${mode === "talk" ? "שיחת נפש: " : ""}מחייגת (ניסיון ${s.attempts} מתוך ${maxAttempts})`);
        const form = { To: to, Url: `${wakeHooks.origin()}/wake/twiml?w=${s.token}` };
        let call;
        try {
          call = await twilio("Calls.json", { method: "POST", form: twilioCfg.from ? { ...form, From: twilioCfg.from } : form });
        } catch (e) {
          // מספר הניסיון שמור לא משויך למספר שלך: נותנים ל-Twilio לבחור, ומפסיקים לשלוח אותו
          if (!twilioCfg.from || !/from|assigned/i.test(e.message)) throw e;
          delete twilioCfg.from;
          saveTwilioCfg();
          call = await twilio("Calls.json", { method: "POST", form });
        }
        s.callSid = call.sid;
        log("Twilio קיבל את השיחה, מצלצל…");
        let last = "";
        // מחכים שהשיחה תסתיים
        for (let i = 0; i < 60 && !s.stopped; i++) {
          await sleep(5000);
          const c = await twilio(`Calls/${call.sid}.json`).catch(() => null);
          if (c && c.status !== last) {
            last = c.status;
            log({ queued: "בתור", ringing: "מצלצל", "in-progress": "ענה, השיחה פעילה", completed: "השיחה הסתיימה", busy: "תפוס", failed: "נכשלה", "no-answer": "לא ענה", canceled: "בוטלה" }[c.status] || c.status);
          }
          if (c && ["completed", "busy", "failed", "no-answer", "canceled"].includes(c.status)) {
            if (c.status === "failed") throw new Error("Twilio לא הצליח לחייג. בדוק שהמספר מאומת ושישראל מסומנת ב-Geographic Permissions");
            break;
          }
        }
        s.callSid = null;
        if (!s.stopped) {
          log(`לא ענה נכון, מחייגת שוב בעוד ${RETRY_GAP_MS / 1000} שניות`);
          await sleep(RETRY_GAP_MS);
        }
      }
      if (s.stopped === "ack" && mode === "talk") {} // שיחת נפש: לא שולחים הודעה
      else if (s.stopped === "ack") await wakeHooks.notify(`☀️ בוקר טוב! ענית נכון בשיחה (אחרי ${s.attempts} ${s.attempts === 1 ? "שיחה" : "שיחות"}), אז הפסקתי לחייג.`);
      else if (!s.stopped) {
        log(`הפסקתי אחרי ${s.attempts} ניסיונות בלי תשובה`);
        await wakeHooks.notify(mode === "talk" ? `📞 ניסיתי להתקשר ${s.attempts} פעמים ולא ענית. אני כאן כשתרצה.` : `⏰ חייגתי ${s.attempts} פעמים ולא ענית על השאלה. הפסקתי לחייג.`);
      }
    } catch (e) {
      log(`נכשלה: ${e.message}`);
      await wakeHooks.notify(`⚠️ שיחת ההשכמה נכשלה: ${e.message}`).catch(() => {});
    } finally {
      if (active === s) active = null;
    }
  })();
  return mode === "talk" ? "מתקשרת אליך עכשיו" : "מחייגת עכשיו";
}

// ---------- השכמות מתוזמנות ----------
// days: ימים בשבוע שבהם מחייגים (0=ראשון ... 6=שבת, לפי שעון ישראל). בלי days = כל יום
export function addWakeup(atIso, daily = false, note = "", days = null) {
  const at = Date.parse(atIso);
  if (Number.isNaN(at)) throw new Error("פורמט זמן לא תקין");
  if (at < Date.now() - 60_000) throw new Error("השעה הזו כבר עברה");
  // אותה שעה כבר קבועה? לא יוצרים כפילות (אחרת הוא יקבל שתי שיחות באותו בוקר)
  const dup = wakeups.find((x) => Math.abs(x.at - at) < 60_000 && x.daily === Boolean(daily));
  if (dup) {
    // אותה שעה עם ימים אחרים: מעדכנים את הימים במקום להתעלם מהבקשה
    if (Array.isArray(days) && days.length) { dup.days = [...new Set(days.map(Number).filter((d) => d >= 0 && d <= 6))]; skipOffDays(dup); saveWakeups(); log(`עודכנה ל-${fmt(dup.at)}${repeatLabel(dup)}`); }
    return dup;
  }
  // "בוקר טוב יעקב" כבר נאמר בתחילת השיחה, אז לא חוזרים עליו בהערה
  note = String(note || "").replace(/בוקר טוב(,)? ?יעקב[,.]?|זו שיחת ההשכמה שלך\.?/g, "").trim();
  const w = { id: Math.random().toString(36).slice(2, 7), at, daily: Boolean(daily), note: note.slice(0, 120), ...(Array.isArray(days) && days.length ? { days: [...new Set(days.map(Number).filter((d) => d >= 0 && d <= 6))] } : {}) };
  skipOffDays(w);
  wakeups.push(w);
  saveWakeups();
  log(`נקבעה ל-${fmt(w.at)}${repeatLabel(w)}`);
  return w;
}
export function cancelWakeup(id) {
  if (id === "all") {
    const n = wakeups.length;
    wakeups.splice(0);
    saveWakeups();
    log(`בוטלו כל ההשכמות (${n})`);
    return n;
  }
  const i = wakeups.findIndex((w) => w.id === id);
  if (i < 0) return 0;
  const [w] = wakeups.splice(i, 1);
  saveWakeups();
  log(`בוטלה ההשכמה ${w.id} (${fmt(w.at)}${repeatLabel(w)})`);
  return 1;
}
// דילוג על פעם אחת (למשל "מחר אל תעירי אותי"), בלי למחוק את ההשכמה הקבועה
export function skipNextWakeup(id) {
  const w = id ? wakeups.find((x) => x.id === id) : [...wakeups].sort((a, b) => a.at - b.at)[0];
  if (!w) return null;
  w.skip = w.at;
  saveWakeups();
  log(`הבעלים ביקש לא לחייג ב-${fmt(w.at)}, אדלג רק על הפעם הזו`);
  return w;
}
// ביטול דילוג ("כן תעירי אותי מחר"), או השהיה/חידוש של השכמה קבועה
export function unskipWakeup(id) {
  const w = id ? wakeups.find((x) => x.id === id) : [...wakeups].sort((a, b) => a.at - b.at)[0];
  if (!w) return null;
  delete w.skip;
  delete w.paused;
  saveWakeups();
  log(`הבעלים ביקש כן לחייג ב-${fmt(w.at)}`);
  return w;
}
export function pauseWakeup(id, paused = true) {
  const w = wakeups.find((x) => x.id === id);
  if (!w) return null;
  if (paused) w.paused = true; else delete w.paused;
  saveWakeups();
  log(`${paused ? "הושהתה" : "חודשה"} ההשכמה ${w.id} (${fmt(w.at)}${repeatLabel(w)})`);
  return w;
}
export const listWakeups = () => wakeups.map((w) => `${w.id}: הבאה ב-${fmt(w.at)}${repeatLabel(w)}${w.skip === w.at ? " · בפעם הזו מדלגת (הבעלים ביקש)" : ""}${w.paused ? " · מושהית, לא מחייגת עד שיבקש" : ""}${w.note ? ` - ${w.note}` : ""}`);

const ilDay = (ts) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(new Date(ts).toLocaleString("en-US", { timeZone: "Asia/Jerusalem", weekday: "short" }));
// מקדם את השעה הבאה ליום שמותר לחייג בו (למשל מדלג על שבת)
function skipOffDays(w) {
  if (!w.daily || !w.days) return;
  for (let i = 0; i < 7 && !w.days.includes(ilDay(w.at)); i++) w.at += 24 * 3600_000;
}
const DAY_NAMES = ["א'", "ב'", "ג'", "ד'", "ה'", "ו'", "ש'"];
const repeatLabel = (w) => (w.daily ? (w.days ? ` (ימים ${w.days.map((d) => DAY_NAMES[d]).join(",")})` : " (כל יום)") : "");

export function checkWakeups() {
  const due = wakeups.filter((w) => w.at <= Date.now());
  if (!due.length) return;
  for (const w of due) {
    if (w.paused) log(`לא חייגתי ב-${fmt(w.at)}: ההשכמה מושהית`);
    else if (w.skip === w.at) log(`לא חייגתי ב-${fmt(w.at)}: הבעלים ביקש לדלג על הפעם הזו`);
    else startWakeSession(w.note).catch((e) => (log(`לא יצאה: ${e.message}`), wakeHooks.notify(`⚠️ שיחת ההשכמה לא יצאה: ${e.message}`).catch(() => {})));
    delete w.skip;
    if (w.daily) {
      while (w.at <= Date.now()) w.at += 24 * 3600_000;
      skipOffDays(w);
    }
    else wakeups.splice(wakeups.indexOf(w), 1);
  }
  saveWakeups();
}
