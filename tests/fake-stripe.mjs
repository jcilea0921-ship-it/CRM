// A made-up Stripe account. Anything that isn't a read fails the test: the CRM must never change
// something in Stripe.
import assert from "node:assert/strict";

export const ACCOUNT = "acct_metivus", KEY = "rk_test_abc";
const PAGE = 2;   // Small pages, so paging is always tested.

export function fakeStripe(now) {
  let n = 0;
  const objects = new Map(), events = [], s = { objects, events, reads: [], down: false, denied: [], account: ACCOUNT, key: KEY };
  const show = (o, expand) => {
    const out = Object.fromEntries(Object.entries(o).filter(([k]) => k[0] !== "_"));
    for (const path of expand) {
      const [head, ...rest] = path.split(".");
      if (objects.has(out[head])) out[head] = show(objects.get(out[head]), rest.length ? [rest.join(".")] : []);
    }
    return structuredClone(out);
  };
  const many = (q, name) => q.getAll(`${name}[]`);
  const page = (rows, q) => {
    const at = q.get("starting_after") ? rows.findIndex((r) => r.id === q.get("starting_after")) + 1 : 0;
    assert.equal(q.get("limit") === "100" || q.get("limit") === "1", true);
    return { object: "list", data: rows.slice(at, at + PAGE), has_more: rows.length > at + PAGE };
  };
  const answer = (path, q) => {
    if (s.denied.includes(path.split("/")[0])) return [403, { error: { type: "invalid_request_error", message: `The provided key 'rk_test_***' does not have the required permissions for this endpoint on account '${s.account}'.` } }];
    if (path === "account") return [200, { id: s.account, business_profile: { name: "Metivus AI Consulting" } }];
    const missing = [404, { error: { code: "resource_missing", message: "No such object" } }];
    const lines = /^invoices\/(\w+)\/lines$/.exec(path);
    if (lines) return objects.has(lines[1]) ? [200, page(objects.get(lines[1])._lines, q)] : missing;
    const [kind, id] = path.split("/");
    if (id) return objects.has(id) ? [200, show(objects.get(id), many(q, "expand"))] : missing;
    if (kind === "events") {
      assert.ok(many(q, "types").length <= 20);
      return [200, page(events.filter((e) => many(q, "types").includes(e.type) && e.created >= Number(q.get("created[gte]"))).sort((a, b) => b.created - a.created), q)];
    }
    let rows = [...objects.values()].filter((o) => o._kind === kind);
    for (const f of ["invoice", "payment_intent"]) if (q.has(f)) rows = rows.filter((r) => r[f] === q.get(f));
    if (q.has("payment[payment_intent]")) rows = rows.filter((r) => r.payment.payment_intent === q.get("payment[payment_intent]"));
    return [200, page(rows.map((r) => show(r, many(q, "expand").map((e) => e.replace("data.", "")))), q)];
  };
  s.fetch = (url, o) => {
    assert.equal(o.method, "get", `${url} would change something in Stripe`);
    assert.equal(o.payload, undefined);
    const u = new URL(url), path = u.pathname.replace("/v1/", "");
    assert.equal(u.origin, "https://api.stripe.com");
    assert.ok(!url.includes(s.key), "the key is never in an address");
    if (s.down) throw new Error(`Address unavailable: ${url}`);
    s.reads.push(path);
    s.onRead?.(path);
    const [code, body] = o.headers.Authorization === `Bearer ${s.key}` ? answer(path, u.searchParams) : [401, { error: { message: "Invalid API Key provided: rk_test_***abc" } }];
    return { getResponseCode: () => code, getContentText: () => JSON.stringify(body) };
  };

  // ---------- Things a person does in Stripe ----------
  s.add = (kind, prefix, fields) => { const o = { id: `${prefix}_${++n}`, livemode: false, created: now(), _kind: kind, ...fields }; objects.set(o.id, o); return o; };
  s.event = (type, o, at = now()) => { const e = { id: `evt_${++n}`, type, created: at, livemode: o.livemode, data: { object: show(o, []) } }; events.push(e); return e; };
  s.customer = (name = "Pat Co", email = "pat@patco.example") => s.add("customers", "cus", { name, email, phone: null, metadata: {} });
  s.draft = (customer, lines, o = {}) => {   // lines: [text, dollars, is it part of a subscription?]
    const total = lines.reduce((t, l) => t + l[1] * 100, 0), { subscription, ...more } = o;
    const v = s.add("invoices", "in", { account_name: "Metivus AI Consulting", customer: customer.id, customer_name: customer.name, customer_email: customer.email, number: null, status: "draft", currency: "usd", due_date: now() + 30 * 86400,
      collection_method: "send_invoice", subtotal: total, total, amount_due: total, amount_paid: 0, amount_remaining: total, amount_paid_off_stripe: null, total_discount_amounts: [], total_taxes: [], status_transitions: {}, metadata: {},
      parent: subscription ? { type: "subscription_details", subscription_details: { subscription, metadata: {} } } : null,
      _lines: lines.map(([text, dollars, monthly], i) => ({ id: `il_${i}`, description: text, amount: dollars * 100, discount_amounts: [], period: { start: now(), end: now() + 31 * 86400 }, parent: { type: monthly ? "subscription_item_details" : "invoice_item_details" } })), ...more });
    s.event("invoice.created", v);
    return v;
  };
  s.finalize = (v, number) => { Object.assign(v, { number, status: "open", hosted_invoice_url: `https://invoice.stripe.com/i/${v.id}`, status_transitions: { finalized_at: now() } }); s.event("invoice.finalized", v); };
  s.send = (v, number = "MET-0001") => { if (v.status === "draft") s.finalize(v, number); s.event("invoice.sent", v); };
  s.intent = (dollars, fee, o = {}) => {
    const cents = dollars * 100, txn = fee === null ? null : s.add("balance_transactions", "txn", { amount: cents, fee, available_on: now() + 172800 }).id;
    const charge = s.add("charges", "ch", { amount: cents, balance_transaction: txn, receipt_url: "https://pay.stripe.com/receipts/x", payment_method_details: { type: "card", card: { last4: "4242" } }, billing_details: { name: "Card Holder", email: "card@holder.example" } });
    return s.add("payment_intents", "pi", { status: "succeeded", currency: "usd", amount: cents, amount_received: cents, customer: null, latest_charge: charge.id, last_payment_error: null, metadata: {}, description: null, ...o });
  };
  s.link = (v, intent, cents) => s.add("invoice_payments", "inpay", { invoice: v.id, amount_paid: cents, status: "paid", payment: { type: "payment_intent", payment_intent: intent.id }, status_transitions: { paid_at: now() } });
  s.pay = (v, dollars, fee = 0) => {
    const intent = s.intent(dollars, fee, { customer: v.customer }), link = s.link(v, intent, dollars * 100);
    v.amount_paid += dollars * 100; v.amount_remaining = v.amount_due - v.amount_paid;
    s.event("payment_intent.succeeded", intent); s.event("invoice_payment.paid", link);
    if (v.amount_remaining <= 0) { v.status = "paid"; v.status_transitions.paid_at = now(); s.event("invoice.paid", v); }
    s.event("invoice.updated", v);
    return intent;
  };
  s.refund = (intent, dollars, status = "succeeded") => { const r = s.add("refunds", "re", { payment_intent: intent.id, amount: dollars * 100, status, balance_transaction: null }); s.event("refund.created", r); return r; };
  s.subscribe = (customer, dollars, o = {}) => {
    const v = s.add("subscriptions", "sub", { status: "active", currency: "usd", customer: customer.id, start_date: now(), trial_end: null, cancel_at: null, cancel_at_period_end: false, ended_at: null, schedule: null, pause_collection: null, collection_method: "charge_automatically",
      metadata: {}, items: { data: [{ price: { unit_amount: dollars * 100, recurring: { interval: "month", interval_count: 1 } }, quantity: 1, current_period_end: now() + 31 * 86400 }] }, ...o });
    s.event("customer.subscription.created", v);
    return v;
  };
  return s;
}
