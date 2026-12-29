import assert from "node:assert/strict";
import { test, mock } from "node:test";
import { createWorld, seedOldCrm, submitQuestionnaire } from "./fake-google.mjs";

process.env.TZ = "America/New_York";
const at = (iso) => mock.timers.setTime(new Date(iso).getTime());
mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-23T09:00:00-05:00") });

function start(seed = seedOldCrm) {
  at("2026-12-23T09:00:00-05:00");
  const w = createWorld();
  seed(w);
  w.result = w.crm.buildCrm();
  w.crm.props().setProperty("calendarId", "test@example.com");
  w.sync = () => { w.problems = w.crm.syncAll(); w.crm.CACHE = {}; };
  w.dash = (a1) => w.ss.getSheetByName("Dashboard").getRange(a1).getValue();
  w.one = (key, test) => { const hits = w.rows(key).filter(test); assert.equal(hits.length, 1, `expected one ${key} row, found ${hits.length}`); return hits[0]; };
  w.tasks = (who) => w.crm.buildTasks(w.crm.readDb(), w.crm.today()).filter((t) => t.owner === who);
  return w;
}
const guest = (email) => [{ email: "founder@metivus.example" }, { email }];
const plain = (x) => JSON.parse(JSON.stringify(x));

test("migration keeps every original value and leaves the website tab alone", () => {
  const w = start();
  assert.equal(w.result.failed, 0);
  assert.ok(w.result.checked > 40);
  assert.equal(w.ss.getSheets()[0].getName(), "Questionnaire Leads");
  assert.deepEqual(plain(w.sheets.filter((s) => !s.hidden).map((s) => s.name)), ["Dashboard", "Leads", "Deal Flow", "Clients & Services", "Invoices", "Outreach"]);
  assert.equal(w.ss.getSheetByName("Original Deal Flow").getRange(2, 3).getValue(), "Research Phase");
  const harbor = w.one("deals", (d) => d.Business === "Harbor Dental");
  assert.equal(harbor["Current Stage"], "Research Phase");
  assert.equal(harbor["Presentation Date"].getDate(), 28);
  const north = w.one("deals", (d) => d.Business === "Northside Music");
  assert.equal(north["Current Stage"], "Discovery Meeting Completed");
  assert.equal(north.Notes, "Prefers texts");
  assert.equal(w.rows("prices").length, 3);
  assert.equal(w.one("outreach", () => true).Status, "Reached Out");
  assert.equal(w.dash("F12"), 0, "no money is invented");
});

test("a multi-line answer is not split, and answers cannot run as formulas", () => {
  const w = start();
  const harbor = w.one("leads", (l) => l["Business Name"] === "Harbor Dental");
  assert.match(harbor["Full Answers"], /We do two things:\n\nCleaning: yes/);
  assert.equal(harbor.Location, "New Hampshire");
  submitQuestionnaire(w, { at: "2026-12-23 15:00:00", business: "=IMPORTXML(1)", email: "x@evil.example", name: "+1", answers: { website: "=HYPERLINK(1)" } });
  w.sync();
  const lead = w.one("leads", (l) => l.Email === "x@evil.example");
  assert.equal(lead["Business Name"], "=IMPORTXML(1)");
  assert.equal(lead.Website, "=HYPERLINK(1)");
});

test("undo restores the original tabs", () => {
  const w = start();
  w.crm.undoSetup();
  assert.equal(w.ss.getSheetByName("Deal Flow").getRange(2, 3).getValue(), "Research Phase");
  assert.equal(w.ss.getSheetByName("Outreach").getRange(1, 7).getValue(), "Stage");
  assert.equal(w.ss.getSheets()[0].getName(), "Questionnaire Leads");
});

test("if setup fails halfway, the original tabs come back", () => {
  const w = createWorld();
  seedOldCrm(w);
  w.ss.setActiveSheet(w.ss.getSheetByName("Deal Flow"));
  w.crm.buildDashboard = () => { throw new Error("Google said no"); };
  w.crm.setupCrm();
  assert.match(w.alerts.at(-1), /original tabs are back[\s\S]*Google said no/);
  assert.equal(w.ss.getSheetByName("Deal Flow").getRange(2, 3).getValue(), "Research Phase");
  assert.equal(w.ss.getSheetByName("Leads"), null, "setup can be run again");
});

