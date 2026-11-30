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
export const wakeHooks = { ownerPhone: () => "", origin: () => "", notify: async () => {} };

const log = (t) => console.log(`⏰ שיחת השכמה: ${t}`);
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
    throw new Error(`Twilio: ${m}`.slice(0, 200));
  }
  return data;
}

const xml = (s) => String(s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);
// חשבון ניסיון לא מקבל Twiml ישירות, רק כתובת. השרת מחזיר את ההוראות ב-/wake/twiml
export function wakeTwiml(token) {
  const note = active && active.token === token ? active.note : "";
  return twiml(token, note);
}
function twiml(token, note) {
  const ack = `${wakeHooks.origin()}/wake/ack?w=${token}`;
  const say = `בוקר טוב יעקב. הגיע הזמן לקום.${note ? ` ${note}.` : ""} כדי לעצור את השיחות, לחץ אחת.`;
  const g = `<Gather numDigits="1" timeout="6" action="${xml(ack)}" method="POST"><Say voice="Google.he-IL-Standard-A" language="he-IL">${xml(say)}</Say></Gather>`;
  return `<Response>${g}${g}${g}<Say voice="Google.he-IL-Standard-A" language="he-IL">לא לחצת. אתקשר שוב עוד דקה.</Say></Response>`;
}

// ---------- סבב השכמה: מחייג עד שהבעלים לוחץ 1 ----------
let active = null; // { token, attempts, callSid, stopped, note }

export function ackWake(token, digits) {
  if (!active || !token || token !== active.token) return false;
  if (String(digits || "").trim() !== "1") return (log(`נלחץ ${digits || "כלום"} (לא 1), ממשיכה`), false);
  active.stopped = "ack";
  log("הבעלים לחץ 1 – עוצרת");
  return true;
}
export function stopActiveWake() {
  if (!active) return false;
  active.stopped = "cancel";
  if (active.callSid) twilio(`Calls/${active.callSid}.json`, { method: "POST", form: { Status: "completed" } }).catch(() => {});
  return true;
}
export const wakeStatus = () => (active ? { attempts: active.attempts, note: active.note } : null);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function startWakeSession(note = "") {
  if (!twilioReady()) throw new Error("Twilio עוד לא מחובר. צריך להדביק את הפרטים בעמוד ההגדרות של היועצת");
  const to = twilioCfg.to || "+" + String(wakeHooks.ownerPhone() || "").replace(/\D/g, "");
  if (to.length < 9) throw new Error("לא ידוע המספר של הבעלים");
  if (!wakeHooks.origin()) throw new Error("השרת עוד לא יודע את הכתובת הציבורית שלו. פתח פעם אחת את עמוד ההגדרות");
  if (active) return "כבר יש שיחת השכמה פעילה";
  const s = (active = { token: crypto.randomBytes(12).toString("hex"), attempts: 0, callSid: null, stopped: null, note });
  (async () => {
    try {
      while (!s.stopped && s.attempts < MAX_ATTEMPTS) {
        s.attempts++;
        log(`מחייגת (ניסיון ${s.attempts} מתוך ${MAX_ATTEMPTS})`);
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
          log(`לא נלחץ 1, מחייגת שוב בעוד ${RETRY_GAP_MS / 1000} שניות`);
          await sleep(RETRY_GAP_MS);
        }
      }
      if (s.stopped === "ack") await wakeHooks.notify(`☀️ בוקר טוב! ענית ולחצת 1 (אחרי ${s.attempts} ${s.attempts === 1 ? "שיחה" : "שיחות"}). הפסקתי לחייג.`);
      else if (!s.stopped) await wakeHooks.notify(`⏰ חייגתי ${s.attempts} פעמים ולא לחצת 1. הפסקתי לחייג.`);
    } catch (e) {
      log(`נכשלה: ${e.message}`);
      await wakeHooks.notify(`⚠️ שיחת ההשכמה נכשלה: ${e.message}`).catch(() => {});
    } finally {
      if (active === s) active = null;
    }
  })();
  return "מחייגת עכשיו";
}

// ---------- השכמות מתוזמנות ----------
export function addWakeup(atIso, daily = false, note = "") {
  const at = Date.parse(atIso);
  if (Number.isNaN(at)) throw new Error("פורמט זמן לא תקין");
  if (at < Date.now() - 60_000) throw new Error("השעה הזו כבר עברה");
  const w = { id: Math.random().toString(36).slice(2, 7), at, daily: Boolean(daily), note: String(note || "").slice(0, 120) };
  wakeups.push(w);
  saveWakeups();
  log(`נקבעה ל-${fmt(w.at)}${w.daily ? " (כל יום)" : ""}`);
  return w;
}
export function cancelWakeup(id) {
  if (id === "all") {
    const n = wakeups.length;
    wakeups.splice(0);
    saveWakeups();
    return n;
  }
  const i = wakeups.findIndex((w) => w.id === id);
  if (i < 0) return 0;
  wakeups.splice(i, 1);
  saveWakeups();
  return 1;
}
export const listWakeups = () => wakeups.map((w) => `${w.id}: ${fmt(w.at)}${w.daily ? " (כל יום)" : ""}${w.note ? ` - ${w.note}` : ""}`);

export function checkWakeups() {
  const due = wakeups.filter((w) => w.at <= Date.now());
  if (!due.length) return;
  for (const w of due) {
    startWakeSession(w.note).catch((e) => wakeHooks.notify(`⚠️ שיחת ההשכמה לא יצאה: ${e.message}`).catch(() => {}));
    if (w.daily) while (w.at <= Date.now()) w.at += 24 * 3600_000;
    else wakeups.splice(wakeups.indexOf(w), 1);
  }
  saveWakeups();
}
