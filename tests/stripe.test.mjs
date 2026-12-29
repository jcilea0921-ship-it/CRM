import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test, mock } from "node:test";
import { createWorld, seedOldCrm } from "./fake-google.mjs";

process.env.TZ = "America/New_York";
const at = (iso) => mock.timers.setTime(new Date(iso).getTime());
mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-04T09:00:00-05:00") });
const unix = (iso) => new Date(iso.length === 10 ? `${iso}T10:00:00-05:00` : iso).getTime() / 1000;
const DAY = 86400;
const plain = (x) => JSON.parse(JSON.stringify(x));

// Every business, ID and amount here is invented.
function start({ testBook = true, load } = {}) {
  at("2027-01-04T09:00:00-05:00");
  const w = createWorld({ name: testBook ? "TEST Metivus CRM" : "Metivus CRM", ...(load ? { src: load } : {}) });
  seedOldCrm(w);
  w.crm.buildCrm();
  equip(w);
  return w;
}
function equip(w) {
  w.versions = {};
  w.status = (more = {}) => write(w, 2, { at: Date.now() / 1000, mode: "test", account: "acct_test", name: "Metivus", confirmed: true, waiting: 0, stuck: 0, recent: Date.now() / 1000, full: Date.now() / 1000, done: "", error: "", ...more });
  // The backend's side: write the newest version of each record into columns A to D.
  w.feed = (...snaps) => {
    const sheet = w.ss.getSheetByName("Stripe Feed").raw;
    for (const s of snaps) {
      const key = `${s.kind}:${s.id}`;
      let row = 4;
      while (sheet.get(row, 1) && sheet.get(row, 1) !== key) row++;
      w.versions[key] = (w.versions[key] ?? 0) + 1;
      [key, w.versions[key], JSON.stringify(s), "2027-01-04 14:00:00"].forEach((v, i) => sheet.put(row, i + 1, v));
    }
    w.status();
    w.sync();
  };
  w.sync = () => { w.crm.CACHE = {}; w.problems = plain(w.crm.syncAll()); w.crm.CACHE = {}; assert.deepEqual(w.problems, []); };
  w.dash = (a1) => w.ss.getSheetByName("Dashboard").getRange(a1).getValue();
  w.one = (key, fn = () => true) => { const hits = w.rows(key).filter(fn); assert.equal(hits.length, 1, `expected one ${key} row, found ${hits.length}`); return hits[0]; };
  w.inv = (id) => w.one("invoices", (i) => i["Stripe Invoice ID"] === id);
  w.open = () => plain(w.rows("review")).filter((r) => r.Done !== true && /^stripe/.test(r["Review ID"])).map((r) => r["Review ID"]);
  w.answer = (id, choice) => { w.crm.CACHE = {}; w.crm.withLock(() => w.crm.saveStripeAnswer(`${id}::${choice}`)); w.sync(); };
  w.client = (o) => w.crm.submitForm("client", { business: "Oak Co", email: "ann@oak.example", service: "Implementation", ...o }, `c${Math.random()}`);
  w.sums = () => ({ all: w.dash("F12"), owed: w.dash("H12"), overdue: w.dash("J12"), mrr: w.dash("L12"), invoices: w.rows("invoices").length, payments: w.rows("payments").length });
}
const write = (w, row, data) => { const s = w.ss.getSheetByName("Stripe Feed").raw; s.put(row, 3, JSON.stringify(data)); };

const oak = { id: "cus_oak", name: "Oak Co", email: "ann@oak.example", phone: null };
const invoice = (id, dollars, o = {}) => {
  const total = Math.round(dollars * 100), paid = (o.payments ?? []).reduce((n, p) => n + p.amount, 0), made = o.created ?? unix("2027-01-04");
  return { kind: "invoice", id, livemode: false, number: null, status: "open", currency: "usd", created: made, finalized: made, due: made + 7 * DAY, paid_at: null, auto: false, subtotal: total, discount: 0, tax: 0, total,
    remaining: total - paid - (o.outside ?? 0), outside: 0, overpaid: 0, credited_after_payment: 0, description: "", lines: [{ text: "Implementation", amount: total }], one_time: total, period_start: made, period_end: made, subscription: null,
    url: "https://invoice.stripe.com/i/x", pdf: "https://pay.stripe.com/x/pdf", customer: oak, crm: {}, payments: [], refunds: [], disputes: [], problem: null, sent: null, resent: null, ...o };
};
const pay = (id, dollars, o = {}) => ({ id, amount: dollars * 100, at: unix("2027-01-05"), method: "card", receipt: "https://pay.stripe.com/receipts/x", reference: "ch_x", fee: 300, available: unix("2027-01-07"), ...o });
const sub = (id, dollars, o = {}) => ({ kind: "subscription", id, livemode: false, status: "active", paused: false, currency: "usd", created: unix("2027-01-04"), auto: true, amount: dollars * 100, varies: false, interval: "month", interval_count: 1,
  start: unix("2027-01-04"), next: unix("2027-02-04"), ends: null, ended: null, description: "Ongoing Relationship", customer: oak, crm: {}, ...o });
const cycle = (id, dollars, subId, iso, o = {}) => invoice(id, dollars, { subscription: subId, auto: true, one_time: 0, created: unix(iso), period_start: unix(iso), period_end: unix(iso) + 30 * DAY, due: null, lines: [{ text: "Ongoing Relationship", amount: dollars * 100 }], ...o });
const paidBy = (p, o = {}) => ({ status: "paid", payments: [p], paid_at: p.at, ...o });

