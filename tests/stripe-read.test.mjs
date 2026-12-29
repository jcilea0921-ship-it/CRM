import assert from "node:assert/strict";
import { test, mock } from "node:test";
import { createWorld, seedOldCrm } from "./fake-google.mjs";
import { ACCOUNT, KEY, fakeStripe } from "./fake-stripe.mjs";

process.env.TZ = "America/New_York";
mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-04T09:00:00-05:00") });
const now = () => Math.floor(Date.now() / 1000), HOUR = 3600, DAY = 86400;
const later = (seconds) => mock.timers.setTime(Date.now() + seconds * 1000);
const plain = (x) => JSON.parse(JSON.stringify(x));

// The whole path: a made-up Stripe account, the real reader, the real CRM code, real formulas.
function start({ name = "TEST Metivus CRM", key = KEY, connect = true, before } = {}) {
  mock.timers.setTime(new Date("2027-01-04T09:00:00-05:00").getTime());
  const w = createWorld({ name });
  seedOldCrm(w);
  w.crm.buildCrm();
  w.stripe = fakeStripe(now);
  w.fetch = w.stripe.fetch;
  w.secrets.STRIPE_SECRET_KEY = key;
  before?.(w.stripe, w);
  w.sync = () => { w.crm.CACHE = {}; assert.deepEqual(plain(w.crm.syncAll()), []); w.crm.CACHE = {}; };
  w.tick = (seconds = 300) => { later(seconds); w.sync(); };
  w.dash = (a1) => w.ss.getSheetByName("Dashboard").getRange(a1).getValue();
  w.feed = () => Object.fromEntries(w.rows("stripe").filter((r) => r.Key !== "status" && r.Key !== "request").map((r) => [r.Key, { ...JSON.parse(r.Snapshot), version: r.Version }]));
  w.status = () => plain(w.crm.stripeStatus());
  w.inv = (v) => { const hits = w.rows("invoices").filter((i) => i["Stripe Invoice ID"] === v.id); assert.equal(hits.length, 1); return hits[0]; };
  w.connect = () => { w.crm.CACHE = {}; w.crm.connectStripe(); w.crm.CACHE = {}; };
  if (connect) { w.connect(); assert.match(w.alerts.at(-1), /^Connect Stripe\nConnected\./); }
  return w;
}

test("a $2,500 invoice paid as $1,000 and $1,500 fills itself in, once", () => {
  const w = start(), s = w.stripe, v = s.draft(s.customer(), [["Implementation", 2500]]);
  w.tick();
  assert.equal(w.inv(v)["Invoice Status"], "Drafted"); assert.equal(w.dash("H12"), 0, "a draft isn't owed");
  s.send(v); w.tick();
  assert.equal(w.inv(v)["Invoice Number"], "MET-0001"); assert.equal(w.inv(v)["Invoice Status"], "Sent"); assert.equal(w.inv(v)["Sent?"], true);
  assert.equal(w.dash("H12"), 2500);
  s.pay(v, 1000, 2930); w.tick();
  assert.equal(w.inv(v)["Payment Status"], "Partially Paid"); assert.equal(w.inv(v)["Remaining Balance"], 1500);
  s.pay(v, 1500, 4380); w.tick();
  const done = () => {
    assert.equal(w.inv(v)["Payment Status"], "Paid in Full"); assert.equal(w.dash("F12"), 2500); assert.equal(w.dash("H12"), 0);
    assert.deepEqual(plain(w.rows("payments").map((p) => [p.Amount, p["Processing Fee"], p["Fee Status"]])), [[1000, 29.3, "Confirmed"], [1500, 43.8, "Confirmed"]]);
    assert.equal(w.rows("invoices").length, 1); assert.equal(w.rows("customers").filter((c) => c.Business === "Pat Co").length, 1);
  };
  done();
  const before = w.feed();
  w.sync(); w.sync(); w.crm.stripeSyncNow(); w.crm.stripeReconcile();   // The same events are read again and again.
  assert.match(w.alerts.at(-1), /Everything matches[\s\S]*just checked/);
  w.tick(2 * DAY);
  assert.deepEqual(w.feed(), before); done();
});