test("setup refuses to run if the website tab is not first", () => {
  assert.throws(() => start((w) => { w.ss.insertSheet("Something Else"); w.ss.insertSheet("Questionnaire Leads"); }), /must be the first tab/);
});

test("the full journey, from questionnaire to final maintenance payment", () => {
  const w = start();
  submitQuestionnaire(w, { at: "2026-12-23 14:30:00", business: "Test Co", email: "pat@testco.example", name: "Pat Lee", phone: "(603) 555-0199",
    answers: { industry: "Plumbing", size: "11–25", software: ["QuickBooks", "Other / Additional"], "software-other": "ServiceTitan", "brand-new-question": "Still captured", "full-name": "Pat Lee" } });
  w.sync();
  const lead = w.one("leads", (l) => l["Business Name"] === "Test Co");
  assert.equal(lead.Source, "Website");
  assert.equal(lead["Lead Status"], "Questionnaire Completed");
  assert.equal(lead["Assigned To"], "Joe");
  for (const text of ["Plumbing", "11–25", "QuickBooks, Other / Additional", "ServiceTitan", "Brand new question: Still captured"]) assert.ok(lead["Full Answers"].includes(text), text);
  const deal = () => w.one("deals", (d) => d.Business === "Test Co");
  assert.equal(deal()["Current Stage"], "Filled Out Questionnaire");
  assert.ok(w.tasks("Joe").some((t) => t.business === "Test Co" && /contact the lead/.test(t.action) && t.priority === "Today"));

  w.edit("Deal Flow", deal()._row, "Current Stage", "Reached Out");
  assert.equal(deal()["Next Action"], "Follow up");

  // Discovery meeting, booked in Google Calendar, then moved.
  w.putEvent({ id: "ev1", status: "confirmed", summary: "Metivus discovery call", start: { dateTime: "2026-12-28T10:00:00-05:00" }, end: { dateTime: "2026-12-28T10:30:00-05:00" }, attendees: guest("PAT@testco.example"), hangoutLink: "https://meet.google.com/abc" });
  w.sync();
  assert.equal(deal()["Current Stage"], "Meeting Scheduled");
  assert.equal(deal()["Meeting Date"].getDate(), 28);
  w.putEvent({ id: "ev1", start: { dateTime: "2026-12-29T14:00:00-05:00" }, end: { dateTime: "2026-12-29T14:30:00-05:00" } });
  w.sync();
  const meeting = w.one("meetings", (m) => m["Event ID"] === "ev1");
  assert.equal(meeting.Start.getDate(), 29);
  assert.match(meeting.History, /Moved from/);
  assert.equal(deal()["Meeting Date"].getDate(), 29);
  assert.equal(deal()["Meeting Time"], "2:00 PM");
  assert.equal(w.dash("D64"), "Harbor Dental", "a presentation typed for Dec 28 comes first");
  assert.equal(w.dash("B65").getDate(), 29);
  assert.equal(w.dash("D65"), "Test Co");

  at("2026-12-30T09:00:00-05:00");
  w.sync();
  assert.equal(deal()["Current Stage"], "Meeting Scheduled", "time passing never advances a deal");
  for (const stage of ["Discovery Meeting Completed", "Research Phase"]) w.edit("Deal Flow", deal()._row, "Current Stage", stage);
  assert.equal(deal()["Assigned To"], "Jake");
  assert.ok(w.tasks("Jake").some((t) => t.business === "Test Co" && /technical/.test(t.action)));
  w.edit("Deal Flow", deal()._row, "Current Stage", "Building Presentation");
  assert.ok(["Joe", "Jake"].every((p) => w.tasks(p).some((t) => t.business === "Test Co")));
  w.putEvent({ id: "ev2", status: "confirmed", summary: "Presentation for Test Co", start: { dateTime: "2027-01-05T13:00:00-05:00" }, end: { dateTime: "2027-01-05T14:00:00-05:00" }, attendees: guest("pat@testco.example") });
  w.sync();
  assert.equal(deal()["Current Stage"], "Presentation Scheduled");

  at("2027-01-06T09:00:00-05:00");
  w.edit("Deal Flow", deal()._row, "One-Time Value", 2500);
  w.edit("Deal Flow", deal()._row, "Monthly Value", 100);
  assert.equal(w.dash("F15"), 2500, "an open deal is only money we might earn");
  assert.equal(w.dash("F12"), 0);
  w.edit("Deal Flow", deal()._row, "Current Stage", "Deal Won");
  const project = () => w.one("services", (s) => s.Business === "Test Co");
  assert.equal(project()["Deal ID"], deal()["Deal ID"]);
  assert.equal(project()["Customer ID"], lead["Customer ID"]);
  w.edit("Clients & Services", project()._row, "Service Purchased", "Implementation");
  assert.equal(project()["One-Time Price"], 2500, "the agreed price is not replaced by the standard price");
  w.edit("Clients & Services", project()._row, "Months", 6);
  w.edit("Clients & Services", project()._row, "Monthly Start", new Date(2027, 1, 1));
  assert.equal(w.rows("invoices").find((i) => i.Type === "One-time").Description, "Implementation", "the invoice names the service");
  assert.equal(project()["Total Contract Value"], 3100);
  assert.equal(w.dash("D15"), 3100);
  assert.equal(w.dash("F12"), 0, "a contract is not collected money");
  const mine = () => w.rows("invoices").filter((i) => i.Business === "Test Co");
  assert.equal(mine().length, 7);
  w.sync(); w.sync();
  assert.equal(mine().length, 7, "syncing again never bills twice");

  const upfront = () => mine().find((i) => i.Type === "One-time");
  assert.equal(upfront()["Payment Status"], "Not Invoiced");
  assert.equal(w.dash("H12"), 0, "an unsent invoice is not owed yet");
  assert.ok(w.tasks("Joe").some((t) => /Send invoice/.test(t.action)));
  w.edit("Invoices", upfront()._row, "Sent?", true);
  assert.equal(upfront()["Date Sent"].getDate(), 6);
  assert.equal(upfront()["Payment Status"], "Unpaid");
  assert.equal(w.dash("H12"), 2500);
  assert.equal(w.dash("F12"), 0, "a sent invoice is not collected money");
  assert.equal(w.crm.submitForm("payment", { invoice: upfront()["Invoice Number"], type: "Payment", amount: "$1,000", date: "2027-01-08", method: "Check" }, "n1").message, "Payment of $1,000 saved. $1,500 still owed.");
  assert.equal(upfront()["Payment Status"], "Partially Paid");
  assert.equal(w.dash("H12"), 1500);
  w.crm.submitForm("payment", { invoice: upfront()["Invoice Number"], type: "Payment", amount: "1500", date: "2027-01-12", method: "ACH" }, "n2");
  w.crm.submitForm("payment", { invoice: upfront()["Invoice Number"], type: "Payment", amount: "1500", date: "2027-01-12", method: "ACH" }, "n2");
  assert.equal(upfront()["Payment Status"], "Paid in Full");
  assert.equal(upfront()["Remaining Balance"], 0);
  assert.equal(w.dash("F12"), 2500, "upfront money collected, counted once");
  assert.equal(project()["Still to Collect"], 600, "six future payments remain");
  assert.equal(w.rows("payments").length, 2, "each payment is kept separately");

  w.edit("Clients & Services", project()._row, "Project Status", "In Development");
  assert.equal(deal()["Current Stage"], "In Development");
  w.edit("Clients & Services", project()._row, "Project Status", "Delivered");
  assert.equal(deal()["Current Stage"], "Delivered");
  assert.equal(w.dash("L12"), 0, "monthly income has not started");

  for (let n = 1; n <= 6; n++) {
    at(`2027-0${n + 1}-01T09:00:00-04:00`);
    w.sync();
    assert.equal(w.dash("L12"), 100);
    const inv = mine().find((i) => i["Billing Period"] === `${n} of 6`);
    assert.equal(inv["Due Date"].getMonth(), n);
    w.edit("Invoices", inv._row, "Sent?", true);
    w.edit("Invoices", inv._row, "Add Payment", 100);
    w.edit("Invoices", inv._row, "Paid By", "Zelle");
    assert.equal(mine().find((i) => i["Billing Period"] === `${n} of 6`)["Add Payment"], "", "quick entry clears itself");
    assert.equal(project()["Still to Collect"], 600 - n * 100);
  }
  at("2027-08-01T09:00:00-04:00");
  w.sync();
  assert.equal(w.dash("L12"), 0, "recurring income stops when the agreement ends");
  assert.equal(w.dash("F12"), 3100);
  assert.equal(w.dash("B12"), 0, "nothing collected in August");
  assert.equal(w.dash("D12"), 3100);
  assert.equal(mine().length, 7);
  assert.ok(w.rows("payments").every((p) => p["Customer ID"] === lead["Customer ID"]));
  assert.deepEqual(plain(w.problems), []);
});