test("$2,500 in two payments, from draft to paid, with every message replayed", () => {
  const w = start();
  w.client({ once: "2500" });
  const planned = w.one("invoices"), status = w.one("services")["Project Status"];
  const draft = invoice("in_A", 2500, { status: "draft", finalized: null });
  w.feed(draft);
  assert.equal(w.inv("in_A")["Invoice Number"], planned["Invoice Number"], "it takes over the planned row");
  assert.equal(w.inv("in_A")["Invoice Status"], "Drafted");
  assert.equal(w.inv("in_A")["Payment Status"], "Draft");
  assert.equal(w.inv("in_A")["Sent?"], false);
  assert.equal(w.inv("in_A")["To Send"], 1);
  assert.equal(w.dash("H12"), 0, "a draft isn't owed");

  const open = invoice("in_A", 2500, { number: "MET-0001" });
  w.feed(open);
  assert.equal(w.inv("in_A")["Invoice Number"], "MET-0001");
  assert.equal(w.inv("in_A")["Invoice Status"], "Finalized");
  assert.equal(w.inv("in_A")["Sent?"], false, "finalizing isn't sending");
  assert.equal(w.inv("in_A")["To Send"], 1);
  const sent = { ...open, sent: unix("2027-01-04") };
  w.feed(sent);
  const row = w.inv("in_A");
  assert.equal(row["Invoice Status"], "Sent"); assert.equal(row["Sent?"], true); assert.equal(row["To Send"], 0);
  assert.equal(row["Date Sent"].getDate(), 4); assert.equal(row["Due Date"].getDate(), 11);
  assert.equal(row["Payment Status"], "Unpaid"); assert.equal(w.dash("H12"), 2500);
  at("2027-01-06T09:00:00-05:00");
  w.feed({ ...sent, resent: unix("2027-01-06") });
  assert.equal(w.inv("in_A")["Date Sent"].getDate(), 4, "the first sent date is kept");
  assert.equal(w.inv("in_A")["Last Resent"].getDate(), 6);

  const one = { ...sent, payments: [pay("inpay_1", 1000)], remaining: 150000 };
  w.feed(one);
  assert.equal(w.inv("in_A")["Payment Status"], "Partially Paid");
  assert.equal(w.dash("F12"), 1000); assert.equal(w.dash("H12"), 1500);
  const two = { ...sent, ...paidBy(pay("inpay_1", 1000)), payments: [pay("inpay_1", 1000), pay("inpay_2", 1500, { method: "us_bank_account", at: unix("2027-01-06") })], remaining: 0, paid_at: unix("2027-01-06") };
  w.feed(two);
  const check = () => {
    const i = w.inv("in_A");
    assert.equal(i["Payment Status"], "Paid in Full"); assert.equal(i["Amount Received"], 2500); assert.equal(i["Remaining Balance"], 0);
    assert.equal(i["Date Paid"].getDate(), 6);
    assert.equal(w.rows("invoices").length, 1); assert.equal(w.rows("payments").length, 2);
    assert.equal(w.dash("F12"), 2500); assert.equal(w.dash("H12"), 0); assert.equal(w.dash("F18"), 6, "real fees"); assert.equal(w.dash("H18"), 2494);
    assert.equal(w.one("services")["Project Status"], status, "being paid never marks work as done");
    assert.equal(w.one("customers", (c) => c["Stripe Customer ID"] === "cus_oak").Business, "Oak Co");
  };
  check();
  for (let i = 0; i < 3; i++) { w.feed(two); check(); }
  assert.equal(w.rows("payments")[1].Method, "Stripe, bank account");
  assert.deepEqual(w.open(), []);
  assert.deepEqual(plain(w.crm.auditStripe(false).problems), []);
});

test("$2,500 setup plus $100 for six months is $3,100, and ends cleanly", () => {
  const w = start();
  w.client({ once: "2500", monthly: "100", months: "6", monthlyStart: "2027-01-04" });
  assert.equal(w.rows("invoices").length, 7);
  const life = { ends: unix("2027-07-04") };
  w.feed(sub("sub_1", 100, life), invoice("in_setup", 2500, { number: "MET-1", sent: unix("2027-01-04"), ...paidBy(pay("inpay_s", 2500)) }), cycle("in_1", 100, "sub_1", "2027-01-04", { number: "MET-2", ...paidBy(pay("inpay_1", 100)) }));
  assert.equal(w.rows("invoices").length, 7, "no extra rows");
  assert.equal(w.inv("in_1")["Billing Period"], "1 of 6");
  assert.equal(w.dash("L12"), 100);
  assert.equal(w.rows("invoices").filter((i) => i["Invoice Status"] === "Scheduled").length, 5);
  assert.equal(w.rows("invoices").reduce((n, i) => n + i["To Send"], 0), 0, "nothing to send by hand");
  for (let n = 2; n <= 6; n++) {
    const day = `2027-0${n}-04`;
    at(`${day}T12:00:00-05:00`);
    w.feed(sub("sub_1", 100, { ...life, next: n < 6 ? unix(`2027-0${n + 1}-04`) : unix("2027-07-04") }), cycle(`in_${n}`, 100, "sub_1", day, { number: `MET-${n + 1}`, ...paidBy(pay(`inpay_${n}`, 100, { at: unix(day) })) }));
    assert.equal(w.inv(`in_${n}`)["Billing Period"], `${n} of 6`);
  }
  assert.equal(w.rows("invoices").length, 7);
  assert.equal(w.one("services")["Next Billing Date"], "", "no seventh charge is expected");
  at("2027-07-05T09:00:00-04:00");
  w.feed(sub("sub_1", 100, { status: "canceled", next: null, ...life, ended: unix("2027-07-04") }));
  assert.equal(w.dash("F12"), 3100); assert.equal(w.dash("L12"), 0); assert.equal(w.dash("H12"), 0);
  const s = w.one("services");
  assert.equal(s["Still to Collect"], 0); assert.equal(s["Total Contract Value"], 3100); assert.equal(s["Payment Status"], "Paid in Full");
  assert.deepEqual(w.open(), []);
});

