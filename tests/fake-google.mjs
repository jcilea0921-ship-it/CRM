// A small stand-in for Google Sheets, Calendar and Apps Script, so the real source files run
// unmodified on this computer. Formulas are calculated by HyperFormula, not faked.
import { readdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import vm from "node:vm";
import { HyperFormula } from "hyperformula";

const toSerial = (d) => (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) - Date.UTC(1899, 11, 30)) / 86400000;
const pad = (n) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Formatting calls that don't affect data return the same object, like Google's do.
const chain = (target) => new Proxy(target, { get: (t, p, self) => (p in t ? t[p] : typeof p === "symbol" ? undefined : () => self) });

export function createWorld({ src = new URL("../src/", import.meta.url), name = "Metivus CRM" } = {}) {
  const hf = HyperFormula.buildEmpty({ licenseKey: "gpl-v3", nullDate: { year: 1899, month: 12, day: 30 } });
  const sheets = [];
  const store = new Map();
  const events = new Map();
  const world = { hf, sheets, props: store, events, toasts: [], alerts: [], invitations: [], secrets: {}, calendarDown: false, protectedCount: 0 };
  let nextId = 1000;

  class Sheet {
    constructor(name) { this.name = name; this.id = nextId++; this.cells = []; this.formulas = new Map(); this.notes = new Map(); this.hidden = false; this.maxRows = 1000; this.maxCols = 26; this.hid = hf.getSheetId(hf.addSheet(name)); this.charts = []; }
    put(r, c, v) {
      while (this.cells.length < r) this.cells.push([]);
      let input = v;
      this.formulas.delete(`${r},${c}`);
      if (typeof v === "string" && v.startsWith("'")) { this.cells[r - 1][c - 1] = v.slice(1); input = v; }
      else if (typeof v === "string" && v.startsWith("=")) {
        this.formulas.set(`${r},${c}`, v);
        this.cells[r - 1][c - 1] = undefined;
        input = v.replace(/\$([A-Z]+)\$2:\$\1(?![A-Z$\d])/g, "$$$1$$2:$$$1$$1000");
      } else { this.cells[r - 1][c - 1] = v; input = v instanceof Date ? toSerial(v) : v === "" ? null : typeof v === "string" ? `'${v}` : v; }
      if (!hf.isEvaluationSuspended()) hf.suspendEvaluation();   // Recalculate once, when a formula is next read.
      hf.setCellContents({ sheet: this.hid, row: r - 1, col: c - 1 }, input);
    }
    get(r, c) {
      if (this.formulas.has(`${r},${c}`)) {
        if (hf.isEvaluationSuspended()) hf.resumeEvaluation();
        const v = hf.getCellValue({ sheet: this.hid, row: r - 1, col: c - 1 });
        if (v && typeof v === "object") throw new Error(`Formula error ${v.value} at ${this.name} R${r}C${c}: ${this.formulas.get(`${r},${c}`)}`);
        return v ?? "";
      }
      return this.cells[r - 1]?.[c - 1] ?? "";
    }
    // Moves everything below a row down, and points formulas at the new places, as Sheets does.
    shift(at, n) {
      const all = [];
      for (let r = 1; r <= this.maxRows - n; r++) for (let c = 1; c <= this.maxCols; c++) { const v = this.formulas.get(`${r},${c}`) ?? this.cells[r - 1]?.[c - 1]; if (v !== undefined && v !== "") all.push([r, c, v]); }
      all.forEach(([r, c]) => this.put(r, c, ""));
      const move = (f) => f.replace(/(?<![!$A-Z:'])([A-Z]{1,2})(\d+)(?![\d(])/g, (m, a, b) => (Number(b) > at ? a + (Number(b) + n) : m));
      all.forEach(([r, c, v]) => this.put(r > at ? r + n : r, c, typeof v === "string" && v.startsWith("=") ? move(v) : typeof v === "string" && /^[=+@-]/.test(v) ? `'${v}` : v));
    }
    facade() {
      const s = this;
      return (s.api ??= chain({
        raw: s,
        getName: () => s.name, setName(n) { hf.renameSheet(s.hid, n); s.name = n; return this; }, getSheetId: () => s.id,
        getLastRow: () => { for (let r = s.cells.length; r > 0; r--) if (s.cells[r - 1].some((v) => v !== "" && v !== undefined) || [...s.formulas.keys()].some((k) => k.startsWith(`${r},`))) return r; return 0; },
        getLastColumn: () => Math.max(0, ...s.cells.map((r) => r.length), ...[...s.formulas.keys()].map((k) => Number(k.split(",")[1]))),
        getMaxRows: () => s.maxRows, getMaxColumns: () => s.maxCols,
        insertRowsAfter: (at, n) => { s.maxRows += n; if (at < s.cells.length) s.shift(at, n); }, insertColumnsAfter: (_, n) => { s.maxCols += n; }, deleteColumns: (_, n) => { s.maxCols -= n; }, deleteRows: (_, n) => { s.maxRows -= n; },
        getRange: (...a) => range(s, ...a), getCharts: () => s.charts, insertChart: (c) => s.charts.push(c), removeChart: (c) => { s.charts = s.charts.filter((x) => x !== c); },
        newChart: () => { const b = chain({ build: () => ({ type: "chart" }) }); return b; },
        hideSheet() { s.hidden = true; return this; }, showSheet() { s.hidden = false; return this; }, isSheetHidden: () => s.hidden,
        protect: () => { world.protectedCount++; return chain({}); }, getFilter: () => s.filter ?? null, clear: () => { s.cells = []; },
        getRowGroupDepth: () => 0, getColumnGroupDepth: () => 0, getProtections: () => [], getConditionalFormatRules: () => [], setConditionalFormatRules: () => {}, getColumnGroup: () => ({ collapse() { s.collapsed = true; } }), getActiveRange: () => null,
      }));
    }
  }

  // Like Sheets, a write that breaks a "reject input" rule throws. Blank is always allowed.
  function checkRule(s, c, v) {
    const rule = s.rules?.get(c);
    if (!rule || rule.loose || v === "" || v === null || v === undefined || (typeof v === "string" && v.startsWith("="))) return;
    const ok = rule.kind === "list" ? rule.list.includes(v) : rule.kind === "date" ? v instanceof Date : rule.kind === "min" ? typeof v === "number" && v >= rule.min : typeof v === "boolean";
    if (!ok) throw new Error(`Validation would reject ${JSON.stringify(v)} in ${s.name} column ${c}`);
  }
  const newRule = () => { const r = { loose: true }; const b = chain({
    requireValueInList(l) { Object.assign(r, { kind: "list", list: [...l] }); return b; }, requireDate() { r.kind = "date"; return b; }, requireNumberGreaterThanOrEqualTo(n) { Object.assign(r, { kind: "min", min: n }); return b; },
    requireCheckbox() { Object.assign(r, { kind: "check", loose: false }); return b; }, setAllowInvalid(x) { r.loose = x; return b; }, build: () => r }); return b; };

  function range(s, r, c, h = 1, w = 1) {
    if (typeof r === "string") {
      const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(r);
      const col = (x) => [...x].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
      return range(s, Number(m[2]), col(m[1]), m[3] ? Number(m[4]) - Number(m[2]) + 1 : 1, m[3] ? col(m[3]) - col(m[1]) + 1 : 1);
    }
    if (!(r > 0 && c > 0 && h > 0 && w > 0) || c + w - 1 > s.maxCols || r + h - 1 > s.maxRows) throw new Error(`Range outside ${s.name}: ${r},${c},${h},${w}`);
    const self = chain({
      getSheet: () => s.facade(), getRow: () => r, getColumn: () => c, getLastRow: () => r + h - 1, getLastColumn: () => c + w - 1,
      getValues: () => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => s.get(r + i, c + j))),
      getValue: () => s.get(r, c),
      setValues(v) { if (v.length !== h || v.some((x) => x.length !== w)) throw new Error(`setValues size mismatch on ${s.name}`); v.forEach((row, i) => row.forEach((x, j) => { checkRule(s, c + j, x); s.put(r + i, c + j, x); })); return self; },
      setDataValidation(rule) { s.rules ??= new Map(); for (let j = 0; j < w; j++) s.rules.set(c + j, rule); return self; },
      setValue(v) { checkRule(s, c, v); s.put(r, c, v); return self; }, setFormula(v) { s.put(r, c, v); return self; },
      setNumberFormats(v) { if (v.length !== h) throw new Error("setNumberFormats size mismatch"); s.formats = v.map((x) => x[0]); return self; },
      setNote(n) { s.notes.set(`${r},${c}`, n); return self; }, getNote: () => s.notes.get(`${r},${c}`) ?? "",
      protect: () => { world.protectedCount++; return chain({}); },
    });
    return self;
  }

  const ss = chain({
    getSheetByName: (n) => sheets.find((s) => s.name === n)?.facade() ?? null, getSheets: () => sheets.map((s) => s.facade()),
    insertSheet(n, i) { const s = new Sheet(n); sheets.splice(i ?? sheets.length, 0, s); return s.facade(); },
    getName: () => name, getSpreadsheetTimeZone: () => "America/New_York", toast: (m) => world.toasts.push(m),
    setActiveSheet(s) { world.active = s.raw; return s; }, getActiveSheet: () => world.active.facade(),
    moveActiveSheet(pos) { const i = sheets.indexOf(world.active); sheets.splice(i, 1); sheets.splice(pos - 1, 0, world.active); },
    getRange(a1) { const n = /^'(.+)'!/.exec(a1)[1]; if (!sheets.some((x) => x.name === n)) throw new Error(`No tab called ${n}`); return chain({}); },
  });

  const properties = { getProperty: (k) => store.get(k) ?? null, setProperty(k, v) { store.set(k, v); return this; }, deleteProperty(k) { store.delete(k); return this; } };
  const cache = new Map();
  const formatDate = (d, _tz, f) => {
    const h = d.getHours();
    const known = {
      "yyyy-MM-dd HH:mm:ss": `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(h)}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
      "yyyy-MM-dd": `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, "MMM d, yyyy": `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`,
      "EEE, MMM d": `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`,
      "h:mm a": `${h % 12 || 12}:${pad(d.getMinutes())} ${h < 12 ? "AM" : "PM"}`,
    };
    return known[f] ?? `${known["MMM d, yyyy"]} ${known["h:mm a"]}`;
  };

  // Calendar: keeps a numbered change list so sync tokens behave like the real thing.
  const changes = [];
  world.putEvent = (ev) => { events.set(ev.id, { ...events.get(ev.id), ...ev }); changes.push(ev.id); };
  const Calendar = { Events: {
    list(_id, o) {
      if (world.calendarDown) throw new Error("Calendar unavailable");
      if (o.syncToken === "expired") throw new Error("410 Sync token is no longer valid, a full sync is required.");
      const ids = o.syncToken ? [...new Set(changes.slice(Number(o.syncToken)))] : [...events.keys()];
      return { items: ids.map((i) => structuredClone(events.get(i))), nextSyncToken: String(changes.length) };
    },
    insert(ev, _id, o) {
      if (events.has(ev.id)) throw new Error("409 The requested identifier already exists.");
      const made = { ...structuredClone(ev), status: "confirmed", hangoutLink: "https://meet.google.com/test-link" };
      world.putEvent(made);
      if (o.sendUpdates === "all") world.invitations.push(ev.id);
      return structuredClone(events.get(ev.id));
    },
    get: (_id, id) => structuredClone(events.get(id)),
  } };

  const ui = { alert: (...a) => { world.alerts.push(a.filter((x) => typeof x === "string").join("\n")); return world.answer ?? "OK"; }, showModalDialog: (html) => { world.dialog = html; }, ButtonSet: {}, Button: { OK: "OK" } };
  ui.createMenu = () => { const m = { addItem: (label, fn) => { (world.menu ??= []).push(fn); return m; }, addSeparator: () => m, addSubMenu: () => m, addToUi: () => m }; return m; };
  const sandbox = {
    Date, JSON, Math, console, structuredClone, Object, Array, Error, String, Number,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, flush() {}, getUi: () => ui, newConditionalFormatRule: () => chain({}), newDataValidation: newRule, newFilterCriteria: () => chain({}),
      ProtectionType: {}, BorderStyle: {}, WrapStrategy: {}, GroupControlTogglePosition: {} },
    Charts: { ChartType: {} }, Calendar,
    PropertiesService: { getDocumentProperties: () => properties, getScriptProperties: () => ({ getProperty: (k) => world.secrets[k] ?? null }) },
    LockService: { getDocumentLock: () => ({ tryLock: () => !world.locked, releaseLock() {} }), getScriptLock: () => ({ tryLock: () => !world.reading, releaseLock() {} }) },
    CacheService: { getDocumentCache: () => ({ get: (k) => cache.get(k) ?? null, put: (k, v) => cache.set(k, v) }) },
    Session: { getActiveUser: () => ({ getEmail: () => "tester@example.com" }), getEffectiveUser: () => ({ getEmail: () => "tester@example.com" }) },
    Utilities: { getUuid: randomUUID, formatDate, sleep() {} }, HtmlService: { createHtmlOutput: (h) => chain({ html: h, setWidth() { return this; }, setHeight() { return this; } }) }, UrlFetchApp: { fetch: (url, o) => world.fetch(url, o) }, ScriptApp: { getProjectTriggers: () => [] },
  };
  vm.createContext(sandbox);
  world.load = (dir) => { for (const f of readdirSync(dir).filter((x) => x.endsWith(".js")).sort()) vm.runInContext(readFileSync(new URL(f, dir), "utf8"), sandbox, { filename: f }); };
  world.load(src);
  world.crm = sandbox;
  world.ss = ss;

  // Types a value the way a person would, then fires the same edit event Google sends.
  world.edit = (tab, row, header, value) => {
    const key = sandbox.keyForTab(tab), col = sandbox.colIndex(key, header), sheet = ss.getSheetByName(tab), oldValue = sheet.raw.get(row, col);
    sheet.raw.put(row, col, value);
    sandbox.CACHE = {};
    sandbox.onEdit({ range: sheet.getRange(row, col), oldValue: oldValue === "" ? undefined : oldValue, value });
    sandbox.CACHE = {};
  };
  world.rows = (key) => { sandbox.CACHE = {}; return sandbox.rows(key); };
  return world;
}