test("duplicate, repeat and shared-name questionnaires", () => {
  const w = start();
  const send = (o) => { submitQuestionnaire(w, o); w.sync(); };
  const base = { at: "2026-12-23 14:00:00", business: "Oak LLC", email: "a@oak.example", answers: { industry: "Law" } };
  send(base); send(base);
  assert.equal(w.rows("leads").filter((l) => l["Business Name"] === "Oak LLC").length, 1);
  assert.equal(w.rows("submissions").filter((s) => s.Business === "Oak LLC").length, 1);
  send({ ...base, at: "2026-12-24 14:00:00", answers: { industry: "Tax law" } });
  const lead = w.one("leads", (l) => l["Business Name"] === "Oak LLC");
  assert.match(lead["Full Answers"], /Law/); assert.match(lead["Past Submissions"], /Tax law/);
  assert.equal(w.rows("deals").filter((d) => d.Business === "Oak LLC").length, 1);
  send({ ...base, at: "2026-12-25 14:00:00", email: "b@oak.example" });
  assert.equal(w.one("customers", (c) => c.Business === "Oak LLC").Emails, "a@oak.example, b@oak.example", "a colleague joins the same business");
  send({ ...base, at: "2026-12-26 14:00:00", email: "someone@gmail.com" });
  assert.equal(w.rows("customers").filter((c) => c.Business === "Oak LLC").length, 2, "a name alone never merges");
  assert.ok(w.rows("review").some((r) => /Oak LLC/.test(r["What to Check"])));
  send({ at: "2026-12-27 14:00:00", business: "Bare Minimum", email: "m@bare.example" });
  assert.equal(w.one("leads", (l) => l["Business Name"] === "Bare Minimum").Phone, "");
});