test("a brand new Stripe customer: setup and first month on one invoice, nothing typed", () => {
  const w = start(), before = w.rows("customers").length;
  const elm = { id: "cus_elm", name: "Elm Works", email: "kim@elm.example", phone: "+16035550111" };
  const first = cycle("in_1", 1300, "sub_e", "2027-01-04", { customer: elm, number: "MET-9", one_time: 100000, lines: [{ text: "Setup", amount: 100000 }, { text: "Ongoing Relationship", amount: 30000 }], ...paidBy(pay("inpay_e", 1300)) });
  w.feed(sub("sub_e", 300, { customer: elm }), first);
  assert.equal(w.rows("customers").length, before + 1);
  assert.equal(w.one("customers", (c) => c.Business === "Elm Works").Source, "Stripe");
  const s = w.one("services", (x) => x.Business === "Elm Works");
  assert.equal(s["Monthly Price"], 300); assert.equal(s["One-Time Price"], 1000); assert.equal(s["Created From"], "Stripe");
  assert.equal(s["Next Billing Date"].getMonth(), 1);
  assert.equal(w.inv("in_1")["Billing Period"], "Payment 1");
  assert.equal(w.dash("F12"), 1300); assert.equal(w.dash("L12"), 300); assert.equal(w.dash("J18"), 0);
  assert.equal(w.rows("invoices").filter((i) => i.Business === "Elm Works").length, 2, "this month, and next month scheduled");
  at("2027-01-20T09:00:00-05:00"); w.sync();
  assert.equal(w.dash("J18"), 300, "next month's payment is coming up");
  w.feed(first); w.sync();
  assert.equal(w.rows("invoices").filter((i) => i.Business === "Elm Works").length, 2);
});

test("a planned setup fee billed with the first month isn't counted twice", () => {
  const w = start();
  w.client({ once: "1000", monthly: "300", months: "3", monthlyStart: "2027-01-04" });
  const once = w.one("invoices", (i) => i.Type !== "Recurring")["Invoice Number"];
  w.feed(sub("sub_1", 300, { ends: unix("2027-04-04") }), cycle("in_1", 1300, "sub_1", "2027-01-04", { number: "MET-1", one_time: 100000, ...paidBy(pay("inpay_1", 1300)) }));
  assert.equal(w.inv("in_1")["Billing Period"], "1 of 3");
  assert.equal(w.crm.find("invoices", once)["Invoice Status"], "Canceled");
  assert.match(w.crm.find("invoices", once).Notes, /MET-1/);
  const s = w.one("services");
  assert.equal(s["Total Contract Value"], 1900); assert.equal(s["Still to Collect"], 600);
});

test("failed, retried, processing and overdue payments", () => {
  const w = start(), base = invoice("in_F", 400, { number: "MET-1", sent: unix("2027-01-04") });
  w.feed({ ...base, problem: "failed" });
  assert.equal(w.inv("in_F")["Payment Status"], "Payment Failed");
  assert.equal(w.dash("F12"), 0); assert.equal(w.dash("B21"), 1);
  assert.equal(w.dash("B25"), "Payment failed"); assert.match(String(w.ss.getSheetByName("Dashboard").raw.formulas.get("25,13")), /dashboard\.stripe\.com\/test\/invoices\/in_F/);
  w.feed({ ...base, problem: "processing" });
  assert.equal(w.inv("in_F")["Payment Status"], "Processing"); assert.equal(w.dash("F12"), 0, "not counted until it clears");
  at("2027-01-20T09:00:00-05:00");
  w.feed({ ...base, problem: null });
  assert.equal(w.inv("in_F")["Payment Status"], "Overdue"); assert.equal(w.dash("J12"), 400);
  assert.equal(w.dash("B25"), "Overdue"); assert.equal(w.dash("K25"), 9);
  w.feed({ ...base, ...paidBy(pay("inpay_F", 400, { at: unix("2027-01-20"), fee: null, available: null })), remaining: 0 });
  assert.equal(w.inv("in_F")["Payment Status"], "Paid in Full"); assert.equal(w.dash("J12"), 0);
  assert.equal(w.one("payments")["Fee Status"], "Pending"); assert.equal(w.one("payments")["Processing Fee"], "", "unknown isn't $0");
  w.feed({ ...base, ...paidBy(pay("inpay_F", 400, { at: unix("2027-01-20"), fee: 1190 })), remaining: 0 });
  assert.equal(w.one("payments")["Fee Status"], "Confirmed"); assert.equal(w.one("payments")["Processing Fee"], 11.9);
});