test("one-time work with a monthly plan, a refund and a dispute", () => {
  const w = start(), s = w.stripe, c = s.customer(), sub = s.subscribe(c, 100, { cancel_at: now() + 181 * DAY, metadata: { crm_deal_id: "D-1", private: "not copied" } });
  const first = s.draft(c, [["Implementation", 2500], ["Maintenance", 100, true]], { subscription: sub.id, collection_method: "charge_automatically" });
  s.finalize(first, "MET-1"); const intent = s.pay(first, 2600, 7570); w.tick();
  const f = w.feed();
  assert.equal(f[`subscription:${sub.id}`].amount, 10000); assert.deepEqual(f[`subscription:${sub.id}`].crm, { crm_deal_id: "D-1" });
  assert.equal(f[`invoice:${first.id}`].one_time, 250000); assert.equal(w.dash("L12"), 100); assert.equal(w.dash("F12"), 2600);
  assert.ok(!JSON.stringify(f).includes("4242"), "no card numbers");
  s.refund(intent, 200); w.tick();
  assert.equal(w.dash("F12"), 2400); assert.equal(w.inv(first)["Remaining Balance"], 0, "a refund doesn't reopen the invoice");
  const d = s.add("disputes", "du", { payment_intent: intent.id, amount: 260000, status: "needs_response", balance_transactions: [{ id: "txn_out", amount: -240000, fee: 1500, created: now() }] });
  s.event("charge.dispute.created", d); w.tick();
  assert.equal(w.inv(first)["Payment Problem"], "Disputed"); assert.equal(w.dash("F12"), 0);
  d.status = "won"; d.balance_transactions.push({ id: "txn_in", amount: 240000, fee: 0, created: now() });   // And no event ever says so.
  w.tick(1000);
  assert.equal(w.dash("F12"), 2400);
});

test("failed, processing, void, deleted and paid-outside invoices", () => {
  const w = start(), s = w.stripe, c = s.customer(), v = s.draft(c, [["Work", 99]]);
  s.send(v);
  const tried = s.intent(99, null, { status: "requires_payment_method", last_payment_error: { code: "card_declined" } });
  s.add("invoice_payments", "inpay", { invoice: v.id, amount_paid: null, status: "open", payment: { type: "payment_intent", payment_intent: tried.id } });
  s.event("invoice.payment_failed", v); w.tick();
  assert.equal(w.inv(v)["Payment Problem"], "Payment Failed"); assert.equal(w.dash("F12"), 0);
  Object.assign(tried, { status: "processing", last_payment_error: null }); s.event("payment_intent.processing", tried); w.tick();
  assert.equal(w.inv(v)["Payment Problem"], "Processing");
  v.status = "void"; s.event("invoice.voided", v);
  const cash = s.draft(c, [["Other work", 700]]); s.send(cash, "MET-2"); cash.status = "paid"; s.event("invoice.paid", cash);
  const draft = s.draft(c, [["Never mind", 50]]); w.tick();
  s.objects.delete(draft.id); s.event("invoice.deleted", draft); w.tick();
  assert.equal(w.inv(v)["Invoice Status"], "Void"); assert.equal(w.inv(draft)["Invoice Status"], "Canceled");
  assert.equal(w.dash("F12"), 700); assert.equal(w.dash("H12"), 0);
});

test("money without an invoice waits, then is moved if its invoice turns up", () => {
  const w = start(), s = w.stripe, c = s.customer(), loose = s.intent(500, 1480, { customer: c.id });
  s.event("payment_intent.succeeded", loose); w.tick(60);
  assert.deepEqual(w.feed(), {}, "it may still belong to an invoice"); assert.equal(w.status().waiting, 1);
  w.tick(700);
  assert.deepEqual(Object.keys(w.feed()), [`payment:${loose.id}`]); assert.equal(w.dash("F12"), 500); assert.equal(w.status().waiting, 0);
  const v = s.draft(c, [["Work", 500]]); s.finalize(v, "MET-9"); s.link(v, loose, 50000);
  Object.assign(v, { status: "paid", amount_paid: 50000, amount_remaining: 0 }); s.event("invoice.paid", v); w.tick();
  assert.equal(w.feed()[`payment:${loose.id}`].status, "merged"); assert.equal(w.dash("F12"), 500, "counted once");
});