test("a typed date with no calendar event still shows up, without a made-up time", () => {
  const w = start();
  const harbor = () => w.one("deals", (d) => d.Business === "Harbor Dental"), format = () => w.ss.getSheetByName("Deal Flow").raw.formats[harbor()._row - 2];
  w.crm.refreshDashboard();
  assert.equal(w.dash("B64"), "Mon, Dec 28 (no time set)");
  assert.equal(w.dash("D64"), "Harbor Dental");
  assert.equal(w.dash("J64"), "Not on calendar");
  assert.equal(format(), "mmm d, yyyy");
  w.edit("Deal Flow", harbor()._row, "Presentation Time", "2:30 PM");
  assert.equal(w.dash("B64").getHours(), 14);

  w.putEvent({ id: "p9", status: "confirmed", summary: "Presentation", start: { dateTime: "2026-12-28T15:00:00-05:00" }, end: { dateTime: "2026-12-28T16:00:00-05:00" }, attendees: guest("sam@harbordental.example") });
  w.sync();
  assert.equal(w.dash("J64"), "Scheduled");
  assert.equal(w.dash("B65"), "", "the calendar event replaces the typed date");
  assert.equal(format(), "mmm d, yyyy h:mm am/pm");
});

test("calendar: canceled, unrelated, uncertain, expired bookmark and outage", () => {
  const w = start();
  const harbor = () => w.one("deals", (d) => d.Business === "Harbor Dental");
  const when = { start: { dateTime: "2027-01-04T10:00:00-05:00" }, end: { dateTime: "2027-01-04T11:00:00-05:00" } };
  w.putEvent({ id: "p1", status: "confirmed", summary: "Harbor presentation", ...when, attendees: guest("sam@harbordental.example") });
  w.putEvent({ id: "me", status: "confirmed", summary: "Dentist", ...when });
  w.putEvent({ id: "friend", status: "confirmed", summary: "Dinner", ...when, attendees: guest("friend@gmail.com") });
  w.putEvent({ id: "maybe", status: "confirmed", summary: "Call with Northside Music", ...when });
  w.sync();
  assert.deepEqual(plain(w.rows("meetings").map((m) => m["Event ID"])), ["p1"]);
  assert.equal(w.rows("review").filter((r) => /Northside/.test(r["What to Check"])).length, 1);
  assert.ok(!w.rows("review").some((r) => /Dentist|Dinner/.test(r["What to Check"])), "personal events stay private");
  assert.equal(harbor()["Current Stage"], "Presentation Scheduled");

  w.putEvent({ id: "p1", status: "cancelled" });
  w.sync();
  assert.equal(w.one("meetings", () => true).Status, "Canceled");
  assert.equal(harbor()["Next Action"], "Reschedule the canceled presentation");
  assert.notEqual(harbor()["Current Stage"], "Lost");
  assert.equal(harbor()["Next Meeting"], "");
  assert.equal(w.dash("B64"), "No meetings in the next 7 days.");

  w.edit("Deal Flow", harbor()._row, "Current Stage", "Presentation Completed");
  assert.equal(harbor()["Next Action"], "Follow up and prepare the proposal", "the reschedule reminder clears once they move on");

  w.calendarDown = true;
  w.putEvent({ id: "p2", status: "confirmed", summary: "Follow up", ...when, attendees: guest("sam@harbordental.example") });
  submitQuestionnaire(w, { at: "2026-12-23 14:00:00", business: "During Outage", email: "o@out.example" });
  w.sync();
  assert.match(w.problems.join(), /Calendar unavailable/);
  assert.equal(w.rows("leads").filter((l) => l["Business Name"] === "During Outage").length, 1, "leads still arrive");
  w.calendarDown = false;
  w.props.set("calendarToken", "expired");
  w.sync();
  assert.equal(w.rows("meetings").length, 2, "caught up, no duplicates");
  assert.deepEqual(plain(w.problems), []);
});