test("refunds, a refund that fails, and disputes", () => {
  const w = start(), base = invoice("in_R", 500, { number: "MET-1", sent: unix("2027-01-04"), remaining: 0, ...paidBy(pay("inpay_R", 500)) });
  const refund = (id, dollars, status = "succeeded") => ({ id, payment: "inpay_R", amount: dollars * 100, at: unix("2027-01-06"), status, fee: 0, shared: false });
  w.feed({ ...base, remaining: 0, refunds: [refund("re_1", 200)] });
  assert.equal(w.inv("in_R")["Payment Status"], "Partially Refunded"); assert.equal(w.dash("F12"), 300); assert.equal(w.dash("D18"), 200);
  assert.equal(w.dash("H12"), 0, "refunded money isn't owed again");
  w.feed({ ...base, remaining: 0, refunds: [refund("re_1", 200, "failed")] });
  assert.equal(w.dash("F12"), 500); assert.equal(w.rows("payments").length, 3, "history is added to, never erased");
  w.feed({ ...base, remaining: 0, refunds: [refund("re_1", 200, "failed"), refund("re_2", 500)] });
  assert.equal(w.inv("in_R")["Payment Status"], "Refunded"); assert.equal(w.dash("F12"), 0); assert.equal(w.dash("H12"), 0);

  const d = start(), out = { id: "txn_1", amount: -50000, fee: 1500, at: unix("2027-01-08") }, back = { id: "txn_2", amount: 50000, fee: 0, at: unix("2027-01-20") };
  const dispute = (status, moves) => ({ ...base, disputes: [{ id: "dp_1", payment: "inpay_R", amount: 50000, at: unix("2027-01-08"), status, moves, shared: false }] });
  d.feed(dispute("needs_response", [out]));
  assert.equal(d.inv("in_R")["Payment Status"], "Disputed"); assert.equal(d.dash("F12"), 0); assert.equal(d.dash("D21"), 1); assert.equal(d.dash("F18"), 18);
  assert.ok(d.crm.buildTasks(d.crm.readDb(), d.crm.today()).some((t) => /Answer the dispute/.test(t.action)));
  d.feed(dispute("won", [out, back])); d.feed(dispute("won", [out, back]));
  assert.equal(d.inv("in_R")["Payment Status"], "Paid in Full"); assert.equal(d.dash("F12"), 500); assert.equal(d.rows("payments").length, 3);
  const lost = start();
  lost.feed(dispute("lost", [out]));
  assert.equal(lost.inv("in_R")["Payment Status"], "Dispute Lost"); assert.equal(lost.dash("F12"), 0);
});

test("credits, void, uncollectible, deleted drafts and paid outside Stripe", () => {
  const w = start(), base = (id, n) => invoice(id, 300, { number: n, sent: unix("2027-01-04") });
  w.feed({ ...base("in_C", "MET-1"), remaining: 20000 });
  assert.equal(w.inv("in_C").Credits, 100); assert.equal(w.inv("in_C")["Remaining Balance"], 200);
  w.feed({ ...base("in_C", "MET-1"), remaining: 0, status: "paid", paid_at: unix("2027-01-05") });
  assert.equal(w.inv("in_C")["Payment Status"], "Credited"); assert.equal(w.dash("F12"), 0);
  w.feed(base("in_V", "MET-2")); assert.equal(w.dash("H12"), 300);
  w.feed({ ...base("in_V", "MET-2"), status: "void", remaining: 30000 });
  assert.equal(w.inv("in_V")["Invoice Status"], "Void"); assert.equal(w.dash("H12"), 0);
  w.feed({ ...base("in_U", "MET-3"), status: "uncollectible" });
  assert.equal(w.inv("in_U")["Payment Status"], "Uncollectible"); assert.equal(w.dash("H12"), 0);
  w.feed(invoice("in_D", 300, { status: "draft" })); w.feed(invoice("in_D", 300, { status: "deleted" }));
  assert.equal(w.inv("in_D")["Invoice Status"], "Canceled");
  w.feed({ ...base("in_O", "MET-4"), status: "paid", remaining: 0, outside: 30000, paid_at: unix("2027-01-05") }); w.sync();
  assert.equal(w.inv("in_O")["Payment Status"], "Paid in Full"); assert.equal(w.dash("F12"), 300); assert.equal(w.rows("payments").length, 1);
});

test("customers are never matched by name, and one answer is remembered", () => {
  const w = start();
  w.client({ once: "700" });
  const other = { ...oak, id: "cus_other", email: "billing@else.example" };
  w.feed(invoice("in_N", 700, { number: "MET-1", customer: other, ...paidBy(pay("inpay_N", 700)), remaining: 0 }));
  assert.deepEqual(w.open(), ["stripe-customer|cus_other"]);
  assert.equal(w.inv("in_N")["Customer ID"], ""); assert.equal(w.dash("F12"), 700, "the money still counts");
  assert.equal(w.dash("B25").startsWith("Needs your answer"), true);
  const oakId = w.one("customers", (c) => c.Business === "Oak Co")["Customer ID"];
  w.answer("stripe-customer|cus_other", oakId);
  assert.deepEqual(w.open().filter((x) => /customer/.test(x)), []);
  assert.equal(w.inv("in_N")["Customer ID"], oakId);
  assert.equal(w.one("payments")["Customer ID"], oakId, "the payment is linked too");
  w.feed(invoice("in_N2", 50, { number: "MET-2", customer: other }));
  assert.equal(w.inv("in_N2")["Customer ID"], oakId, "remembered");
  assert.equal(w.dash("F12"), 700);
});

test("money already typed by hand is asked about, not added twice", () => {
  for (const choice of ["same", "new"]) {
    const w = start();
    w.client({ once: "700" });
    const n = w.one("invoices")["Invoice Number"];
    w.crm.CACHE = {}; w.crm.recordPayment({ invoice: n, amount: 700, date: new Date(2027, 0, 5), method: "Card" });
    w.feed(invoice("in_H", 700, { number: "MET-1", ...paidBy(pay("inpay_H", 700)), remaining: 0 }));
    assert.deepEqual(w.open(), ["stripe-same|in_H"]);
    assert.equal(w.dash("F12"), 700); assert.equal(w.rows("invoices").length, 1);
    w.answer("stripe-same|in_H", choice); w.sync();
    assert.equal(w.dash("F12"), choice === "same" ? 700 : 1400);
    assert.equal(w.rows("invoices").length, choice === "same" ? 1 : 2);
    assert.deepEqual(w.open(), []);
  }
});

