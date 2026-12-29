// Reads Stripe. Every 5 minutes this asks Stripe what changed and writes the latest version of each
// invoice, payment and subscription to the hidden "Stripe Feed" tab. 09_Stripe.js does the rest.
//
// It only ever reads: the one request it can make is a GET. The key is in the script's own settings
// (Project Settings > Script Properties > STRIPE_SECRET_KEY), never in a cell, a message or a log.
// Amounts stay in cents and times in Unix seconds, as Stripe sends them.

var STRIPE_API = 'https://api.stripe.com/v1/', STRIPE_VERSION = '2026-12-16.endive', STRIPE_KEY = 'STRIPE_SECRET_KEY';
var STRIPE_BUSINESS = 'metivus';          // Used only if Stripe won't say which account the key belongs to.
var STRIPE_EVENTS = ['invoice.created', 'invoice.updated', 'invoice.finalized', 'invoice.sent', 'invoice.paid', 'invoice.payment_failed', 'invoice.payment_action_required',
  'invoice.voided', 'invoice.marked_uncollectible', 'invoice.deleted', 'invoice_payment.paid', 'payment_intent.succeeded', 'payment_intent.processing', 'payment_intent.payment_failed',
  'refund.created', 'refund.updated', 'refund.failed', 'charge.dispute.created', 'charge.dispute.updated', 'charge.dispute.closed', 'charge.dispute.funds_withdrawn', 'charge.dispute.funds_reinstated',
  'credit_note.created', 'credit_note.updated', 'credit_note.voided', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'];
var READ_BUDGET = 110000;                 // Leaves time in the same run to apply what was read.
var DAY_SECONDS = 86400, EVENT_DAYS = 30, OVERLAP = 600, LOOSE_EVERY = 900, MAX_RETRIES = 60, MAX_CELL = 49000;
// A payment can arrive moments before Stripe links it to its invoice. Wait before deciding that it
// has none, or the same money could be recorded twice.
var SETTLE_SECONDS = 600;

function nowUnix() { return Math.floor(Date.now() / 1000); }
function stripeError(kind, message) { var e = new Error(message); e.kind = kind; return e; }

// ---------- The key ----------

function stripeKey() { return String(PropertiesService.getScriptProperties().getProperty(STRIPE_KEY) || '').trim(); }
// Says what is wrong with the key without ever repeating it.
function keyProblem(key) {
  if (!key) return 'There is no Stripe key yet';
  if (isTestBook()) return /^[rs]k_test_/.test(key) ? '' : 'A test copy needs a test key, one that starts with rk_test_';
  if (/^rk_live_/.test(key)) return '';
  if (/^sk_live_/.test(key)) return 'This Stripe key can do more than read. Use a restricted, read-only key, one that starts with rk_live_';
  return /_test_/.test(key) ? 'This is a test key. The real CRM needs one that starts with rk_live_' : 'That doesn’t look like a Stripe key. It should start with rk_live_';
}

// ---------- Asking Stripe ----------

function stripeQuery(params, prefix) {
  return Object.keys(params || {}).reduce(function (out, k) {
    var v = params[k], name = prefix ? prefix + '[' + k + ']' : k;
    if (Array.isArray(v)) return out.concat(v.map(function (x) { return encodeURIComponent(name + '[]') + '=' + encodeURIComponent(x); }));
    if (v && typeof v === 'object') return out.concat(stripeQuery(v, name));
    return out.concat(encodeURIComponent(name) + '=' + encodeURIComponent(v));
  }, []);
}
function stripeGet(path, params) {
  var query = stripeQuery(params).join('&'), options = { method: 'get', muteHttpExceptions: true, followRedirects: false, headers: { Authorization: 'Bearer ' + stripeKey(), 'Stripe-Version': STRIPE_VERSION } };
  for (var tries = 0; ; tries++) {
    var code = 0, body = {};
    try {
      var answer = UrlFetchApp.fetch(STRIPE_API + path + (query ? '?' + query : ''), options);
      code = answer.getResponseCode();
      body = parsed(answer.getContentText());
    } catch (err) { code = 0; }           // Google's own message can include the address, so it isn't kept.
    if (code === 200) return body;
    if ((code === 0 || code === 409 || code === 429 || code >= 500) && tries < 2) { Utilities.sleep(1000 * (tries + 1)); continue; }
    var e = body.error || {}, said = String(e.message || '');
    if (e.code === 'resource_missing') throw stripeError('missing', 'Not in Stripe');
    if (code === 401) throw stripeError('key', 'Stripe didn’t accept the key. It may have been deleted or replaced');
    if (code === 403) {
      var refused = stripeError('permission', 'The Stripe key isn’t allowed to read ' + path.split('/')[0].replace(/_/g, ' ') + '. Turn on Read for it in Stripe');
      refused.account = (/\bacct_\w+/.exec(said) || [''])[0];   // Stripe names the account when it refuses.
      throw refused;
    }
    throw stripeError('busy', code ? 'Stripe answered with an error (' + code + ')' : 'Stripe couldn’t be reached');
  }
}
function stripeList(path, params) {
  var all = [], ask = Object.assign({ limit: 100 }, params);
  for (;;) {
    var page = stripeGet(path, ask), rows = page.data || [];
    all = all.concat(rows);
    if (!page.has_more || !rows.length) return all;
    ask.starting_after = rows[rows.length - 1].id;
  }
}
function idOf(v) { return v && typeof v === 'object' ? v.id : v || null; }

// ---------- Which account is this? ----------

function stripeWho() {
  try {
    var a = stripeGet('account'), profile = a.business_profile || {}, settings = (a.settings || {}).dashboard || {};
    return { id: a.id, name: settings.display_name || profile.name || '' };
  } catch (err) {
    if (err.kind !== 'permission') throw err;
    return { id: err.account, name: '' };
  }
}
// Returns true if Stripe itself confirmed the account. If not, each invoice's printed name is checked.
function checkAccount(saved) {
  var is = stripeWho();
  if (is.id && saved.id && is.id !== saved.id) throw stripeError('account', 'This Stripe key belongs to a different account, so nothing was read');
  return !!is.id && is.id === saved.id;
}

// ---------- One record at a time ----------

function subscriptionOf(invoice) { return idOf(((invoice.parent || {}).subscription_details || {}).subscription); }

// Which records an event is about. The event's own contents are never used as amounts.
function eventRefs(type, o) {
  if (/^invoice\./.test(type)) return ['invoice:' + o.id].concat(subscriptionOf(o) ? ['subscription:' + subscriptionOf(o)] : []);
  if (/^customer\.subscription\./.test(type)) return ['subscription:' + o.id];
  if (/^(invoice_payment|credit_note)\./.test(type)) return ['invoice:' + idOf(o.invoice)];
  if (/^payment_intent\./.test(type)) return ['payment:' + o.id];
  return idOf(o.payment_intent) ? ['payment:' + idOf(o.payment_intent)] : [];   // Refunds and disputes.
}
function intentLinks(intent) { return stripeList('invoice_payments', { payment: { type: 'payment_intent', payment_intent: intent } }); }

// A payment on an invoice is part of that invoice. Other payments stand alone.
// happened: when Stripe said it succeeded. A bank payment can start days before that.
function resolveRef(ref, happened) {
  if (ref.indexOf('payment:') !== 0) return ref;
  var id = ref.slice(8), links = intentLinks(id);
  if (links.length) return 'invoice:' + idOf(links[0].invoice);
  var intent;
  try { intent = stripeGet('payment_intents/' + id); } catch (err) { if (err.kind === 'missing') return null; throw err; }
  if (intent.status !== 'succeeded') return null;
  if (nowUnix() - Math.max(happened || 0, intent.created) < SETTLE_SECONDS) throw stripeError('wait', 'Waiting for Stripe to link a payment to its invoice');
  return ref;
}
// The record as it is in Stripe right now, or null if it was deleted.
function readRecord(key, confirmed) {
  var kind = key.split(':')[0], id = key.split(':')[1];
  try { return kind === 'invoice' ? readInvoice(id, confirmed) : kind === 'payment' ? readPayment(id) : readSubscription(id); }
  catch (err) {
    if (err.kind !== 'missing') throw err;
    // Only the record itself being gone counts as deleted, not something it mentions.
    try { stripeGet({ invoice: 'invoices/', payment: 'payment_intents/', subscription: 'subscriptions/' }[kind] + id); } catch (gone) { if (gone.kind === 'missing') return null; throw gone; }
    throw stripeError('busy', 'Part of a Stripe record is missing');
  }
}

// Only the metadata written for the CRM is copied. The first source that has it wins.
function crmIds(sources) {
  var out = {};
  sources.forEach(function (s) { ['crm_customer_id', 'crm_deal_id', 'crm_service_id'].forEach(function (n) { var v = ((s || {}).metadata || {})[n]; if (v && !out[n]) out[n] = String(v).slice(0, 60); }); });
  return out;
}
function sum(list, field) { return (list || []).reduce(function (n, x) { return n + x[field]; }, 0); }
function isProration(line) { var p = line.parent || {}; return ['subscription_item_details', 'invoice_item_details'].some(function (n) { return !!(p[n] || {}).proration; }); }
function isRecurring(line) { return (line.parent || {}).type === 'subscription_item_details' || isProration(line); }
function plainLine(line) { return { text: String(line.description || '').slice(0, 200), amount: line.amount - sum(line.discount_amounts, 'amount') }; }
function person(c) { return c && typeof c === 'object' ? c : { id: c || null }; }

// The payment and its charge, with Stripe's actual fee when it is known.
function moneyFor(how) {
  if (how.type === 'charge') return { intent: null, charge: stripeGet('charges/' + idOf(how.charge), { expand: ['balance_transaction'] }) };
  var intent = stripeGet('payment_intents/' + idOf(how.payment_intent), { expand: ['latest_charge.balance_transaction'] }), charge = intent.latest_charge;
  return { intent: intent, charge: charge && typeof charge === 'object' ? charge : null };
}
function paymentPart(id, amount, when, m) {
  var c = m.charge || {}, t = c.balance_transaction && typeof c.balance_transaction === 'object' ? c.balance_transaction : null;
  return { id: id, amount: amount, at: when,
    method: (c.payment_method_details || {}).type || null,                       // "card" or "us_bank_account". Never a card or account number.
    receipt: c.receipt_url || null, reference: (m.intent || c).id || null,
    fee: !t ? null : amount < c.amount ? Math.round(t.fee * amount / c.amount) : t.fee,   // One payment can be split over several invoices.
    available: t ? t.available_on : null };
}
function invoiceProblem(invoice, intent) {
  if (invoice.status !== 'open' || !intent) return null;
  if (intent.status === 'processing') return 'processing';
  if (intent.last_payment_error) return 'failed';
  return invoice.attempted && intent.status === 'requires_action' ? 'failed' : null;   // The bank wants the customer to approve it.
}
function refundsFor(intent, payment, shared) {
  return stripeList('refunds', { payment_intent: intent, expand: ['data.balance_transaction'] }).map(function (r) {
    return { id: r.id, payment: payment, amount: r.amount, at: r.created, status: r.status, fee: r.balance_transaction && typeof r.balance_transaction === 'object' ? r.balance_transaction.fee || 0 : 0, shared: shared };
  });
}
function disputesFor(intent, payment, shared) {
  return stripeList('disputes', { payment_intent: intent }).map(function (d) {
    // Stripe lists what actually left and came back, including its dispute fee.
    return { id: d.id, payment: payment, amount: d.amount, at: d.created, status: d.status, shared: shared, moves: (d.balance_transactions || []).map(function (m) { return { id: m.id, amount: m.amount, fee: m.fee, at: m.created }; }) };
  });
}

function readInvoice(id, confirmed) {
  var v = stripeGet('invoices/' + id, { expand: ['customer', 'amount_paid_off_stripe'] });
  if (!confirmed && lower(v.account_name).indexOf(STRIPE_BUSINESS) < 0) throw stripeError('account', 'An invoice came from a different business, so nothing was read');
  var lines = stripeList('invoices/' + id + '/lines'), payments = [], refunds = [], disputes = [], problem = null;
  stripeList('invoice_payments', { invoice: id }).forEach(function (link) {
    var paid = link.status === 'paid', how = link.payment;
    if (how.type === 'payment_record' || (!paid && link.status !== 'open')) return;   // Paid outside Stripe is counted below.
    var m = moneyFor(how);
    if (!paid) { problem = problem || invoiceProblem(v, m.intent); return; }
    var amount = link.amount_paid || 0;
    payments.push(paymentPart(link.id, amount, (link.status_transitions || {}).paid_at || link.created, m));
    if (!m.intent) return;
    // One payment can be split over several invoices. Then a refund can't be placed.
    var shared = !!m.charge && amount < m.charge.amount && intentLinks(m.intent.id).length > 1;
    refunds = refunds.concat(refundsFor(m.intent.id, link.id, shared));
    disputes = disputes.concat(disputesFor(m.intent.id, link.id, shared));
  });
  // A credit note given before payment is not money received.
  var owed = Math.min(v.amount_due, v.total - (v.pre_payment_credit_notes_amount || 0)), moved = v.status_transitions || {}, c = person(v.customer);
  var outside = Math.max(v.status === 'paid' ? owed - sum(payments, 'amount') : 0, v.amount_paid_off_stripe || 0, 0);
  // A mid-month price change adds a partial line that starts earlier than the month billed.
  var recurring = lines.filter(isRecurring), whole = recurring.filter(function (l) { return !isProration(l); });
  var periods = (whole.length ? whole : recurring.length ? recurring : lines).map(function (l) { return l.period; }).filter(Boolean);
  return { kind: 'invoice', id: id, livemode: v.livemode, number: v.number || null, status: v.status, currency: v.currency, created: v.created, finalized: moved.finalized_at || null, due: v.due_date || null, paid_at: moved.paid_at || null,
    auto: v.collection_method === 'charge_automatically', subtotal: v.subtotal, discount: sum(v.total_discount_amounts, 'amount'), tax: sum(v.total_taxes, 'amount'), total: v.total,
    remaining: v.status === 'paid' ? 0 : v.amount_remaining, outside: outside, overpaid: v.amount_overpaid || 0, credited_after_payment: v.post_payment_credit_notes_amount || 0,
    description: String(v.description || '').slice(0, 500), lines: lines.slice(0, 20).map(plainLine), one_time: sum(lines.filter(function (l) { return !isRecurring(l); }).map(plainLine), 'amount'),
    period_start: periods.length ? Math.min.apply(null, periods.map(function (p) { return p.start; })) : null, period_end: periods.length ? Math.max.apply(null, periods.map(function (p) { return p.end; })) : null,
    subscription: subscriptionOf(v), url: v.hosted_invoice_url || null, pdf: v.invoice_pdf || null,
    customer: { id: c.id || null, name: v.customer_name || c.name || null, email: v.customer_email || c.email || null, phone: v.customer_phone || c.phone || null },
    crm: crmIds([v, { metadata: ((v.parent || {}).subscription_details || {}).metadata }, c]), payments: payments, refunds: refunds, disputes: disputes, problem: problem };
}

// Money that came in without an invoice, such as a payment link.
function readPayment(id) {
  var m = moneyFor({ type: 'payment_intent', payment_intent: id }), p = m.intent, billing = (m.charge || {}).billing_details || {}, cid = idOf(p.customer), c = cid ? stripeGet('customers/' + cid) : {};
  var amount = p.amount_received || 0, when = (m.charge || p).created;
  return { kind: 'payment', id: id, livemode: p.livemode, number: null, status: 'paid', currency: p.currency, created: p.created, finalized: p.created, due: null, paid_at: when, auto: true,
    subtotal: amount, discount: 0, tax: 0, total: amount, remaining: 0, outside: 0, overpaid: 0, credited_after_payment: 0, description: String(p.description || 'Stripe payment').slice(0, 500), lines: [], one_time: amount,
    period_start: null, period_end: null, subscription: null, url: null, pdf: null,
    customer: { id: cid, name: c.name || billing.name || null, email: c.email || billing.email || p.receipt_email || null, phone: c.phone || billing.phone || null },
    crm: crmIds([p, c]), payments: [paymentPart(id, amount, when, m)], refunds: refundsFor(id, id, false), disputes: disputesFor(id, id, false), problem: null };
}

function readSubscription(id) {
  var s = stripeGet('subscriptions/' + id, { expand: ['customer', 'schedule'] }), items = (s.items || {}).data || [], c = person(s.customer), plan = s.schedule, rhythm = {};
  var prices = items.map(function (i) { return { p: i.price || {}, n: i.quantity || 1 }; }), next = items.length ? Math.max.apply(null, items.map(function (i) { return i.current_period_end; })) : null;
  prices.forEach(function (x) { var r = x.p.recurring; if (r) rhythm[r.interval + '|' + r.interval_count] = true; });
  var only = Object.keys(rhythm).length === 1 ? Object.keys(rhythm)[0].split('|') : ['mixed', 1], ends = s.cancel_at || (s.cancel_at_period_end ? next : null);
  if (!ends && plan && typeof plan === 'object' && plan.end_behavior === 'cancel' && (plan.phases || []).length) ends = Math.max.apply(null, plan.phases.map(function (p) { return p.end_date; }));
  return { kind: 'subscription', id: id, livemode: s.livemode, status: s.status, paused: !!s.pause_collection, currency: s.currency, created: s.created, auto: s.collection_method === 'charge_automatically',
    amount: prices.reduce(function (n, x) { return n + (x.p.unit_amount || 0) * x.n; }, 0), varies: prices.some(function (x) { return x.p.unit_amount === null || x.p.unit_amount === undefined; }),
    interval: only[0], interval_count: Number(only[1]), start: Math.max(s.start_date, s.trial_end || 0), next: next, ends: ends, ended: s.ended_at || null, description: String(s.description || '').slice(0, 500),
    customer: { id: c.id || null, name: c.name || null, email: c.email || null, phone: c.phone || null }, crm: crmIds([s, c]) };
}

// ---------- Saving to the feed ----------

// changes: [{ key, record (null if deleted in Stripe), sent: [first, last] or null }]
// A record's version only goes up when something in it changed, so repeats do nothing.
function saveFeed(changes) {
  if (!changes.length) return;
  withLock(function () {
    CACHE = {};
    var have = {}, next = {}, stamp = Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd HH:mm:ss');
    rows('stripe').forEach(function (r) { have[r.Key] = r; });
    function now(key) { return next[key] || (have[key] ? parsed(have[key].Snapshot) : null); }
    changes.forEach(function (c) {
      var old = now(c.key), s = c.record;
      if (!s) { if (old && old.status !== 'deleted') next[c.key] = Object.assign({}, old, { status: 'deleted' }); return; }   // The CRM keeps its row and marks it canceled.
      if (s.kind === 'invoice') {
        // Only Stripe's "sent" event says when, so it is remembered here.
        var times = (c.sent || []).concat(old && old.sent ? [old.sent, old.resent || old.sent] : []);
        s.sent = times.length ? Math.min.apply(null, times) : null;
        s.resent = times.length && Math.max.apply(null, times) > s.sent ? Math.max.apply(null, times) : null;
        // Money first seen on its own that Stripe has since put on this invoice.
        s.payments.forEach(function (p) { var k = 'payment:' + p.reference, loose = now(k); if (loose && loose.status !== 'merged') next[k] = Object.assign({}, loose, { status: 'merged', invoice: s.id }); });
      }
      next[c.key] = s;
    });
    var added = [], edited = [];
    Object.keys(next).forEach(function (key) {
      var text = JSON.stringify(next[key]), old = have[key];
      if (text.length > MAX_CELL) text = JSON.stringify(Object.assign({}, next[key], { lines: [] }));
      if (old && old.Snapshot === text) return;
      var row = { Version: old ? Number(old.Version || 0) + 1 : 1, Snapshot: text, Updated: stamp };
      if (old) edited.push([key, row]); else added.push(Object.assign({ Key: key }, row));
    });
    updateAll('stripe', edited);
    appendAll('stripe', added);
  });
}

// ---------- What changed? ----------

function readState() { return Object.assign({ at: 0, since: 0, loose: 0, from: '', full: 0, done: '', last: null, queue: {} }, parsed(props().getProperty('stripeRead'))); }
function saveState(state) { props().setProperty('stripeRead', JSON.stringify(state)); }

// Reads records one by one and saves them in small groups. Anything that fails goes in the queue and
// is tried again, less and less often. Returns the ones there was no time for.
function readRefs(run, refs) {
  var ready = [], finished = [], seen = {}, i;
  function both(a, b) { var t = (a || []).concat(b || []); return t.length ? [Math.min.apply(null, t), Math.max.apply(null, t)] : null; }
  // A record leaves the queue only once it is safely in the feed.
  function flush() {
    try { saveFeed(ready); } catch (err) { throw stripeError('sheet', 'The spreadsheet was busy, so some updates will be tried again'); }
    finished.forEach(function (ref) { delete run.state.queue[ref]; });
    ready = []; finished = [];
  }
  for (i = 0; i < refs.length && !run.late(); i++) {
    var r = refs[i], before = run.state.queue[r.ref] || {};
    try {
      var key = resolveRef(r.ref, r.at), sent = both(r.sent, before.sent);
      if (key && (!seen[key] || sent)) {
        var record = readRecord(key, run.confirmed);
        if (!record || record.livemode !== isTestBook()) ready.push({ key: key, record: record, sent: sent });
        seen[key] = true;
      }
      finished.push(r.ref);
    } catch (err) {
      if (['key', 'account', 'permission'].indexOf(err.kind) >= 0) { flush(); throw err; }   // The same for every record, so stop here.
      if (!before.at && Object.keys(run.state.queue).length >= MAX_RETRIES) { flush(); throw err; }
      var tries = (before.tries || 0) + (err.kind === 'wait' ? 0 : 1);
      run.state.queue[r.ref] = { at: Math.max(r.at || 0, before.at || 0) || nowUnix(), tries: tries, next: nowUnix() + (err.kind === 'wait' ? 240 : Math.min(3600, 60 * Math.pow(2, tries))), sent: both(r.sent, before.sent) };
      if (err.kind !== 'wait') run.failed++;
      if (!err.kind) run.notes.push('An answer from Stripe wasn’t what the CRM expected');
    }
    if (ready.length >= 20) flush();
  }
  flush();
  return refs.slice(i);
}

function readEvents(run) {
  var state = run.state, now = nowUnix(), since = Math.max(state.since, now - EVENT_DAYS * DAY_SECONDS), found = {}, events = [];
  for (var i = 0; i < STRIPE_EVENTS.length; i += 20) events = events.concat(stripeList('events', { types: STRIPE_EVENTS.slice(i, i + 20), created: { gte: since } }));   // Stripe accepts 20 kinds at a time.
  events.forEach(function (e) {
    if (e.livemode === isTestBook()) return;
    state.last = Math.max(state.last || 0, e.created);
    eventRefs(e.type, e.data.object).forEach(function (ref) {
      var f = found[ref] = found[ref] || { ref: ref, first: e.created, at: e.created, sent: null };
      f.first = Math.min(f.first, e.created); f.at = Math.max(f.at, e.created);
      if (e.type === 'invoice.sent' && ref.indexOf('invoice:') === 0) f.sent = f.sent ? [Math.min(f.sent[0], e.created), Math.max(f.sent[1], e.created)] : [e.created, e.created];
    });
  });
  var left = readRefs(run, Object.keys(found).map(function (k) { return found[k]; }).sort(function (a, b) { return a.first - b.first; }));
  // Out of time: start from the first one not read. Otherwise look back a little, since events can appear late.
  state.since = left.length ? left[0].first : Math.max(since, now - OVERLAP);
  return !left.length;
}

function readQueue(run) {
  var q = run.state.queue;
  readRefs(run, Object.keys(q).filter(function (k) { return q[k].next <= nowUnix(); }).map(function (k) { return { ref: k, at: q[k].at }; }));
}

// Fees, refunds and disputes that Stripe hadn't settled when they were last read.
function readUnsettled(run) {
  var now = nowUnix();
  function since(days) { return function (x) { return x.at > now - days * DAY_SECONDS; }; }
  CACHE = {};
  var open = stripeRecords().filter(function (r) {
    var s = r.data;
    return s.id && s.status !== 'merged' && s.livemode !== isTestBook() && ((s.payments || []).filter(since(45)).some(function (p) { return p.fee === null; }) || (s.refunds || []).filter(since(45)).some(function (x) { return x.status === 'pending'; }) || (s.disputes || []).some(since(180)));
  });
  // If there are too many for one run, the next one carries on from there.
  var keys = open.map(function (r) { return r.Key; }), at = Math.max(0, keys.indexOf(run.state.from));
  var left = readRefs(run, keys.slice(at).concat(keys.slice(0, at)).map(function (k) { return { ref: k }; }));
  run.state.from = left.length ? left[0].ref : '';
}

function fingerprint(s) { return s.kind === 'subscription' ? s.status : [s.status, s.total, s.remaining].join('|'); }

// Compares everything in Stripe with the feed, and reads what differs. This finds whatever the list
// of events missed, for example after the key was off for a month. Returns how many are left.
function readEverything(run) {
  var found = {}, have = {}, billed = {}, money = {}, refs = {};
  stripeList('invoices').forEach(function (i) { found['invoice:' + i.id] = [i.status, i.total, i.status === 'paid' ? 0 : i.amount_remaining].join('|'); });
  stripeList('subscriptions', { status: 'all' }).forEach(function (s) { found['subscription:' + s.id] = s.status; });
  stripeList('invoice_payments').forEach(function (l) { billed[idOf((l.payment || {}).payment_intent)] = true; });
  stripeList('payment_intents').forEach(function (p) { if (p.status === 'succeeded' && !billed[p.id]) found['payment:' + p.id] = ['paid', p.amount_received, 0].join('|'); });
  CACHE = {};
  stripeRecords().forEach(function (r) {
    if (r.data.kind) have[r.Key] = fingerprint(r.data);
    (r.data.refunds || []).forEach(function (x) { money[x.id] = x.status; });
    (r.data.disputes || []).forEach(function (d) { money[d.id] = d.status + d.moves.length; });
  });
  Object.keys(found).forEach(function (k) { if (have[k] !== found[k]) refs[k] = true; });
  // A refund or dispute doesn't change its invoice's status or total, so those are compared too.
  stripeList('refunds').forEach(function (x) { if (money[x.id] !== x.status && idOf(x.payment_intent)) refs['payment:' + idOf(x.payment_intent)] = true; });
  stripeList('disputes').forEach(function (d) { if (money[d.id] !== d.status + (d.balance_transactions || []).length && idOf(d.payment_intent)) refs['payment:' + idOf(d.payment_intent)] = true; });
  return readRefs(run, Object.keys(refs).map(function (k) { return { ref: k }; })).length;
}

// ---------- One pass ----------

// Runs before syncStripe. Problems are shown in Check Stripe Connection and tried again next time,
// and never stop the rest of the CRM. Returns false if there was nothing it could do.
function readStripe(started) {
  var saved = parsed(props().getProperty('stripeAccount')), lock = LockService.getScriptLock(), t0 = started || Date.now();
  if (!saved.at) return false;                              // Nobody has chosen Connect Stripe yet.
  if (!lock.tryLock(1000)) return false;                    // Another run is already reading.
  try {
    var state = readState(), run = { state: state, failed: 0, notes: [], confirmed: false, late: function () { return Date.now() - t0 > READ_BUDGET; } }, error = keyProblem(stripeKey());
    try {
      if (error) throw stripeError('key', error);
      run.confirmed = checkAccount(saved);
      // An older version of the spreadsheet was restored: go back to when it was last up to date.
      var told = stripeStatus().at || 0;
      if (told < state.at) { state.since = Math.min(state.since, told - OVERLAP); state.loose = state.full = 0; }
      readQueue(run);
      var caughtUp = readEvents(run);
      if (caughtUp && !run.late() && nowUnix() - state.loose >= LOOSE_EVERY) { readUnsettled(run); state.loose = nowUnix(); }
      var ask = parsed((find('stripe', 'request') || {}).Snapshot), asked = ask.id && ask.id !== state.done, failed;
      if (caughtUp && (asked || nowUnix() - state.full >= DAY_SECONDS)) {
        if (asked && ask.what === 'sync') state.done = ask.id;
        else {
          failed = run.failed;
          if (!readEverything(run)) {
            state.full = nowUnix();       // Anything that failed is in the queue.
            if (asked && run.failed === failed) state.done = ask.id;
          }
        }
      }
    } catch (err) { error = err.kind ? err.message : 'An answer from Stripe wasn’t what the CRM expected'; }
    state.at = nowUnix();
    saveState(state);
    var queue = Object.keys(state.queue).map(function (k) { return state.queue[k]; });
    reportStripe({ at: state.at, mode: isTestBook() ? 'test' : 'live', account: saved.id, name: saved.name, confirmed: run.confirmed, last_event: state.last, waiting: queue.length, stuck: queue.filter(function (q) { return q.tries >= 5; }).length,
      full: state.full, done: state.done, error: error || run.notes[0] || '' });
    return true;
  } finally { lock.releaseLock(); }
}
function reportStripe(report) { withLock(function () { CACHE = {}; update('stripe', 'status', { Snapshot: JSON.stringify(report), Updated: Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd HH:mm:ss') }); }); CACHE = {}; }

// ---------- Connecting ----------

// Shows whose key it is before anything is read, and remembers the answer.
function connectStripe() {
  var ui = SpreadsheetApp.getUi(), problem = keyProblem(stripeKey()), who, saved = parsed(props().getProperty('stripeAccount'));
  function say(text) { ui.alert('Connect Stripe', text, ui.ButtonSet.OK); }
  if (problem) { say(problem + '.\n\nTo add it, open Extensions > Apps Script > Project Settings > Script Properties, and save the key as ' + STRIPE_KEY + '. Then choose Connect Stripe again.'); return; }
  try {
    who = stripeWho();
    var latest = stripeList1('invoices');
    who.name = who.name || (latest && latest.account_name) || '';
  } catch (err) { say((err.kind ? err.message : 'Stripe’s answer wasn’t what the CRM expected') + '.'); return; }
  if (!who.id && who.name && lower(who.name).indexOf(STRIPE_BUSINESS) < 0) { say('This key belongs to ' + who.name + ', not Metivus. Nothing was connected.'); return; }
  if (saved.id && who.id && saved.id !== who.id && isUpgraded() && stripeRecords().length) { say('This CRM already holds records from ' + (saved.name || 'another account') + ' (' + saved.id + '), and this key belongs to ' + (who.name || 'a different one') + ' (' + who.id + '). Mixing them would mix up the money, so nothing was changed.'); return; }
  var answer = ui.alert('Is this the right Stripe account?', (who.name || 'Stripe didn’t give its name') + '\n' + (who.id || 'Stripe didn’t give its ID') + '\n' + (isTestBook() ? 'Test mode, no real money' : 'Live, real money') +
    '\n\nPress OK only if this is the account you send invoices from. The CRM only reads from Stripe. Older invoices wait until you choose Import Stripe History.', ui.ButtonSet.OK_CANCEL);
  if (answer !== ui.Button.OK) return;
  if (!isUpgraded()) withLock(upgradeCrm);
  if (saved.id !== who.id) props().deleteProperty('stripeRead');
  props().setProperty('stripeAccount', JSON.stringify({ id: who.id || '', name: who.name, at: nowUnix() }));
  updateFromStripe();
  var h = stripeHealth();
  say(h.ok ? 'Connected. New invoices and payments now appear by themselves, within about 5 minutes.' : 'Not working yet: ' + h.text + '.');
}
function stripeList1(path) { return (stripeGet(path, { limit: 1 }).data || [])[0]; }

// Reads and applies right away, for the menu.
function updateFromStripe() { var t0 = Date.now(); CACHE = {}; readStripe(t0); CACHE = {}; syncStripe(t0); CACHE = {}; refreshDashboard(); }