test("scheduling from the CRM previews first, never duplicates, and invites only when asked", () => {
  const w = start();
  const customer = w.one("customers", (c) => c.Business === "Harbor Dental")["Customer ID"];
  const f = (invite) => ({ customer, type: "Technical meeting", date: "2027-07-08", time: "10:00", minutes: "30", invite });
  const preview = w.crm.submitForm("meeting", f("yes"), "aa-11");
  assert.match(preview.preview, /will email an invitation/);
  assert.equal(w.events.size, 0);
  w.crm.submitForm("meeting", f("no"), "aa-11", true);
  w.crm.submitForm("meeting", f("no"), "aa-11", true);
  w.sync();
  assert.equal(w.events.size, 1);
  assert.equal(w.invitations.length, 0);
  const m = w.one("meetings", () => true);
  assert.equal(m["Assigned To"], "Jake");
  assert.equal([...w.events.values()][0].start.dateTime, "2027-07-08T14:00:00.000Z", "10:00 Eastern in summer time");
  w.crm.update("customers", customer, { "Do Not Contact": true });
  assert.throws(() => w.crm.submitForm("meeting", f("yes"), "bb-22", true), /Do Not Contact/);
});

test("payments: refunds, overpaying, late, deposits, credits, repeated webhooks", () => {
  const w = start();
  w.crm.submitForm("client", { business: "Pay Co", email: "p@pay.example", service: "Readiness Assessment", once: "", monthly: "" }, "c1");
  const inv = () => w.one("invoices", (i) => i.Business === "Pay Co");
  assert.equal(inv()["Invoice Amount"], 500, "standard price filled in");
  assert.equal(w.dash("L12") + inv()["To Send"], 1);
  const pay = (o) => { w.crm.CACHE = {}; return w.crm.recordPayment({ invoice: inv()["Invoice Number"], date: new Date(2026, 11, 23), method: "Stripe", ...o }); };
  w.edit("Invoices", inv()._row, "Sent?", true);
  w.edit("Invoices", inv()._row, "Due Date", new Date(2026, 11, 20));
  assert.equal(inv()["Payment Status"], "Overdue");
  assert.equal(w.dash("J12"), 500);
  assert.ok(w.tasks("Joe")[0].priority === "Overdue");
  assert.equal(pay({ amount: 600 }).ok, false);
  assert.equal(pay({ amount: -5 }).ok, false);
  assert.equal(pay({ amount: 100, type: "Deposit", externalId: "evt_1" }).ok, true);
  assert.equal(pay({ amount: 100, type: "Deposit", externalId: "evt_1" }).repeat, true);
  assert.equal(inv()["Amount Received"], 100);
  w.edit("Invoices", inv()._row, "Due Date", new Date(2027, 0, 20));
  assert.equal(inv()["Payment Status"], "Deposit Received");
  w.edit("Invoices", inv()._row, "Credits", 50);
  assert.equal(inv()["Remaining Balance"], 350);
  pay({ amount: 350 });
  assert.equal(inv()["Payment Status"], "Paid in Full");
  assert.equal(pay({ amount: 500, type: "Refund" }).ok, false);
  pay({ amount: 150, type: "Refund" });
  assert.equal(inv()["Payment Status"], "Partially Refunded");
  assert.equal(w.dash("F12"), 300);
  pay({ amount: 300, type: "Refund" });
  assert.equal(inv()["Payment Status"], "Refunded");
  assert.equal(w.dash("F12"), 0);
  w.crm.submitForm("client", { business: "Early Co", service: "Readiness Assessment" }, "c2");
  const early = () => w.one("invoices", (i) => i.Business === "Early Co");
  w.crm.CACHE = {};
  w.crm.recordPayment({ invoice: early()["Invoice Number"], date: new Date(2026, 11, 23), amount: 500 });
  assert.equal(early()["To Send"], 0, "a paid invoice no longer needs sending");
  assert.equal(w.one("services", (s) => s.Business === "Early Co")["Payment Status"], "Paid in Full");
  w.edit("Service Prices", 2, "Standard Price", 900);
  assert.equal(inv()["Invoice Amount"], 500, "a new standard price never changes past sales");
});