test("a client with two projects: the invoice is counted and the project is asked for", () => {
  const w = start();
  w.client({ once: "700" });
  const cid = w.one("customers", (c) => c.Business === "Oak Co")["Customer ID"];
  w.crm.append("services", { Business: "Oak Co", "Service Purchased": "Second", "One-Time Price": 900, "Project Status": "Not Started", "Customer ID": cid });
  w.feed(invoice("in_P", 333, { number: "MET-1", ...paidBy(pay("inpay_P", 333)), remaining: 0 }));
  assert.deepEqual(w.open(), ["stripe-project|in_P"]);
  const second = w.one("services", (s) => s["Service Purchased"] === "Second")["Service ID"];
  w.answer("stripe-project|in_P", second);
  assert.equal(w.inv("in_P")["Service ID"], second); assert.equal(w.one("payments")["Service ID"], second);
  assert.deepEqual(w.open(), ["stripe-amount|in_P"], "$333 isn't the $900 planned, so it says so");
});

test("price changes, early cancellation, pauses and missing end dates", () => {
  const w = start();
  w.client({ once: "", monthly: "100", months: "6", monthlyStart: "2027-01-04" });
  w.feed(sub("sub_1", 100));
  assert.deepEqual(w.open(), ["stripe-noend|sub_1"]);
  w.feed(sub("sub_1", 100, { ends: unix("2027-07-04") }));
  assert.deepEqual(w.open(), []);
  w.feed(cycle("in_1", 100, "sub_1", "2027-01-04", { number: "M-1", ...paidBy(pay("inpay_1", 100)), remaining: 0 }), sub("sub_1", 150, { ends: unix("2027-07-04") }));
  assert.equal(w.inv("in_1")["Invoice Amount"], 100, "the past stays as it was");
  assert.equal(w.rows("invoices").filter((i) => i["Invoice Amount"] === 150).length, 5); assert.equal(w.dash("L12"), 150);
  w.feed(sub("sub_1", 150, { ends: unix("2027-07-04"), paused: true, next: null }));
  assert.match(w.one("services")["Stripe Billing"], /paused/);
  at("2027-02-10T09:00:00-05:00");
  w.feed(sub("sub_1", 150, { status: "canceled", next: null, ended: unix("2027-02-10"), ends: unix("2027-02-10") }));
  assert.deepEqual(w.open(), ["stripe-early|sub_1"]);
  assert.equal(w.dash("L12"), 0);
  assert.equal(w.rows("invoices").filter((i) => i["Invoice Status"] === "Canceled").length, 4);
});

test("yearly and weekly plans, and more than one plan", () => {
  const w = start(), c = (n) => ({ id: `cus_${n}`, name: `${n} LLC`, email: `a@${n}.example`, phone: null });
  w.feed(sub("sub_y", 1200, { interval: "year", customer: c("year"), next: unix("2028-01-04") }), sub("sub_w", 120, { interval: "week", customer: c("week"), next: unix("2027-01-11") }));
  assert.equal(w.one("services", (s) => s.Business === "year LLC")["Monthly Price"], 100);
  assert.equal(w.one("services", (s) => s.Business === "week LLC")["Monthly Price"], 520);
  assert.equal(w.dash("L12"), 620);
  w.feed(cycle("in_w1", 120, "sub_w", "2027-01-04", { customer: c("week"), number: "W-1", ...paidBy(pay("p_w1", 120)), remaining: 0 }));
  at("2027-01-11T12:00:00-05:00");
  w.feed(cycle("in_w2", 120, "sub_w", "2027-01-11", { customer: c("week"), number: "W-2", ...paidBy(pay("p_w2", 120)), remaining: 0 }), cycle("in_y1", 1200, "sub_y", "2027-01-04", { customer: c("year"), number: "Y-1", ...paidBy(pay("p_y", 1200)), remaining: 0 }));
  assert.equal(w.dash("F12"), 1440);
  assert.equal(w.rows("invoices").filter((i) => i.Business === "week LLC").length, 2);
  assert.equal(w.inv("in_y1")["Billing Period"], "Payment 1");
});

test("test and live records can't mix, and other currencies are left out", () => {
  const live = start({ testBook: false });
  live.feed(invoice("in_T", 900, { ...paidBy(pay("p", 900)) }));
  assert.equal(live.dash("F12"), 0); assert.equal(live.rows("invoices").length, 0);
  live.feed(invoice("in_L", 900, { livemode: true, ...paidBy(pay("p2", 900)), remaining: 0 }));
  assert.equal(live.dash("F12"), 900);
  const w = start();
  w.feed(invoice("in_L", 900, { livemode: true }), invoice("in_E", 900, { currency: "eur" }));
  assert.equal(w.rows("invoices").length, 0); assert.deepEqual(w.open(), ["stripe-currency|in_E"]);
});

test("older history waits for a preview and a yes, and can be repeated", () => {
  const w = start();
  w.status(); w.sync();
  const old = invoice("in_old", 800, { number: "OLD-1", created: unix("2026-10-01"), ...paidBy(pay("p_old", 800, { at: unix("2026-10-03") })), remaining: 0 });
  w.feed(old, invoice("in_old2", 100, { number: "OLD-2", created: unix("2026-10-05"), status: "void" }));
  assert.equal(w.rows("invoices").length, 0); assert.equal(w.dash("F12"), 0);
  w.crm.importStripeHistory();
  assert.match(w.alerts.at(-1), /Nothing has been changed/);
  const asked = JSON.parse(w.ss.getSheetByName("Stripe Feed").raw.get(3, 3));
  assert.equal(asked.what, "history");
  w.status({ done: asked.id });
  w.answer = "CANCEL";
  w.crm.importStripeHistory();
  assert.match(w.alerts.at(-1), /1 invoices and 1 payments[\s\S]*from \$0 to \$800/);
  assert.equal(w.rows("invoices").length, 0, "saying no changes nothing");
  assert.equal(w.ss.getSheetByName("Stripe Import Report").getRange(2, 6).getValue(), "Import");
  w.answer = "OK";
  w.crm.importStripeHistory(); w.crm.importStripeHistory(); w.sync();
  assert.equal(w.dash("F12"), 800); assert.equal(w.rows("payments").length, 1);
  assert.equal(w.one("payments").Date.getMonth(), 9, "dated when it was really paid");
});