// The spreadsheet as it was before the redesign, with invented businesses.
export function seedOldCrm(world) {
  const { ss } = world;
  const raw = ss.insertSheet("Questionnaire Leads");
  const fill = (s, values) => values.forEach((r, i) => r.forEach((v, j) => v !== "" && s.raw.put(i + 1, j + 1, v)));
  fill(raw, [["Timestamp", "Business Name", "Email", "Full Name", "Phone", "Answers"],
    [new Date(2026, 11, 2, 2, 43, 52), "Harbor Dental", "sam@harbordental.example", "Sam Reed", "6035550101", "Industry: Healthcare\nsize: 26–50\ndescription: A practice.\n\nWe do two things:\n\nCleaning: yes\nimprovements: Scheduling and coordination\nwebsite: https://harbordental.example\nbusiness-location: New Hampshire"],
    ["2026-12-08 21:11:52", "Northside Music", "lee@gmail.com", "Lee Park", "6035550102", "industry: Music\nsize: 2–10\nsoftware: Google Workspace (Gmail, Sheets, Drive, etc.)\nnotes: =not a formula"]]);
  fill(ss.insertSheet("Deal Flow"), [["Business Name", "Full Name", "Stage", "Meeting Date", "Presentation Date", "One-time Value", "Monthly Recurring", "$ Collected", "Notes"],
    ["Harbor Dental", "Sam Reed", "Research Phase", new Date(2026, 11, 16), new Date(2026, 11, 28), 0, 0, 0], ["Northside Music", "Lee Park", "Met With", new Date(2026, 11, 15), "", 0, 0, 0, "Prefers texts"]]);
  fill(ss.insertSheet("Services & Sales"), [["Business", "Service", "Custom Price", "Recurring", "Price", "Billing", "Start Date", "$ Collected", "Notes", "", "", "Service", "Standard Price", "Billing"],
    ["", "", "", "", "", "", "", "", "", "", "", "Readiness Assessment", 500, "One-time"], ["", "", "", "", "", "", "", "", "", "", "", "Implementation", 3000, "One-time"], ["", "", "", "", "", "", "", "", "", "", "", "Ongoing Relationship", 1000, "Monthly"]]);
  fill(ss.insertSheet("Dashboard"), [["", "Old dashboard"]]);
  fill(ss.insertSheet("Outreach"), [["Business Name", "Email", "Phone", "Contact Method", "Date Reached Out", "Next Follow-Up", "Stage"], ["Elm Bakery", "ana@elmbakery.example", "6035550103", "Phone", new Date(2026, 10, 1), new Date(2027, 1, 1), "Contacted"]]);
}

// Adds a row exactly the way the website's backend does.
export function submitQuestionnaire(world, { at, business, email, name = "", phone = "", answers = {}, json = true }) {
  const raw = world.ss.getSheetByName("Questionnaire Leads"), row = raw.getLastRow() + 1;
  const text = Object.entries(answers).filter(([k]) => k !== "full-name" && k !== "phone").map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`).join("\n");
  [at, business, email, name, phone, text, json ? randomUUID() : "", json ? JSON.stringify(answers) : ""].forEach((v, i) => raw.raw.put(row, i + 1, v === "" ? "" : `'${v}`));   // RAW: always text
}