test("a long agreement is created and repriced in one go", () => {
  const w = start();
  w.crm.submitForm("client", { business: "Long Co", email: "l@long.example", service: "Implementation", once: "1000", monthly: "100", months: "36", monthlyStart: "2027-01-01" }, "l1");
  const inv = () => w.rows("invoices").filter((i) => i.Business === "Long Co");
  assert.equal(inv().length, 37);
  assert.equal(new Set(inv().map((i) => i["Invoice Number"])).size, 37);
  w.edit("Clients & Services", w.one("services", (s) => s.Business === "Long Co")._row, "Monthly Price", 150);
  assert.equal(inv().filter((i) => i["Invoice Amount"] === 150).length, 36);
  assert.equal(inv().length, 37);
  w.edit("Clients & Services", w.one("services", (s) => s.Business === "Long Co")._row, "Months", 12);
  assert.equal(inv().filter((i) => i["Invoice Status"] === "Canceled").length, 24);
});

test("subscriptions, expiry and recurring expenses", () => {
  const w = start();
  w.crm.submitForm("client", { business: "Sub Co", email: "s@sub.example", service: "Ongoing Relationship", monthlyStart: "2026-10-05" }, "s1");
  const invoices = () => w.rows("invoices").filter((i) => i.Business === "Sub Co");
  assert.deepEqual(plain(invoices().map((i) => i["Due Date"].getMonth())), [11, 0], "only current and next payments, no invented history");
  assert.equal(w.dash("L12"), 1000); assert.equal(w.dash("B15"), 12000);
  const s = w.one("services", (x) => x.Business === "Sub Co");
  w.edit("Clients & Services", s._row, "Service End Date", new Date(2026, 11, 20));
  assert.equal(w.dash("L12"), 0);
  assert.equal(invoices().find((i) => i["Due Date"].getMonth() === 0)["Invoice Status"], "Canceled");

  w.crm.submitForm("expense", { vendor: "Host", category: "Hosting", amount: "20", due: "2026-12-10", paid: "Yes", repeats: "Monthly" }, "e1");
  w.sync(); w.sync();
  assert.equal(w.rows("expenses").length, 2);
  assert.equal(w.dash("H15"), 20); assert.equal(w.dash("L15"), 20); assert.equal(w.dash("J15"), -20);
  assert.equal(w.dash("F12"), 0, "expenses never mix with customer payments");
});