test("Stripe's cells are put back if typed over, and a missing payment is repaired", () => {
  const w = start(), s = invoice("in_E", 500, { number: "MET-1", sent: unix("2027-01-04"), ...paidBy(pay("p_E", 500)), remaining: 0 });
  w.feed(s);
  w.edit("Invoices", w.inv("in_E")._row, "Invoice Amount", 9999);
  assert.equal(w.inv("in_E")["Invoice Amount"], 500); assert.match(w.toasts.at(-1), /Stripe fills in/);
  w.edit("Invoices", w.inv("in_E")._row, "Notes", "Called Ann");
  assert.equal(w.inv("in_E").Notes, "Called Ann");
  const pays = w.ss.getSheetByName("Payment History").raw;
  for (let c = 1; c <= pays.maxCols; c++) pays.put(2, c, "");
  w.crm.CACHE = {};
  assert.equal(w.crm.auditStripe(false).problems.length, 1, "it notices");
  w.crm.CACHE = {};
  assert.equal(w.crm.auditStripe(true).problems.length, 0, "and repairs");
  w.crm.CACHE = {}; assert.equal(w.dash("F12"), 500);
  w.crm.checkStripe(); assert.match(w.alerts.at(-1), /Mode: test/);
  w.crm.stripeAudit(); assert.match(w.alerts.at(-1), /Everything matches/);
});

test("a CRM already in use is upgraded in place, once, with nothing lost", (t) => {
  const old = mkdtempSync(join(tmpdir(), "crm-old-"));
  try {
    for (const f of execFileSync("git", ["ls-tree", "--name-only", "22c9f8f", "src/"], { encoding: "utf8" }).trim().split("\n")) { mkdirSync(join(old, "src"), { recursive: true }); writeFileSync(join(old, f), execFileSync("git", ["show", `22c9f8f:${f}`])); }
  } catch { return t.skip("the first release isn't in this copy of the repository"); }
  const w = start({ load: pathToFileURL(join(old, "src") + "/") });
  w.client({ once: "700", monthly: "50", months: "3", monthlyStart: "2027-01-10" });
  const n = w.rows("invoices")[0]["Invoice Number"];
  w.crm.CACHE = {}; w.crm.recordPayment({ invoice: n, amount: 200, date: new Date(2027, 0, 4), method: "Check" }); w.crm.CACHE = {};
  const keys = ["leads", "deals", "customers", "services", "invoices", "payments", "outreach", "expenses", "prices", "log"], before = Object.fromEntries(keys.map((k) => [k, plain(w.rows(k))]));
  const cards = ["B12", "D12", "F12", "H12", "J12", "L12", "B15", "D15", "F15", "H15", "J15", "L15"].map(w.dash);

  w.load(new URL("../src/", import.meta.url));
  w.crm.CACHE = {};
  w.edit("Leads", 2, "Notes", "typed during the update");
  assert.match(w.toasts.at(-1), /being updated/);
  w.ss.getSheetByName("Leads").raw.put(2, w.crm.colIndex("leads", "Notes"), before.leads[0].Notes);
  w.sync();
  assert.deepEqual(["B12", "D12", "F12", "H12", "J12", "L12", "B15", "D15", "F15", "H15", "J15", "L15"].map(w.dash), cards, "every total is the same");
  for (const k of keys) {
    const now = plain(w.rows(k));
    assert.equal(now.length >= before[k].length, true, k);
    before[k].forEach((r, i) => { for (const h of Object.keys(r)) if (!(k === "invoices" && h === "Payment Status")) assert.deepEqual(now[i][h], r[h], `${k} row ${i + 2}, ${h}`); });
  }
  assert.equal(w.dash("B34"), "What needs to get done"); assert.equal(w.dash("B23"), "Money that needs attention");
  assert.equal(w.ss.getSheets()[0].getName(), "Questionnaire Leads");
  const wide = w.ss.getSheetByName("Invoices").raw.maxCols;
  w.props.delete("layout"); w.sync();
  assert.equal(w.ss.getSheetByName("Invoices").raw.maxCols, wide, "running it again adds nothing");
  assert.equal(w.dash("B34"), "What needs to get done");
  w.feed(invoice("in_up", 60, { number: "MET-1", customer: { ...oak, id: "cus_n", email: "n@n.example", name: "New LLC" }, ...paidBy(pay("p_up", 60)), remaining: 0 }));
  assert.equal(w.dash("F12"), 260);
});

test("the upgrade stops before touching anything if columns were moved", () => {
  const w = start();
  w.props.delete("layout");
  w.ss.getSheetByName("Invoices").raw.put(1, 3, "Something else");
  w.crm.CACHE = {};
  assert.match(plain(w.crm.syncAll()).join(), /Nothing was changed/);
});

// ---------- Found in review ----------