test("nothing is lost while Stripe is down, and fees arrive late", () => {
  const w = start(), s = w.stripe, v = s.draft(s.customer(), [["Work", 500]]);
  s.send(v); const intent = s.pay(v, 500, null);
  s.down = true; w.tick();
  assert.match(w.crm.stripeHealth().text, /couldn’t be reached/); assert.ok(!w.status().error.includes("http"));
  s.down = false; w.tick();
  assert.equal(w.crm.stripeHealth().ok, true); assert.equal(w.dash("F12"), 500);
  assert.equal(w.rows("payments")[0]["Fee Status"], "Pending", "an unknown fee is never shown as zero");
  s.objects.get(intent.latest_charge).balance_transaction = s.add("balance_transactions", "txn", { amount: 50000, fee: 1480, available_on: now() }).id;
  w.tick(1000);
  assert.equal(w.rows("payments")[0]["Processing Fee"], 14.8);
  // One bad record doesn't hold up the others.
  const bad = s.draft(s.customer("Bad Co", "bad@co.example"), [["X", 10]]), good = s.draft(s.customer("Good Co", "good@co.example"), [["Y", 20]]), lines = bad._lines;
  bad._lines = [null]; w.tick();
  assert.ok(w.inv(good)); assert.equal(w.status().waiting, 1); assert.ok(w.status().error);
  bad._lines = lines; w.tick(1000);
  assert.ok(w.inv(bad)); assert.equal(w.crm.stripeHealth().ok, true);
});

test("the daily check finds a change Stripe never announced", () => {
  const w = start(), s = w.stripe, v = s.draft(s.customer(), [["Work", 500]]); s.send(v); w.tick(); w.tick(1000);   // Past the time it looks back.
  v.status = "uncollectible"; w.tick();
  assert.equal(w.inv(v)["Invoice Status"], "Sent");
  w.tick(DAY);
  assert.equal(w.inv(v)["Invoice Status"], "Uncollectible"); assert.equal(w.feed()[`invoice:${v.id}`].sent !== null, true, "the sent date is kept");
});

test("a long list is finished over several runs, without losing the sent dates", () => {
  const w = start(), s = w.stripe, c = s.customer(), all = [];
  for (let i = 0; i < 12; i++) { const v = s.draft(c, [[`Job ${i}`, 10 + i]]); s.send(v, `MET-${i}`); all.push(v); later(1); }
  s.onRead = (path) => { if (/lines$/.test(path)) later(30); };   // Each invoice takes half a minute.
  w.sync();
  const got = w.rows("invoices").length;
  assert.ok(got > 0 && got < 12, `${got} of 12 so far`);
  for (let i = 0; i < 5; i++) w.tick();
  assert.equal(w.rows("invoices").length, 12);
  assert.ok(all.every((v) => w.inv(v)["Invoice Status"] === "Sent"));
});

test("history waits for a yes, then comes in once", () => {
  const w = start({ before: (s) => {
    const t = now(), old = (o, days) => Object.assign(o, { created: t - days * DAY });
    const v = old(s.draft(s.customer(), [["Old work", 800]]), 300); s.finalize(v, "OLD-1"); s.pay(v, 800, 2350);
    old(s.intent(90, 291), 200); s.events.length = 0;
  } });
  assert.equal(w.dash("F12"), 0); assert.equal(w.rows("invoices").length, 0);
  w.answer = "CANCEL"; w.crm.importStripeHistory();
  assert.match(w.alerts.at(-1), /2 invoices and 2 payments[\s\S]*from \$0 to \$890/); assert.equal(w.rows("invoices").length, 0);
  w.answer = "OK"; w.crm.importStripeHistory(); w.crm.importStripeHistory(); w.tick();
  assert.equal(w.dash("F12"), 890); assert.equal(w.rows("payments").length, 2);
});