test("typing by hand, sorting, copying a row, two deals, busy file", () => {
  const w = start();
  w.edit("Leads", 6, "Business Name", "Typed Co");
  const typed = w.one("leads", (l) => l["Business Name"] === "Typed Co");
  assert.match(typed["Lead ID"], /^L-/); assert.equal(typed["Lead Status"], "New Lead");
  w.edit("Leads", 6, "Lead Status", "Moved to Deal Flow");
  assert.equal(w.one("deals", (d) => d.Business === "Typed Co")["Customer ID"], typed["Customer ID"]);

  // Sorting: swap two whole rows. Records are found by ID, so edits still reach the right business.
  const sheet = w.ss.getSheetByName("Deal Flow").raw, [a, b] = w.rows("deals"), width = 30;
  const cells = (r) => Array.from({ length: width }, (_, c) => sheet.formulas.get(`${r},${c + 1}`)?.replace(/(\$[A-Z]+)\d+(?!\d|:)/g, (m, p) => m) ?? sheet.cells[r - 1]?.[c] ?? "");
  const [ra, rb] = [cells(a._row), cells(b._row)];
  const move = (vals, from, to) => vals.forEach((v, c) => c < 29 && sheet.put(to, c + 1, typeof v === "string" && v.startsWith("=") ? v.replaceAll(new RegExp(`(\\$[A-Z]+)${from}(?!\\d)`, "g"), `$1${to}`) : typeof v === "string" && /^[=+@-]/.test(v) ? `'${v}` : v));
  move(ra, a._row, b._row); move(rb, b._row, a._row);
  w.edit("Deal Flow", b._row, "Current Stage", "Proposal Sent");
  assert.equal(w.crm.find("deals", a["Deal ID"])["Current Stage"], "Proposal Sent");
  assert.notEqual(w.crm.find("deals", b["Deal ID"])["Current Stage"], "Proposal Sent");

  w.crm.submitForm("deal", { customer: a["Customer ID"], stage: "Research Phase", once: "900" }, "d2");
  assert.equal(w.rows("deals").filter((d) => d["Customer ID"] === a["Customer ID"]).length, 2);
  const lead = w.ss.getSheetByName("Leads").raw;
  for (let c = 1; c <= 25; c++) lead.put(9, c, lead.get(2, c));
  w.edit("Leads", 9, "Notes", "copied");
  assert.equal(new Set(w.rows("leads").map((l) => l["Lead ID"])).size, w.rows("leads").length, "a copied row gets its own ID");
  w.locked = true;
  w.edit("Leads", 6, "Lead Status", "Inactive");
  assert.match(w.toasts.at(-1), /try again/);
});

test("outreach follows the questionnaire, and Do Not Contact is respected", () => {
  const w = start();
  assert.equal(w.one("outreach", () => true)["Next Follow-Up"].getMonth(), 1, "old follow-up date kept");
  submitQuestionnaire(w, { at: "2026-12-23 14:00:00", business: "Elm Bakery Inc", email: "ANA@elmbakery.example" });
  w.sync();
  const row = w.one("outreach", () => true);
  assert.equal(row.Status, "Questionnaire Completed");
  assert.equal(row["Customer ID"], w.one("leads", (l) => l["Business Name"] === "Elm Bakery Inc")["Customer ID"]);
  assert.equal(w.dash("B116"), 1);
  assert.ok(w.tasks("Joe").some((t) => t.business === "Elm Bakery Inc"));
  w.edit("Outreach", row._row, "Status", "Do Not Contact");
  assert.ok(!w.tasks("Joe").some((t) => /Elm/.test(t.business)));
});

test("every menu item points at a real function", () => {
  const w = start();
  w.crm.onOpen();
  assert.ok(w.menu.length > 25);
  for (const name of w.menu) assert.equal(typeof w.crm[name], "function", name);
  const html = w.crm.formHtml({ action: "x", button: "Go", fields: [["a", "</script><b>", "text"]], note: "", nonce: "1" });
  assert.equal(html.match(/<\/script>/g).length, 1, "names can't break out of the form");
  new Function(/<script>([\s\S]*)<\/script>/.exec(html)[1]);
});