const active = (w, business = "Oak Co") => w.rows("invoices").filter((i) => i.Business === business && !["Canceled", "Void"].includes(i["Invoice Status"]));
const other = { ...oak, email: "billing@oak.example" };
const typed = (w, n, amount, o = {}) => { w.crm.CACHE = {}; const r = w.crm.recordPayment({ invoice: n, amount, date: new Date(2027, 0, 4), method: "Check", ...o }); w.crm.CACHE = {}; assert.equal(r.ok, true, r.message); };

test("a payment seen on its own, then on an invoice, is one payment", () => {
  for (const together of [false, true]) {
    const w = start(), money = pay("pi_1", 500, { reference: "pi_1" });
    const loose = invoice("pi_1", 500, { kind: "payment", auto: true, ...paidBy(money), remaining: 0 }), bill = invoice("in_1", 500, { number: "MET-1", ...paidBy({ ...money, id: "inpay_1" }), remaining: 0 });
    w.feed(loose);
    assert.equal(w.dash("F12"), 500);
    if (together) w.feed({ ...loose, status: "merged", invoice: "in_1" }, bill); else { w.feed(bill); w.feed({ ...loose, status: "merged", invoice: "in_1" }); }
    w.feed(bill);
    assert.equal(w.dash("F12"), 500); assert.equal(w.rows("payments").length, 1); assert.equal(w.dash("F18"), 3);
    assert.equal(w.inv("in_1")["Payment Status"], "Paid in Full"); assert.equal(active(w).length, 1);
    assert.deepEqual(plain(w.crm.auditStripe(false).problems), []);
  }
});

test("'same money' is right however the amounts were split or dated", () => {
  const cases = [[[1000, 1500], [2500]], [[2500], [1000, 1500]], [[2500], [2500]]];
  for (const [byHand, stripe] of cases) {
    const w = start();
    w.client({ once: "2500" });
    byHand.forEach((a) => typed(w, w.one("invoices")["Invoice Number"], a));
    w.props.set("stripeImport", "yes");
    const payments = stripe.map((a, i) => pay(`inpay_${i}`, a, { at: unix("2026-12-10") }));   // Weeks before it was typed.
    const s = invoice("in_B", 2500, { number: "MET-1", created: unix("2026-12-01"), status: "paid", payments, paid_at: unix("2026-12-10"), remaining: 0 });
    w.feed(s);
    assert.deepEqual(w.open(), ["stripe-same|in_B"]); assert.equal(w.dash("F12"), 2500);
    w.answer("stripe-same|in_B", "same"); w.feed(s);
    assert.equal(w.dash("F12"), 2500); assert.equal(w.inv("in_B")["Payment Status"], "Paid in Full"); assert.deepEqual(w.open(), []);
    assert.equal(w.dash("F18"), 3 * stripe.length, "Stripe's fees are kept");
    assert.deepEqual(plain(w.crm.auditStripe(false).problems), []);
  }
});

test("an invoice matched to its client later takes over the planned row", () => {
  const w = start();
  w.client({ once: "2500" });
  const cid = w.one("services")["Customer ID"];
  w.edit("Invoices", w.one("invoices")._row, "Sent?", true);
  w.feed(invoice("in_A", 2500, { number: "MET-1", customer: other, sent: unix("2027-01-04"), ...paidBy(pay("inpay_1", 2500)), remaining: 0 }));
  w.answer("stripe-customer|cus_oak", cid);
  assert.equal(active(w).length, 1); assert.equal(w.dash("H12"), 0); assert.equal(w.dash("F12"), 2500);
  assert.equal(w.one("services")["Still to Collect"], 0);

  const m = start();
  m.client({ once: "", monthly: "100", months: "6", monthlyStart: "2027-01-04" });
  m.feed(sub("sub_1", 100, { customer: other, ends: unix("2027-07-04") }), cycle("in_1", 100, "sub_1", "2027-01-04", { number: "MET-1", customer: other, ...paidBy(pay("inpay_1", 100)), remaining: 0 }));
  m.answer("stripe-customer|cus_oak", m.one("services")["Customer ID"]);
  assert.equal(active(m).length, 6, "one row per month"); assert.equal(m.inv("in_1")["Billing Period"], "1 of 6"); assert.equal(m.one("services")["Still to Collect"], 500);

  const e = start(), elm = { id: "cus_elm", name: "Elm Works", email: "kim@elm.example", phone: null };
  e.feed(cycle("in_1", 300, "sub_e", "2027-01-04", { customer: elm, number: "MET-9", ...paidBy(pay("inpay_e", 300)), remaining: 0 }));
  e.feed(sub("sub_e", 300, { customer: elm }));
  assert.equal(e.inv("in_1")["Billing Period"], "Payment 1"); assert.equal(active(e, "Elm Works").filter((i) => i["Billing Period"] === "Payment 1").length, 1);

  // Matched to a client who had typed the same money in by hand.
  const h = start();
  h.client({ once: "2500" });
  typed(h, h.one("invoices")["Invoice Number"], 2500);
  h.feed(invoice("in_A", 2500, { number: "MET-1", customer: other, ...paidBy(pay("inpay_1", 2500)), remaining: 0 }));
  h.answer("stripe-customer|cus_oak", h.one("services")["Customer ID"]);
  assert.deepEqual(h.open(), ["stripe-same|in_A"]);
  h.answer("stripe-same|in_A", "same");
  assert.equal(h.dash("F12"), 2500); assert.equal(active(h).length, 1); assert.deepEqual(h.open(), []);
});