test("only the right key, account and mode are accepted", () => {
  const no = (o, text) => { const w = start({ connect: false, ...o }); w.connect(); assert.match(w.alerts.at(-1), text); assert.ok(!w.alerts.join().includes(o.key ?? KEY) || !o.key); w.tick(); assert.deepEqual(w.feed(), {}); assert.equal(w.status().at, undefined); return w; };
  no({ key: "" }, /no Stripe key yet[\s\S]*Script Properties/);
  assert.equal(no({ key: "rk_live_x" }, /test copy needs a test key/).stripe.reads.length, 0);
  no({ name: "Metivus CRM", key: "rk_test_x" }, /real CRM needs one/);
  no({ name: "Metivus CRM", key: "sk_live_x" }, /can do more than read/);
  no({ key: "rk_test_wrong" }, /didn’t accept the key/);
  const w = start({ connect: false }); w.answer = "CANCEL"; w.connect();
  assert.match(w.alerts.at(-1), new RegExp(`Metivus AI Consulting\\n${ACCOUNT}\\nTest mode`)); w.tick(); assert.equal(w.status().at, undefined, "saying no connects nothing");

  // The key is swapped for another business's.
  const x = start(); x.stripe.account = "acct_other"; x.stripe.draft(x.stripe.customer(), [["Work", 5]]); x.tick();
  assert.deepEqual(x.feed(), {}); assert.match(x.crm.stripeHealth().text, /different account/);

  // A key that can't look up its account: Stripe still names it when refusing.
  const y = start({ before: (s) => { s.denied = ["account"]; } });
  assert.equal(y.status().account, ACCOUNT); assert.equal(y.status().confirmed, true);
  y.stripe.denied.push("disputes"); const v = y.stripe.draft(y.stripe.customer(), [["Work", 5]]); y.stripe.finalize(v, "M-1"); y.stripe.pay(v, 5); y.tick();
  assert.match(y.crm.stripeHealth().text, /isn’t allowed to read disputes/);
  y.stripe.denied.pop(); y.tick(); assert.equal(y.dash("F12"), 5);

  // If it never names it, every invoice must carry the business's name.
  const z = start({ before: (s) => { s.denied = ["account"]; s.account = ""; } });
  z.stripe.draft(z.stripe.customer(), [["Work", 5]], { account_name: "Recruit IQ" }); z.tick();
  assert.deepEqual(z.feed(), {}); assert.match(z.crm.stripeHealth().text, /different business/);
});

test("live records reach the real CRM only, and the key is never written down", () => {
  const live = start({ name: "Metivus CRM", key: "rk_live_real", before: (s) => { s.key = "rk_live_real"; } }), s = live.stripe;
  const c = Object.assign(s.customer(), { livemode: true }), v = s.draft(c, [["Work", 900]], { livemode: true }); s.draft(c, [["Test", 1]]); s.send(v); live.tick();
  assert.equal(live.rows("invoices").length, 1); assert.equal(live.inv(v)["Invoice Amount"], 900); assert.equal(live.status().mode, "live");
  const everything = JSON.stringify([live.sheets.map((x) => x.cells), [...live.props], live.alerts, live.toasts]);
  assert.ok(!everything.includes("rk_live_real"));
  const locked = start(); locked.reading = true; const reads = locked.stripe.reads.length; locked.tick(); assert.equal(locked.stripe.reads.length, reads, "two runs never read at once");
});

// ---------- Found in review ----------

const imported = (w) => { w.answer = "OK"; w.crm.importStripeHistory(); w.crm.CACHE = {}; };
const paid = (w, name, dollars) => { const s = w.stripe, v = s.draft(s.customer(name, `${name}@x.example`), [["Work", dollars]]); s.send(v, `M-${name}`); return [v, s.pay(v, dollars, 100)]; };

test("the history import still works after a cancel and a reconcile", () => {
  const w = start({ before: (s) => { const v = s.draft(s.customer(), [["Old", 800]], { created: now() - 90 * DAY }); s.finalize(v, "OLD-1"); s.pay(v, 800); s.events.length = 0; } });
  w.answer = "CANCEL"; w.crm.importStripeHistory(); w.crm.stripeReconcile();
  w.answer = "OK"; w.crm.importStripeHistory(); w.tick();
  assert.equal(w.dash("F12"), 800);
});

test("restoring an older spreadsheet, or a month with no key, loses no money", () => {
  const check = (w) => { assert.equal(w.dash("F12"), 1300); assert.equal(w.rows("payments").length, 3); };
  const more = (w, intent) => { const loose = w.stripe.intent(500, 100); w.stripe.event("payment_intent.succeeded", loose); w.stripe.refund(intent, 200); };
  const w = start(), [, intent] = paid(w, "a", 1000); w.tick();
  const tabs = w.sheets.filter((x) => !/^(Dashboard|Original)/.test(x.name)).map((x) => [x, x.cells.map((r) => [...r]), new Set(x.formulas.keys())]);
  more(w, intent); w.tick(); w.tick(1000); check(w);
  for (const [sheet, cells, formulas] of tabs) for (let r = 2; r <= sheet.cells.length; r++) for (let c = 1; c <= sheet.cells[r - 1].length; c++) if (!formulas.has(`${r},${c}`)) sheet.put(r, c, cells[r - 1]?.[c - 1] ?? "");
  w.tick(HOUR); check(w);

  const x = start(), [, other] = paid(x, "b", 1000); x.tick(); imported(x);
  x.secrets.STRIPE_SECRET_KEY = ""; x.tick(); more(x, other); x.tick(35 * DAY);
  assert.match(x.crm.stripeHealth().text, /no Stripe key/); assert.equal(x.dash("F12"), 1000);
  x.secrets.STRIPE_SECRET_KEY = KEY; x.tick(); check(x);
});

test("the daily check isn't called finished until it is", () => {
  const w = start(), s = w.stripe, all = Array.from({ length: 9 }, (_, i) => paid(w, `c${i}`, 100 + i)[0]);
  all[0]._lines = [null]; s.events.length = 0; later(2 * DAY);
  s.onRead = (path) => { if (/lines$/.test(path)) later(30); };
  for (let i = 0; i < 8; i++) w.tick();
  assert.equal(w.rows("stripe").filter((r) => /^invoice:/.test(r.Key)).length, 8);
});

test("a retried record stays in line until it is saved", () => {
  const w = start(), s = w.stripe, loose = s.intent(500, 100); s.event("payment_intent.succeeded", loose);
  const get = s.fetch; w.fetch = (url, o) => (url.includes(`payment_intents/${loose.id}`) ? { getResponseCode: () => 500, getContentText: () => "" } : get(url, o));
  for (let i = 0; i < 6; i++) w.tick();
  w.fetch = get; later(HOUR);
  w.crm.CACHE = {}; w.locked = true; try { w.crm.readStripe(); } catch { /* the sheet is busy, so the report can't be written either */ }
  w.locked = false; w.tick();
  assert.equal(w.dash("F12"), 500);
});

test("many unsettled fees are read in turns, and never block the daily check", () => {
  const w = start(), s = w.stripe, all = Array.from({ length: 9 }, (_, i) => { const v = s.draft(s.customer(`d${i}`, `d${i}@x.example`), [["Work", 100]]); s.send(v, `D-${i}`); return [v, s.pay(v, 100, null)]; });
  w.tick(); s.events.length = 0; w.tick(1000);
  for (const [, i] of all) s.objects.get(i.latest_charge).balance_transaction = s.add("balance_transactions", "txn", { amount: 10000, fee: 320, available_on: now() }).id;
  s.onRead = (path) => { if (/lines$/.test(path)) later(30); };
  const full = w.status().full;
  for (let i = 0; i < 5; i++) w.tick(1000);
  assert.ok(w.rows("payments").every((p) => p["Fee Status"] === "Confirmed"));
  const slow = paid(w, "late", 50)[0]; s.events.length = 0; w.tick(DAY); w.tick();
  assert.ok(w.inv(slow)); assert.ok(w.status().full > full);
});

test("the first sent date survives a retry", () => {
  const w = start(), s = w.stripe, v = s.draft(s.customer(), [["Work", 5]]), lines = v._lines, first = now();
  v._lines = [null]; s.send(v); w.tick(); for (let i = 0; i < 4; i++) w.tick();
  s.event("invoice.sent", v); const second = now(); w.tick(); v._lines = lines; w.tick(2 * HOUR);
  const got = w.feed()[`invoice:${v.id}`]; assert.deepEqual([got.sent, got.resent], [first, second]);
});