test("a setup fee is planned once, whether Stripe shows a draft first or a deposit came by check", () => {
  const w = start(), f = { one_time: 100000 };
  w.client({ once: "1000", monthly: "300", months: "3", monthlyStart: "2027-01-04" });
  w.feed(sub("sub_1", 300, { ends: unix("2027-04-04") }), cycle("in_1", 1300, "sub_1", "2027-01-04", { ...f, status: "draft" }));
  w.feed(cycle("in_1", 1300, "sub_1", "2027-01-04", { ...f, number: "MET-1", ...paidBy(pay("inpay_1", 1300)), remaining: 0 }));
  assert.equal(active(w).length, 3); assert.equal(w.rows("invoices").reduce((n, i) => n + i["To Send"], 0), 0); assert.equal(w.one("services")["Still to Collect"], 600);

  const d = start();
  d.client({ once: "2500" });
  d.edit("Invoices", d.one("invoices")._row, "Sent?", true);
  typed(d, d.one("invoices")["Invoice Number"], 1000, { type: "Deposit" });
  const s = invoice("in_B", 1500, { number: "MET-1", sent: unix("2027-01-04"), ...paidBy(pay("inpay_1", 1500)), remaining: 0 });
  d.feed(s); d.feed(s);
  assert.equal(d.dash("F12"), 2500); assert.equal(d.dash("H12"), 0, "nothing is owed");
  assert.equal(active(d).reduce((n, i) => n + i["Invoice Amount"], 0), 2500); assert.deepEqual(d.open(), []);
});

test("winning a deal after a Stripe deposit keeps the whole agreement", () => {
  const w = start();
  w.crm.submitForm("lead", { business: "Oak Co", email: "ann@oak.example", source: "Referral", owner: "Joe" }, "a");
  w.crm.submitForm("deal", { customer: w.one("customers", (x) => x.Business === "Oak Co")["Customer ID"], stage: "Proposal Sent", once: "2500", monthly: "100" }, "b");
  w.feed(invoice("in_D", 1000, { number: "MET-1", ...paidBy(pay("inpay_1", 1000)), remaining: 0 }));
  w.edit("Deal Flow", w.one("deals", (x) => x.Business === "Oak Co")._row, "Current Stage", "Deal Won");
  const s = w.one("services", (x) => x.Business === "Oak Co");
  assert.equal(s["One-Time Price"], 2500); assert.equal(s["Monthly Price"], 100); assert.equal(s["Still to Collect"], 1500);
  assert.deepEqual(plain(active(w).map((i) => i["Invoice Amount"])), [1000, 1500]);
  assert.deepEqual(w.open(), ["stripe-deposit|" + s["Deal ID"]]);
  w.edit("Clients & Services", s._row, "One-Time Price", 3000);
  assert.deepEqual(plain(active(w).map((i) => i["Invoice Amount"])), [1000, 2000]);
  w.feed(invoice("in_E", 2000, { number: "MET-2", ...paidBy(pay("inpay_2", 2000)), remaining: 0 }));
  assert.equal(active(w).length, 2); assert.equal(w.one("services", (x) => x.Business === "Oak Co")["Still to Collect"], 0);
});

test("older history and unanswered questions never hold up new payments", () => {
  const w = start();
  w.client({ once: "", monthly: "100" });
  w.status(); w.sync();
  const real = w.crm.applyStripeRow; let calls = 0;
  w.crm.applyStripeRow = (k) => { calls++; mock.timers.setTime(Date.now() + 60000); return real(k); };   // Pretend Google is very slow.
  const sheet = w.ss.getSheetByName("Stripe Feed").raw, old = Array.from({ length: 60 }, (_, i) => invoice(`in_old${i}`, 10, { created: unix("2026-06-01") + i }));
  old.concat(sub("sub_q", 100, { customer: other })).forEach((s, i) => [`${s.kind}:${s.id}`, 1, JSON.stringify(s), "x"].forEach((v, j) => sheet.put(4 + i, j + 1, v)));
  w.sync(); w.sync();
  assert.equal(calls, 2, "only the question was tried");
  w.feed(invoice("in_new", 500, { number: "MET-1", customer: { ...oak, id: "cus_2", name: "Two", email: "t@two.example" }, ...paidBy(pay("inpay_n", 500)), remaining: 0 }));
  assert.equal(w.dash("F12"), 500);
});

test("checking Done by mistake doesn't lose the question", () => {
  const w = start();
  w.client({ once: "", monthly: "100" });
  w.feed(sub("sub_1", 100, { customer: other }));
  w.crm.settled("stripe-customer|cus_oak"); w.sync();
  assert.deepEqual(w.open(), ["stripe-customer|cus_oak"]);
});

test("three months by check, then Stripe takes over", () => {
  const w = start();
  w.client({ once: "", monthly: "100", months: "6", monthlyStart: "2027-01-04" });
  for (const n of [1, 2, 3]) { at(`2027-0${n}-04T12:00:00-05:00`); w.crm.CACHE = {}; typed(w, w.one("invoices", (i) => i["Schedule Key"].endsWith("|" + n))["Invoice Number"], 100); }
  at("2027-04-04T12:00:00-04:00");
  w.feed(sub("sub_1", 100, { start: unix("2027-04-04"), next: unix("2027-05-04"), ends: unix("2027-07-04") }), cycle("in_4", 100, "sub_1", "2027-04-04", { number: "MET-4", ...paidBy(pay("inpay_4", 100, { at: unix("2027-04-04") })), remaining: 0 }));
  assert.equal(w.inv("in_4")["Billing Period"], "4 of 6"); assert.equal(active(w).length, 6); assert.equal(w.dash("F12"), 400); assert.deepEqual(w.open(), []);
});

test("a credit given back outside Stripe is pointed out", () => {
  const w = start();
  w.feed(invoice("in_1", 2500, { number: "MET-1", credited_after_payment: 50000, ...paidBy(pay("i1", 2500)), remaining: 0 }));
  assert.deepEqual(w.open(), ["stripe-credit|in_1|50000"]);
});
