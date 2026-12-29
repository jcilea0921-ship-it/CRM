// Stripe. 10_StripeRead.js writes the latest version of every invoice, payment and subscription to
// the hidden "Stripe Feed" tab. This file turns those into invoices, payments, clients and monthly
// plans. It never contacts Stripe itself.
//
// Each record is applied as a whole, as it is in Stripe now. Applying it again changes nothing.

var STRIPE_OWNS = ['Invoice Number', 'Invoice Amount', 'Due Date', 'Credits', 'Invoice Status', 'Invoice Link', 'Payment Problem', 'Stripe Customer ID', 'Stripe Invoice ID', 'Stripe Subscription ID'];
var STRIPE_BUDGET = 200000;     // Google stops a run after six minutes. The next run carries on.
var STRIPE_NEW = '(new)', HELD = 'Waiting: from before Stripe was connected', ASKED = 'Needs your answer';

function isTestBook() { return /^TEST/.test(book().getName()); }
function fromUnix(seconds) { return seconds ? new Date(seconds * 1000) : null; }
function unixDay(seconds) { return dayOf(fromUnix(seconds)); }
function dollars(n) { return cents((n || 0) / 100); }
function idList(value) { return String(value || '').split(/[,\s]+/).filter(String); }
function parsed(text) { try { return JSON.parse(text) || {}; } catch (err) { return {}; } }

function stripeStatus() { var r = find('stripe', 'status'); return r ? parsed(r.Snapshot) : {}; }
function stripeRecords() {
  return rows('stripe').filter(function (r) { return r.Key !== 'status' && r.Key !== 'request'; }).map(function (r) { r.data = parsed(r.Snapshot); return r; });
}

// ---------- Applying what changed ----------

function syncStripe(started) {
  var status = stripeStatus(), problems = [], t0 = started || Date.now();
  if (!status.at) return 0;                                 // Nothing has connected yet.
  if (!props().getProperty('stripeStart')) props().setProperty('stripeStart', String(+today() / 1000));
  var waiting = stripeRecords().filter(function (r) { return Number(r.Version) > Number(r.Applied || 0) && r.data.id; });
  // Older history is marked in one go, so it never holds up today's payments.
  var known = {}, held = [];
  rows('invoices').forEach(function (i) { known[i['Stripe Invoice ID']] = true; });
  waiting = waiting.filter(function (r) { if (!isHeld(r.data, known)) return true; if (r.Result !== HELD) held.push([r.Key, { Result: HELD }]); return false; });
  if (held.length) withLock(function () { CACHE = {}; updateAll('stripe', held); });
  function asked(r) { return r.Result === ASKED ? 1 : 0; }
  // Plans first: their invoices need to know which client and project they belong to.
  waiting.sort(function (a, b) { return asked(a) - asked(b) || (b.data.kind === 'subscription') - (a.data.kind === 'subscription') || a.data.created - b.data.created; });
  var done = 0;
  waiting.forEach(function (r) {
    if (Date.now() - t0 > STRIPE_BUDGET) return;
    try { if (withLock(function () { CACHE = {}; return applyStripeRow(r.Key); })) done++; } catch (err) { problems.push(r.Key + ': ' + (err.message || err)); }
  });
  if (!props().getProperty('stripeAudited') || Number(props().getProperty('stripeAudited')) < +today()) {
    withLock(function () { CACHE = {}; auditStripe(true); });
    props().setProperty('stripeAudited', String(+today()));
  }
  if (problems.length) throw new Error(problems.slice(0, 3).join('; '));
  return done;
}

function applyStripeRow(key) {
  var row = find('stripe', key), data = parsed(row.Snapshot), result;
  // Test records can only ever reach a spreadsheet whose name starts with TEST, and real ones can't.
  if (data.livemode === isTestBook()) result = 'Ignored: ' + (data.livemode ? 'real record in a test spreadsheet' : 'test record');
  else if (data.currency !== 'usd') { flag('stripe-currency|' + data.id, 'A Stripe record for ' + stripeName(data) + ' is in ' + String(data.currency).toUpperCase() + '. The CRM only adds up US dollars, so it was left out.'); result = 'Not in US dollars'; }
  else result = data.kind === 'subscription' ? applySubscription(data) : applyInvoice(data);
  if (result === null) { update('stripe', key, { Result: ASKED }); return false; }   // It stays in line.
  update('stripe', key, { Applied: Number(row.Version), Result: result });
  return true;
}

function stripeRow(id) { return stripeRecords().filter(function (r) { return r.data.id === id; })[0]; }
function reapplyStripe(id) {
  var r = stripeRow(id);
  return r ? applyStripeRow(r.Key) : false;
}

// Older history changes the totals people already know, so it waits for "Import Stripe History".
function isHeld(s, known) {
  if (props().getProperty('stripeImport') === 'yes') return false;
  var start = Number(props().getProperty('stripeStart') || 0);
  if (s.kind === 'subscription') return !!s.ended && s.ended < start;
  return s.created < start && !known[s.id];
}

// ---------- Which customer? ----------

function stripeName(s) { return s.customer.name || s.customer.email || 'an unnamed Stripe customer'; }
function stripeCustomerKey(s) { return s.customer.id || s.id; }

// Never by name alone. Order: a link already made, an ID set in Stripe, then one matching email.
function decideCustomer(customers, s) {
  var id = s.customer.id, email = lower(s.customer.email), key = stripeCustomerKey(s);
  var linked = customers.filter(function (c) { return idList(c['Stripe Customer ID']).indexOf(key) >= 0; });
  if (linked.length === 1) return { action: 'linked', customer: linked[0] };
  if (linked.length > 1) return { action: 'ask', why: 'more than one CRM customer is linked to it' };
  var named = s.crm && s.crm.crm_customer_id && customers.filter(function (c) { return c['Customer ID'] === s.crm.crm_customer_id; })[0];
  if (named) return { action: 'match', customer: named };
  var mail = email ? customers.filter(function (c) { return emailList(c.Emails).indexOf(email) >= 0; }) : [];
  if (mail.length === 1) return { action: 'match', customer: mail[0] };
  if (mail.length > 1) return { action: 'ask', why: 'more than one CRM customer uses ' + email };
  if (s.customer.name && customers.some(function (c) { return lower(c.Business) === lower(s.customer.name); })) return { action: 'ask', why: 'there is already a customer with that name but a different email' };
  if (!id && !email && !s.customer.name) return { action: 'ask', why: 'Stripe has no name or email for it' };
  return { action: 'new' };
}

function linkStripeCustomer(customer, key) {
  var have = idList(customer['Stripe Customer ID']);
  if (have.indexOf(key) < 0) update('customers', customer['Customer ID'], { 'Stripe Customer ID': have.concat(key).join(', ') });
  settled('stripe-customer|' + key);
  return find('customers', customer['Customer ID']);
}

function customerForStripe(s) {
  var d = decideCustomer(rows('customers'), s), key = stripeCustomerKey(s);
  if (d.action === 'linked') return d.customer;
  if (d.action === 'match') return linkStripeCustomer(d.customer, key);
  if (d.action === 'ask') { ask('stripe-customer|' + key, 'Which customer is ' + stripeName(s) + (s.customer.name && s.customer.email ? ' (' + s.customer.email + ')' : '') + ' in Stripe? It wasn’t matched because ' + d.why + '.'); return null; }
  return newStripeCustomer(s);
}
function newStripeCustomer(s) {
  var key = stripeCustomerKey(s), made = append('customers', { Business: s.customer.name || s.customer.email || 'Stripe customer ' + key.slice(-6), 'Main Contact': '', Emails: s.customer.email || '', Phone: s.customer.phone || '', 'Do Not Contact': false, Added: today(), 'Stripe Customer ID': key, Source: 'Stripe' });
  logChange(made.Business, made['Customer ID'], 'Customer', '', 'Added from Stripe');
  if (!s.customer.name || !s.customer.email) flag('customer-info|' + made['Customer ID'], made.Business + ' came from Stripe without ' + (s.customer.name ? 'an email' : 'a business name') + '. Add it in Stripe and on the Customers tab.');
  settled('stripe-customer|' + key);
  return made;
}

// ---------- Which invoice row? ----------

function openForStripe(i) { return !i['Stripe Invoice ID'] && ['Canceled', 'Void', 'Uncollectible'].indexOf(i['Invoice Status']) < 0; }
function sameMoney(a, b) { return Math.abs(cents(a) - cents(b)) < 0.005; }
function takenByHand(i) { return Number(i['Amount Received']) > 0; }

// Finds the row this Stripe invoice already has, or the planned row it fulfills. Otherwise it's new.
function decideInvoice(db, s, customerId, again) {
  var mine = db.invoices.filter(function (i) { return i['Stripe Invoice ID'] === s.id; })[0];
  if (mine && !again) return { action: 'update', row: mine };
  if (s.status === 'deleted' || s.status === 'void') return { action: 'skip', why: 'Canceled before it reached the CRM' };
  if (!(s.total > 0)) return { action: 'skip', why: 'Nothing to pay on it' };
  var service = s.subscription && db.services.filter(function (x) { return idList(x['Stripe Subscription ID']).indexOf(s.subscription) >= 0; })[0];
  var asNew = db.answers('stripe-new|' + s.id);
  if (service) {
    var slot = s.total > s.one_time ? periodFor(service, unixDay(s.period_start)) : null;
    var planned = slot && db.invoices.filter(function (i) { return i['Schedule Key'] === slot.key; })[0];
    if (planned && openForStripe(planned) && takenByHand(planned) && !asNew) return { action: 'ask', row: planned };
    if (planned && openForStripe(planned) && !takenByHand(planned)) return { action: 'link', row: planned, service: service };
    return { action: 'new', service: service, slot: planned ? null : slot };
  }
  if (!customerId) return { action: 'new' };
  var named = s.crm && db.services.filter(function (x) { return x['Customer ID'] === customerId && (x['Service ID'] === s.crm.crm_service_id || (s.crm.crm_deal_id && x['Deal ID'] === s.crm.crm_deal_id)); })[0];
  var same = db.invoices.filter(function (i) { return i['Customer ID'] === customerId && openForStripe(i) && sameMoney(i['Invoice Amount'], dollars(s.total)) && (!named || i['Service ID'] === named['Service ID']); });
  if (s.paid_at && !asNew) {
    // The same amount typed in by hand may be this payment. Its typed date can be any day.
    var typed = same.filter(takenByHand)[0];
    if (typed) return { action: s.payments.length ? 'ask' : 'link', row: typed };   // No Stripe payment: it was only marked paid there.
  }
  var free = same.filter(function (i) { return !takenByHand(i); }), projects = {};
  free.forEach(function (i) { projects[i['Service ID'] || 'none'] = true; });
  if (free.length && Object.keys(projects).length === 1) {
    free.sort(function (a, b) { return (a.Type === 'Recurring') - (b.Type === 'Recurring') || (a['Due Date'] || 0) - (b['Due Date'] || 0) || a._row - b._row; });
    return { action: 'link', row: free[0], service: db.services.filter(function (x) { return x['Service ID'] === free[0]['Service ID']; })[0] };
  }
  var theirs = db.services.filter(function (x) { return x['Customer ID'] === customerId; });
  return { action: 'new', service: named || (theirs.length === 1 ? theirs[0] : null), unclear: !named && (free.length > 0 || theirs.length > 1) };
}
function stripeDb() { return { invoices: rows('invoices'), services: rows('services'), payments: rows('payments'), answers: function (k) { return props().getProperty(k) === '1'; } }; }

// ---------- Invoices and payments ----------

function itemText(items) { return String(items).split('\n').map(function (x) { return x.replace(/: -?\$[\d,.]+$/, ''); }).join('; ').slice(0, 200); }
function shortDay(d) { return Utilities.formatDate(d, book().getSpreadsheetTimeZone(), 'MMM d, yyyy'); }

function stripeInvoiceStatus(s, row) {
  if (s.status === 'deleted') return 'Canceled';
  if (s.status === 'void') return 'Void';
  if (s.status === 'uncollectible') return 'Uncollectible';
  if (s.status === 'draft') return s.auto ? 'Scheduled' : 'Drafted';
  // Creating or finalizing an invoice is not sending it. Only Stripe's "sent" message, or a person, says so.
  return s.sent || row['Sent?'] === true ? 'Sent' : s.auto ? 'Auto-Charged' : 'Finalized';
}
function stripeProblem(s) {
  var open = s.disputes.some(function (d) { return ['won', 'lost', 'warning_closed', 'prevented'].indexOf(d.status) < 0; });
  if (open) return 'Disputed';
  if (s.disputes.some(function (d) { return d.status === 'lost'; })) return 'Dispute Lost';
  return s.problem === 'failed' ? 'Payment Failed' : s.problem === 'processing' ? 'Processing' : '';
}

function applyInvoice(s) {
  if (s.status === 'merged') return retireLoosePayment(s);
  if (s.kind === 'payment' && rows('payments').some(function (p) { return p['Stripe Reference'] === s.id && p['External ID'] !== s.id && /^inpay_/.test(p['External ID']); })) return 'Already recorded on its invoice';
  var customer = customerForStripe(s), cid = customer ? customer['Customer ID'] : '', d = decideInvoice(stripeDb(), s, cid);
  if (d.action === 'skip') return d.why;
  if (d.action === 'ask') {
    askSame(s, d.row);
    return null;
  }
  var row = d.row, wasDraft = !row || ['Drafted', 'Scheduled'].indexOf(row['Invoice Status']) >= 0, found = row && cid && !row['Customer ID'], items = s.lines.map(function (l) { return l.text + ': ' + (l.amount < 0 ? '-' : '') + money(Math.abs(dollars(l.amount))); }).join('\n');
  if (!row) {
    row = addInvoice({ 'Invoice Number': (s.kind === 'payment' ? 'PAY-' : 'DRAFT-') + s.id.slice(-8).toUpperCase(), Business: customer ? customer.Business : stripeName(s), Description: itemText(items) || s.description, 'Invoice Amount': dollars(s.total), 'Invoice Status': 'Drafted',
      Type: s.total > s.one_time && s.subscription ? 'Recurring' : 'One-time', 'Schedule Key': d.slot ? d.slot.key : '', 'Billing Period': d.slot ? d.slot.period : s.subscription && s.period_start ? shortDay(unixDay(s.period_start)) + ' to ' + shortDay(unixDay(s.period_end)) : '',
      'Customer ID': cid, 'Service ID': d.service ? d.service['Service ID'] : '', 'Deal ID': d.service ? d.service['Deal ID'] : '' });
    row = find('invoices', row['Invoice Number']);
    if (d.unclear) flag('stripe-project|' + s.id, 'Which project is ' + stripeName(s) + '’s Stripe invoice for ' + money(dollars(s.total)) + ' for? This client has more than one.');
  }
  // Use Stripe's number once it has one, so the CRM, the PDF and the client all say the same thing.
  var number = row['Invoice Number'], history = rows('payments');
  if (s.number && s.number !== number && !find('invoices', s.number) && !history.some(function (p) { return p['Invoice Number'] === number; })) {
    update('invoices', number, { 'Invoice Number': s.number });
    logChange(row.Business, s.number, 'Invoice Number', number, s.number);
    number = s.number;
  }
  var collected = s.payments.reduce(function (sum, p) { return sum + p.amount; }, 0) + s.outside, patch = {}, text = itemText(row['Line Items']);
  function fill(h, v) { if (v !== '' && v !== null && v !== undefined) patch[h] = v; }   // Never empties a filled cell.
  if (cid && row['Customer ID'] !== cid) { patch['Customer ID'] = cid; patch.Business = customer.Business; }
  if (items && (row.Description === '' || row.Description === text)) patch.Description = itemText(items);
  fill('Invoice Amount', dollars(s.total)); fill('Due Date', unixDay(s.due) || (row['Due Date'] ? '' : unixDay(s.period_start || s.created)));
  fill('Subtotal', dollars(s.subtotal)); fill('Discounts', dollars(s.discount)); fill('Tax', dollars(s.tax)); fill('Line Items', items);
  // What was neither paid nor still owed was credited: a credit note, or credit the client already had.
  var credit = Math.max(0, dollars(s.total - collected - s.remaining));
  if (credit || row['Stripe Invoice ID']) patch.Credits = credit;
  if (s.sent) { patch['Sent?'] = true; patch['Date Sent'] = row['Date Sent'] || unixDay(s.sent); fill('Last Resent', unixDay(s.resent)); }
  fill('Invoice Link', s.url); fill('PDF Link', s.pdf); fill('Receipt Link', s.payments.length ? s.payments[s.payments.length - 1].receipt : '');
  fill('Stripe Customer ID', s.customer.id); fill('Stripe Subscription ID', s.subscription);
  patch['Stripe Invoice ID'] = s.id;
  patch['Payment Problem'] = stripeProblem(s);
  patch['Invoice Status'] = stripeInvoiceStatus(s, row);
  var was = row['Invoice Status'], problemWas = row['Payment Problem'];
  row = update('invoices', number, patch);
  if (was !== patch['Invoice Status']) logChange(row.Business, number, 'Invoice', was, patch['Invoice Status'] + ' in Stripe');
  if (problemWas !== patch['Payment Problem']) logChange(row.Business, number, 'Payment problem', problemWas, patch['Payment Problem'] || 'Cleared');

  if (d.action === 'update' && found) joinPlanned(s, number, decideInvoice(stripeDb(), s, cid, true));
  if (cid && collected > 0 && !find('invoices', number)['Service ID']) projectForStripe(s, customer, number);
  var service = find('invoices', number)['Service ID'];
  if (service && s.status !== 'draft' && (wasDraft || found)) setupFeeBilled(s, find('services', service), number);
  recordStripeMoney(s, number);
  refreshStripeProject(service);
  if (d.action !== 'update') settled('stripe-same|' + s.id);
  return customer ? 'Up to date' : 'Saved, but not matched to a customer yet';
}

function askSame(s, row) { ask('stripe-same|' + s.id, 'Stripe shows ' + money(dollars(s.total)) + ' from ' + stripeName(s) + (s.number ? ' on invoice ' + s.number : '') + '. Is it the same money already recorded by hand on ' + row['Invoice Number'] + '?'); }

// An invoice saved before its client or plan was known takes the place of the row planned for it.
function joinPlanned(s, number, d) {
  var plan = d.row;
  if (d.action === 'ask') { askSame(s, plan); return; }
  if (d.action === 'link') {
    update('invoices', number, { 'Schedule Key': plan['Schedule Key'], 'Billing Period': plan['Billing Period'], Type: plan.Type, 'Service ID': plan['Service ID'], 'Deal ID': plan['Deal ID'] });
    replaced(plan, number);
  } else if (d.action === 'new' && d.service) {
    update('invoices', number, { 'Service ID': d.service['Service ID'], 'Deal ID': d.service['Deal ID'] });
    if (d.slot) update('invoices', number, { 'Schedule Key': d.slot.key, 'Billing Period': d.slot.period, Type: 'Recurring' });
  }
  if (d.unclear) ask('stripe-project|' + s.id, 'Which project is ' + stripeName(s) + '’s Stripe invoice for ' + money(dollars(s.total)) + ' for? This client has more than one.');
}
function replaced(plan, number) {
  update('invoices', plan['Invoice Number'], { 'Invoice Status': 'Canceled', 'Schedule Key': '', Notes: (plan.Notes ? plan.Notes + '\n' : '') + 'Billed on ' + number });
  logChange(plan.Business, plan['Invoice Number'], 'Invoice', plan['Invoice Status'], 'Replaced by ' + number);
}

// Stripe sometimes reports money on its own first, then on an invoice. It moves; it isn't added again.
function moveLoosePayment(s, number, p) {
  var loose = /^pi_/.test(p.reference) && rows('payments').filter(function (h) { return h['External ID'] === p.reference; })[0];
  if (!loose || loose['Invoice Number'] === number) return false;
  if (!sameMoney(loose.Amount, dollars(p.amount))) {
    ask('stripe-shared|' + p.id, 'One Stripe payment of ' + money(loose.Amount) + ' from ' + loose.Business + ' covers several invoices. It is recorded on ' + loose['Invoice Number'] + ', and ' + money(dollars(p.amount)) + ' of it belongs to ' + number + '.');
    return true;
  }
  var from = loose['Invoice Number'], old = find('invoices', from);
  updateAll('payments', rows('payments').filter(function (h) { return h['Invoice Number'] === from; }).map(function (h) { return [h['Payment ID'], h['Payment ID'] === loose['Payment ID'] ? { 'Invoice Number': number, 'External ID': p.id } : { 'Invoice Number': number }]; }));
  CACHE = {};
  if (old) replaced(old, number);
  return true;
}
function retireLoosePayment(s) {
  var row = rows('invoices').filter(function (i) { return i['Stripe Invoice ID'] === s.id; })[0];
  if (row && row['Invoice Status'] !== 'Canceled') return null;   // Its invoice hasn't been applied yet. That moves the money.
  return 'Recorded on its invoice';
}

function byHandRow(p) { return (p.Type === 'Payment' || p.Type === 'Deposit') && (/\|duplicate$/.test(p['External ID']) || (p['Recorded By'] !== 'Stripe' && !/^(inpay_|pi_|ch_)/.test(p['External ID']))); }

// Someone confirmed that typed payments are the same money as Stripe's. The typed rows stay, and
// a matching row takes them back out, so Stripe's own dates and fees are the ones that count.
function offsetTyped(number, s) {
  var left = s.payments.reduce(function (n, p) { return n + dollars(p.amount); }, 0);
  rows('payments').filter(function (p) { return p['Invoice Number'] === number && byHandRow(p) && Number(p.Amount) > 0; }).forEach(function (p) {
    var take = cents(Math.min(left, Number(p.Amount)));
    if (take <= 0) return;
    left = cents(left - take);
    recordPayment({ invoice: number, trusted: true, by: 'Stripe', type: p.Type, amount: -take, date: p.Date, method: p.Method, notes: 'Typed by hand. The same money is recorded from Stripe.', externalId: p['Payment ID'] + '|duplicate' });
    CACHE = {};
  });
}

function recordStripeMoney(s, number) {
  var invoice = find('invoices', number), all = rows('payments'), mine = all.filter(function (p) { return p['Invoice Number'] === number; });
  // A payment saved before its customer or project was known is linked now. Amounts never change.
  updateAll('payments', mine.filter(function (p) { return (!p['Customer ID'] && invoice['Customer ID']) || (!p['Service ID'] && invoice['Service ID']); }).map(function (p) {
    var service = invoice['Service ID'] ? find('services', invoice['Service ID']) : null;
    return [p['Payment ID'], { Business: invoice.Business, 'Customer ID': invoice['Customer ID'], 'Service ID': invoice['Service ID'], 'Deal ID': invoice['Deal ID'], Service: (service && service['Service Purchased']) || p.Service }];
  }));
  var byHand = mine.filter(byHandRow).reduce(function (sum, p) { return sum + Number(p.Amount); }, 0);
  function save(p) { p.invoice = number; p.trusted = true; p.by = 'Stripe'; recordPayment(p); CACHE = {}; }

  s.payments.forEach(function (p) {
    var known = all.filter(function (h) { return h['External ID'] === p.id; })[0], sure = p.fee !== null;
    if (known) {
      // Stripe can take a few days to settle its fee. An unknown fee is marked pending, never $0.
      if (sure && known['Fee Status'] !== 'Confirmed') update('payments', known['Payment ID'], { 'Processing Fee': dollars(p.fee), 'Fee Status': 'Confirmed', 'Available On': unixDay(p.available) || '', 'Paid At': known['Paid At'] || fromUnix(p.at), 'Stripe Reference': known['Stripe Reference'] || p.reference || '' });
      return;
    }
    if (s.kind === 'invoice' && moveLoosePayment(s, number, p)) return;
    if (byHand > 0 && dollars(p.amount) > cents(invoice['Remaining Balance'])) flag('stripe-over|' + p.id, invoice.Business + ' has more recorded on ' + number + ' than was owed: ' + money(byHand) + ' typed in by hand and ' + money(dollars(p.amount)) + ' from Stripe. If they are the same money, record a refund for the one typed by hand.');
    save({ amount: dollars(p.amount), date: fromUnix(p.at), at: fromUnix(p.at), type: invoice.Type === 'Deposit' ? 'Deposit' : 'Payment', method: 'Stripe' + (p.method ? ', ' + p.method.replace(/^us_/, '').replace(/_/g, ' ') : ''),
      externalId: p.id, fee: sure ? dollars(p.fee) : '', feeStatus: sure ? 'Confirmed' : 'Pending', available: unixDay(p.available), reference: p.reference });
  });

  // Marked as paid outside Stripe. If it was also typed in here, only the difference is new.
  var before = mine.filter(function (p) { return /\|outside\|/.test(p['External ID']); }).reduce(function (sum, p) { return sum + Number(p.Amount); }, 0), extra = cents(dollars(s.outside) - before - byHand);
  if (extra > 0) save({ amount: extra, date: fromUnix(s.paid_at) || new Date(), method: 'Other', notes: 'Marked in Stripe as paid outside Stripe', externalId: s.id + '|outside|' + s.outside });

  s.refunds.forEach(function (r) {
    var known = all.some(function (h) { return h['External ID'] === r.id; }), base = { type: 'Refund', method: 'Stripe', date: fromUnix(r.at), at: fromUnix(r.at), reference: r.id };
    if (r.shared) return flag('stripe-shared|' + r.id, 'A Stripe refund of ' + money(dollars(r.amount)) + ' to ' + invoice.Business + ' was for a payment that covered several invoices. Record it with Metivus > Record Payment on the right one.');
    if (r.status === 'succeeded' && !known) save(Object.assign(base, { amount: dollars(r.amount), fee: r.fee ? dollars(r.fee) : '', externalId: r.id }));
    if (known && (r.status === 'failed' || r.status === 'canceled')) save(Object.assign(base, { amount: -dollars(r.amount), notes: 'The refund didn’t go through, so the money came back', externalId: r.id + '|failed' }));
  });
  s.disputes.forEach(function (d) {
    d.moves.forEach(function (m) {
      var out = m.amount < 0;
      if (d.shared) return flag('stripe-shared|' + m.id, 'A disputed Stripe payment from ' + invoice.Business + ' covered several invoices. Check it in Stripe.');
      save({ type: out ? 'Dispute' : 'Dispute Reversal', method: 'Stripe', amount: Math.abs(dollars(m.amount)), net: dollars(m.amount), fee: m.fee ? dollars(m.fee) : '', date: fromUnix(m.at), at: fromUnix(m.at), notes: out ? 'Held by Stripe while the dispute is open' : 'Returned after the dispute', externalId: m.id, reference: d.id });
    });
  });
  var refunded = s.refunds.reduce(function (n, r) { return n + (r.status === 'succeeded' ? r.amount : 0); }, 0);
  if (s.credited_after_payment > refunded) flag('stripe-credit|' + s.id + '|' + s.credited_after_payment, invoice.Business + ' was given a ' + money(dollars(s.credited_after_payment)) + ' credit note on ' + number + ' after paying. ' + money(dollars(s.credited_after_payment - refunded)) + ' of it wasn’t refunded by Stripe. If you paid it back another way, record a refund.');
  if (s.overpaid > 0) flag('stripe-overpaid|' + s.id, invoice.Business + ' paid ' + money(dollars(s.overpaid)) + ' too much on ' + number + '. Stripe kept it as credit for their next invoice.');
}

// ---------- Clients and projects ----------

// The one-time fee was billed together with the first month, as the balance after a deposit, or
// for a different amount than planned.
function setupFeeBilled(s, service, number) {
  if (!(s.one_time > 0) || !service || service['Created From'] === 'Stripe') return;
  var planned = rows('invoices').filter(function (i) { return i['Schedule Key'] === service['Service ID'] + '|once' && openForStripe(i) && Number(i['Remaining Balance']) > 0; })[0];
  if (!planned || planned['Invoice Number'] === number) return;
  if (sameMoney(planned['Remaining Balance'], dollars(s.one_time))) {
    if (!takenByHand(planned)) { replaced(planned, number); update('invoices', planned['Invoice Number'], { 'Schedule Key': planned['Schedule Key'] }); return; }
    // Part was already paid another way: that row keeps what it received, and Stripe has the rest.
    var kept = cents(planned['Invoice Amount'] - planned['Remaining Balance']);
    update('invoices', planned['Invoice Number'], { 'Invoice Amount': kept, Notes: (planned.Notes ? planned.Notes + '\n' : '') + money(dollars(s.one_time)) + ' balance billed on ' + number });
    logChange(planned.Business, planned['Invoice Number'], 'Invoice Amount', planned['Invoice Amount'], kept + ', balance billed on ' + number);
  }
  else flag('stripe-amount|' + s.id, service.Business + ' was invoiced ' + money(dollars(s.one_time)) + ' in Stripe (' + number + '), but the CRM planned ' + money(planned['Remaining Balance']) + ' on ' + planned['Invoice Number'] + '. If that covers it, set ' + planned['Invoice Number'] + ' to Canceled, or change its amount to what is left.');
}

// Someone paid in Stripe who has no project here yet. The project's own status is left to a person.
function projectForStripe(s, customer, number) {
  var theirs = rows('services').filter(function (x) { return x['Customer ID'] === customer['Customer ID']; }), project = theirs[0];
  if (theirs.length > 1) return;                            // Already asked which one.
  if (!project) project = newStripeProject(customer, itemText(s.lines.map(function (l) { return l.text; }).join('\n')) || s.description);
  update('invoices', number, { 'Service ID': project['Service ID'], 'Deal ID': project['Deal ID'] });
}
function newStripeProject(customer, text) {
  var known = rows('prices').filter(function (p) { return lower(text).indexOf(lower(p.Service)) >= 0; })[0];
  var made = append('services', { Business: customer.Business, 'Service Purchased': known ? known.Service : String(text || 'Stripe service').replace(/^\d+ × /, '').replace(/ \(at .*$/, '').slice(0, 80), 'Project Status': 'Not Started', 'Assigned To': 'Jake', 'Start Date': today(), 'Next Action': PROJECT_STATUS[0][2],
    Billing: 'Monthly', 'Customer ID': customer['Customer ID'], 'Created From': 'Stripe' });
  linkDeal(made);
  logChange(made.Business, made['Service ID'], 'Client project', '', 'Created from Stripe');
  return find('services', made['Service ID']);
}

// For projects that began in Stripe, the one-time price is the one-time work Stripe has billed.
function refreshStripeProject(serviceId) {
  var project = serviceId && find('services', serviceId);
  if (!project || project['Created From'] !== 'Stripe') return;
  var oneTime = {}, total = 0;
  stripeRecords().forEach(function (r) { if (r.data.kind !== 'subscription') oneTime[r.data.id] = r.data.one_time; });
  rows('invoices').forEach(function (i) { if (i['Service ID'] === serviceId && i['Stripe Invoice ID'] && ['Canceled', 'Void', 'Drafted', 'Scheduled', 'Uncollectible'].indexOf(i['Invoice Status']) < 0) total += oneTime[i['Stripe Invoice ID']] || 0; });
  if (total || project['One-Time Price'] !== '') update('services', serviceId, { 'One-Time Price': dollars(total) });
}

// ---------- Monthly plans ----------

function rhythm(s) {
  var n = s.interval_count, name = { day: 'day', week: 'week', month: 'month', year: 'year' }[s.interval];
  if (!name) return { text: 'Mixed schedule', monthly: 0 };
  return { text: n === 1 ? { day: 'Daily', week: 'Weekly', month: 'Monthly', year: 'Yearly' }[name] : 'Every ' + n + ' ' + name + 's',
    monthly: cents(dollars(s.amount) * { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 }[name] / n) };
}

function decideProject(services, s, customerId, asNew) {
  var linked = services.filter(function (x) { return idList(x['Stripe Subscription ID']).indexOf(s.id) >= 0; })[0];
  if (linked) return { project: linked };
  var theirs = services.filter(function (x) { return x['Customer ID'] === customerId; });
  var named = theirs.filter(function (x) { return s.crm && (x['Service ID'] === s.crm.crm_service_id || (s.crm.crm_deal_id && x['Deal ID'] === s.crm.crm_deal_id)); })[0];
  if (named && !named['Stripe Subscription ID']) return { project: named };
  var free = theirs.filter(function (x) { return !x['Stripe Subscription ID'] && ['Completed'].indexOf(x['Project Status']) < 0; });
  if (!free.length || asNew) return { project: null };
  var price = rhythm(s).monthly, same = free.filter(function (x) { return sameMoney(x['Monthly Price'], price) && Number(x['Monthly Price']) > 0; });
  if (same.length === 1) return { project: same[0] };
  if (!same.length && free.length === 1 && theirs.length === 1) return { project: free[0] };
  return { ask: true };
}

function applySubscription(s) {
  var over = ['canceled', 'incomplete_expired'].indexOf(s.status) >= 0;
  var known = rows('services').some(function (x) { return idList(x['Stripe Subscription ID']).indexOf(s.id) >= 0; });
  if (!known && (over || s.status === 'incomplete' || s.status === 'deleted')) return 'Never started';
  var customer = customerForStripe(s);
  if (!customer) return null;
  var d = decideProject(rows('services'), s, customer['Customer ID'], props().getProperty('stripe-new|' + s.id) === '1');
  if (d.ask) { ask('stripe-project|' + s.id, 'Which project is ' + customer.Business + '’s ' + money(dollars(s.amount)) + ' Stripe subscription for?'); return null; }
  var project = d.project || newStripeProject(customer, s.description), id = project['Service ID'], beat = rhythm(s), patch = { 'Stripe Subscription ID': s.id };
  settled('stripe-project|' + s.id);

  var started = rows('invoices').some(function (i) { return i['Service ID'] === id && i.Type === 'Recurring' && i['Schedule Key'] && (i['Stripe Invoice ID'] || takenByHand(i)); });
  if (!s.varies && beat.monthly > 0) patch['Monthly Price'] = beat.monthly;
  if (!started || !project['Monthly Start']) patch['Monthly Start'] = unixDay(s.start);
  patch.Billing = beat.text === 'Yearly' ? 'Yearly' : 'Monthly';
  var ended = unixDay(s.ended), ends = unixDay(s.ends), begin = patch['Monthly Start'] || dayOf(project['Monthly Start']), agreed = Number(project.Months) || 0;
  if (ends && !agreed && !known && !ended) patch.Months = Math.max(1, Math.round((ends.getFullYear() - begin.getFullYear()) * 12 + ends.getMonth() - begin.getMonth() + (ends.getDate() - begin.getDate()) / 30));
  var finish = agreed || patch.Months ? addMonths(begin, agreed || patch.Months) : null, stop = ended || (known || agreed ? ends : null);
  // Only a stop before the agreed end is news. Finishing on time needs nothing.
  if (stop && (!finish || dayGap(stop, finish) > 5)) {
    patch['Service End Date'] = stop;
    if (finish) flag('stripe-early|' + s.id, customer.Business + '’s monthly payments stop on ' + shortDay(stop) + ' in Stripe, before the ' + (agreed || patch.Months) + ' months agreed. Still to Collect keeps the full agreement until you change Months.');
  } else if (/ends/.test(project['Stripe Billing']) && !stop) patch['Service End Date'] = null;   // The cancellation was undone in Stripe.
  if (agreed && !ends && !ended) flag('stripe-noend|' + s.id, customer.Business + ' agreed to ' + agreed + ' monthly payments, but the Stripe subscription has no end date. Stripe will keep charging after ' + shortDay(finish) + ' unless you set one.');
  else settled('stripe-noend|' + s.id);
  var state = over || s.status === 'deleted' ? ', ended' : s.paused ? ', paused' : s.status === 'past_due' || s.status === 'unpaid' ? ', payment overdue' : s.status === 'trialing' ? ', free trial' : '';
  patch['Stripe Billing'] = (s.varies ? 'Varies' : beat.text) + state + (ends && !ended ? ', ends ' + shortDay(ends) : '');
  patch['Next Stripe Charge'] = !ended && !s.paused && s.next && (!s.ends || s.next < s.ends - 86400) ? unixDay(s.next) : null;
  if (project['Monthly Price'] !== '' && patch['Monthly Price'] && !sameMoney(project['Monthly Price'], patch['Monthly Price'])) logChange(customer.Business, id, 'Monthly Price', project['Monthly Price'], patch['Monthly Price'] + ' in Stripe');
  if (dayOf(project['Monthly Start']) && patch['Monthly Start'] && +dayOf(project['Monthly Start']) !== +patch['Monthly Start']) logChange(customer.Business, id, 'Monthly Start', shortDay(project['Monthly Start']), shortDay(patch['Monthly Start']) + ' in Stripe');
  if (project['Stripe Billing'] !== patch['Stripe Billing']) logChange(customer.Business, id, 'Stripe plan', project['Stripe Billing'], patch['Stripe Billing']);
  update('services', id, patch);
  claimPeriods(s, id);
  refreshUnsent(find('services', id));
  return 'Up to date';
}

// Invoices that arrived before their plan did are given the month they belong to.
function claimPeriods(s, serviceId) {
  stripeRecords().filter(function (r) { return r.data.subscription === s.id && r.data.total > r.data.one_time; }).sort(function (a, b) { return a.data.created - b.data.created; }).forEach(function (r) {
    var row = rows('invoices').filter(function (i) { return i['Stripe Invoice ID'] === r.data.id; })[0];
    if (!row || row['Schedule Key'] || !row['Customer ID'] || ['Canceled', 'Void'].indexOf(row['Invoice Status']) >= 0) return;
    joinPlanned(r.data, row['Invoice Number'], decideInvoice(stripeDb(), r.data, row['Customer ID'], true));
    if (r.data.status !== 'draft') setupFeeBilled(r.data, find('services', serviceId), row['Invoice Number']);
  });
}

// ---------- Checking the books ----------

// Compares every applied Stripe record with the CRM, puts right what it can, and lists the rest.
function auditStripe(repair) {
  var out = { invoices: 0, stripe: 0, crm: 0, refunds: 0, fees: 0, pending: 0, byHand: 0, held: 0, problems: [] };
  function look() {
    var invoices = {}, paid = {}, found = [];
    out.invoices = out.stripe = out.held = 0;
    rows('invoices').forEach(function (i) { if (i['Stripe Invoice ID']) invoices[i['Stripe Invoice ID']] = i; });
    rows('payments').forEach(function (p) { paid[p['External ID']] = p; });
    stripeRecords().forEach(function (r) {
      var s = r.data, i = invoices[s.id];
      if (s.kind === 'subscription' || !s.id || s.status === 'merged') return;
      if (/^Waiting/.test(r.Result)) out.held++;
      if (!i || Number(r.Applied) !== Number(r.Version)) return;
      out.invoices++;
      var wrong = [], missing = s.payments.filter(function (p) { out.stripe = cents(out.stripe + dollars(p.amount)); return !paid[p.id]; });
      if (missing.length) wrong.push('a payment is missing');
      if (!sameMoney(i['Invoice Amount'], dollars(s.total))) wrong.push('the amount is ' + money(i['Invoice Amount']) + ', but Stripe says ' + money(dollars(s.total)));
      if (['open', 'paid'].indexOf(s.status) >= 0 && !sameMoney(i['Remaining Balance'], dollars(s.remaining))) wrong.push('it shows ' + money(i['Remaining Balance']) + ' left to pay, but Stripe says ' + money(dollars(s.remaining)));
      if (wrong.length) found.push({ key: r.Key, id: s.id, text: i.Business + ', ' + i['Invoice Number'] + ': ' + wrong.join(', and ') });
    });
    return found;
  }
  var wrong = look();
  if (repair && wrong.length) { wrong.forEach(function (w) { applyStripeRow(w.key); }); SpreadsheetApp.flush(); CACHE = {}; wrong = look(); }
  rows('payments').forEach(function (p) {
    var ours = p['Recorded By'] === 'Stripe', got = p.Type === 'Payment' || p.Type === 'Deposit';
    if (got && ours && !/\|(outside\||duplicate$)/.test(p['External ID'])) out.crm = cents(out.crm + Number(p.Amount)); else if (got) out.byHand = cents(out.byHand + Number(p.Amount));
    if (p.Type === 'Refund') out.refunds = cents(out.refunds + Number(p.Amount));
    out.fees = cents(out.fees + Number(p['Processing Fee'] || 0));
    if (p['Fee Status'] === 'Pending') out.pending++;
  });
  if (repair) {
    var still = {};
    wrong.forEach(function (w) { still['stripe-differs|' + w.id] = true; ask('stripe-differs|' + w.id, w.text + '. If it was paid another way, mark it as paid in Stripe too.'); });
    rows('review').forEach(function (r) { if (/^stripe-differs\|/.test(r['Review ID']) && !still[r['Review ID']]) settled(r['Review ID']); });
  }
  out.problems = wrong.map(function (w) { return w.text; });
  return out;
}

// ---------- Importing history ----------

// Works out what an import would do, without changing anything.
function previewImport() {
  var customers = rows('customers'), db = stripeDb(), lines = [], sum = { customers: 0, invoices: 0, payments: 0, linked: 0, ask: 0, collected: 0, refunded: 0 }, seen = {};
  stripeRecords().filter(function (r) { return /^Waiting/.test(r.Result); }).sort(function (a, b) { return a.data.created - b.data.created; }).forEach(function (r) {
    var s = r.data;
    if (s.kind === 'subscription' || s.status === 'merged') return;
    var who = decideCustomer(customers, s), key = stripeCustomerKey(s), plan = decideInvoice(db, s, who.customer ? who.customer['Customer ID'] : ''), what;
    if (plan.action === 'skip') { lines.push([shortDay(unixDay(s.created)), stripeName(s), s.number || '', dollars(s.total), 0, 'Skip', plan.why]); return; }
    if (plan.action === 'ask') { sum.ask++; what = 'Ask you: may already be recorded by hand on ' + plan.row['Invoice Number']; }
    else if (who.action === 'ask') { sum.ask++; what = 'Add, then ask which customer it is'; }
    else if (plan.action === 'link') { sum.linked++; what = 'Link to ' + plan.row['Invoice Number']; plan.row['Stripe Invoice ID'] = s.id; }
    else what = who.action === 'new' ? 'Add, with a new customer' : 'Add for ' + who.customer.Business;
    if (who.action === 'new' && !seen[key]) { seen[key] = true; sum.customers++; customers.push({ 'Customer ID': STRIPE_NEW + key, Business: s.customer.name || '', Emails: s.customer.email || '', 'Stripe Customer ID': key }); }
    var got = plan.action === 'ask' ? 0 : s.payments.reduce(function (n, p) { return n + p.amount; }, 0) + s.outside, back = plan.action === 'ask' ? 0 : s.refunds.reduce(function (n, x) { return n + (x.status === 'succeeded' ? x.amount : 0); }, 0);
    if (plan.action !== 'ask') { sum.invoices++; sum.payments += s.payments.length + (s.outside ? 1 : 0); }
    sum.collected = cents(sum.collected + dollars(got)); sum.refunded = cents(sum.refunded + dollars(back));
    lines.push([shortDay(unixDay(s.created)), stripeName(s), s.number || '', dollars(s.total), dollars(got), plan.action === 'ask' ? 'Ask' : 'Import', what]);
  });
  return { sum: sum, lines: lines };
}

function writeImportReport(preview) {
  var ss = book(), name = 'Stripe Import Report', sheet = ss.getSheetByName(name) || ss.insertSheet(name, ss.getSheets().length), head = ['Date', 'Customer', 'Invoice', 'Amount', 'Paid', 'Result', 'What will happen'];
  sheet.clear();
  sheet.getRange(1, 1, 1, 7).setValues([head]).setBackground(BRAND.sky).setFontColor(BRAND.dusk).setFontWeight('bold');
  if (preview.lines.length) { sheet.getRange(2, 1, preview.lines.length, 7).setValues(preview.lines.map(function (l) { return l.map(safe); })); sheet.getRange(2, 4, preview.lines.length, 2).setNumberFormat('$#,##0.00'); }
  sheet.setFrozenRows(1); sheet.setColumnWidths(1, 6, 140); sheet.setColumnWidth(7, 340);
  ss.setActiveSheet(sheet);
}

// ---------- The Stripe menu ----------

// Leaves a note for the next read. If this run can't finish it, the 5-minute update does.
function askStripe(what) {
  var id = Utilities.getUuid();
  withLock(function () { CACHE = {}; update('stripe', 'request', { Snapshot: JSON.stringify({ id: id, what: what }) }); });
  return id;
}
function stripeConnected() {
  var s = stripeStatus();
  if (s.at) return s;
  SpreadsheetApp.getUi().alert('Stripe', 'Stripe isn’t connected yet. Choose Metivus > Stripe > Connect Stripe.', SpreadsheetApp.getUi().ButtonSet.OK);
  return null;
}

function stripeSyncNow() {
  if (!stripeConnected()) return;
  updateFromStripe();
  var h = stripeHealth();
  book().toast(h.ok ? 'Everything in Stripe is in the CRM.' : 'Stripe needs a look: ' + h.text + '.', 'Stripe', 8);
}
function stripeReconcile() {
  if (!stripeConnected()) return;
  var id = askStripe('reconcile');
  updateFromStripe();
  var finished = stripeStatus().done === id;
  var a = withLock(function () { CACHE = {}; return auditStripe(true); });
  refreshDashboard();
  showAudit('Reconcile Payments', a, finished ? '\n\nEvery invoice was just checked against Stripe.' : '\n\nStripe is still being checked from scratch. Anything it finds appears within about 5 minutes.');
}
function stripeAudit() { if (stripeConnected()) { CACHE = {}; showAudit('Financial audit', auditStripe(false), ''); } }
function showAudit(title, a, more) {
  SpreadsheetApp.getUi().alert(title, [a.invoices + ' Stripe invoices checked', 'Paid through Stripe: ' + money(a.stripe) + ' in Stripe, ' + money(a.crm) + ' in the CRM', 'Paid other ways: ' + money(a.byHand), 'Refunded: ' + money(a.refunds), 'Processing fees: ' + money(a.fees) + (a.pending ? ' (' + a.pending + ' still pending)' : '')]
    .concat(a.held ? [a.held + ' older records are waiting for Import Stripe History'] : []).join('\n') + '\n\n' + (a.problems.length ? 'Needs a look:\n' + a.problems.slice(0, 10).join('\n') : 'Everything matches.') + more, SpreadsheetApp.getUi().ButtonSet.OK);
}

function stripeHealth() {
  var s = stripeStatus(), ago = s.at ? Date.now() / 1000 - s.at : 0;
  if (!s.at) return { ok: false, text: 'not connected yet' };
  if (ago > 1800) return { ok: false, text: 'no update since ' + Utilities.formatDate(fromUnix(s.at), book().getSpreadsheetTimeZone(), 'MMM d, h:mm a') };
  if (s.error) return { ok: false, text: s.error };
  if (s.stuck) return { ok: false, text: s.stuck + ' update' + (s.stuck === 1 ? ' is' : 's are') + ' stuck' };
  return { ok: true, text: 'connected' };
}
function checkStripe() {
  var s = stripeStatus(), h = stripeHealth(), all = s.at ? stripeRecords() : [], tz = book().getSpreadsheetTimeZone();
  function when(t) { return t ? Utilities.formatDate(fromUnix(t), tz, 'MMM d, h:mm a') : 'not yet'; }
  function open(test) { return rows('review').filter(function (r) { return r.Done !== true && test.test(r['Review ID']); }).length; }
  var lines = [(h.ok ? '✓ ' : '✗ ') + 'Stripe: ' + h.text];
  if (s.at) lines.push('Account: ' + (s.name || 'unknown') + ' (' + s.account + ')' + (s.confirmed ? '' : ', confirmed by the name on its invoices'), 'Mode: ' + (s.mode === 'live' ? 'live, real money' : 'test'),
    '', 'Last change in Stripe: ' + when(s.last_event), 'Last sync: ' + when(s.at), 'Last full reconciliation: ' + when(s.full),
    '', 'Updates waiting: ' + (s.waiting + all.filter(function (r) { return Number(r.Version) > Number(r.Applied || 0) && !/^Waiting|^Needs/.test(r.Result); }).length), 'Older records waiting to import: ' + all.filter(function (r) { return /^Waiting/.test(r.Result); }).length,
    'Invoices not matched: ' + open(/^stripe-(customer|same|project)\|/), 'Differences to look at: ' + open(/^stripe-(differs|over|shared|amount)\|/));
  SpreadsheetApp.getUi().alert('Stripe connection', lines.join('\n'), SpreadsheetApp.getUi().ButtonSet.OK);
}

function importStripeHistory() {
  var ui = SpreadsheetApp.getUi(), P = props(), s = stripeConnected();
  if (!s) return;
  if (P.getProperty('stripeImport') === 'yes') { CACHE = {}; syncStripe(); refreshDashboard(); ui.alert('Stripe history', 'Your history is already imported. Anything new comes in by itself.', ui.ButtonSet.OK); return; }
  // Ask again if another request has taken this one's place.
  var asked = P.getProperty('stripeAsked');
  if (!asked || (s.done !== asked && parsed(find('stripe', 'request').Snapshot).id !== asked)) P.setProperty('stripeAsked', askStripe('history'));
  if (s.done !== P.getProperty('stripeAsked')) { updateFromStripe(); s = stripeStatus(); }
  if (s.done !== P.getProperty('stripeAsked')) { ui.alert('Collecting your Stripe history', 'Nothing has been changed. In about 5 minutes, choose Import Stripe History again to see exactly what would be added.' + (s.waiting ? '\n\n' + s.waiting + (s.waiting === 1 ? ' record' : ' records') + ' couldn’t be read yet and will be tried again.' : ''), ui.ButtonSet.OK); return; }
  CACHE = {}; syncStripe(); CACHE = {};
  var p = previewImport(), now = rows('payments').reduce(function (n, x) { return n + Number(x['Net Amount'] || 0); }, 0);
  writeImportReport(p);
  if (!p.lines.length) { P.setProperty('stripeImport', 'yes'); ui.alert('Stripe history', 'There is nothing older to import.', ui.ButtonSet.OK); return; }
  var answer = ui.alert('Import this history?', p.sum.invoices + ' invoices and ' + p.sum.payments + ' payments\n' + p.sum.customers + ' new customers\n' + p.sum.linked + ' linked to invoices already here\n' + p.sum.ask + ' that need your answer\n\nCollected All Time goes from ' + money(now) + ' to ' + money(cents(now + p.sum.collected - p.sum.refunded)) +
    '.\n\nThe Stripe Import Report tab lists every one. Nothing you typed in is removed.', ui.ButtonSet.OK_CANCEL);
  if (answer !== ui.Button.OK) return;
  P.setProperty('stripeImport', 'yes');
  CACHE = {}; syncStripe(); refreshDashboard();
  var left = stripeRecords().filter(function (r) { return Number(r.Version) > Number(r.Applied || 0); }).length;
  ui.alert('Stripe history', left ? 'Most of it is in. The remaining ' + left + ' finish by themselves, unless they need your answer under Review Unmatched Invoices.' : 'All of it is in.', ui.ButtonSet.OK);
}

function openStripe(path, title) {
  var url = 'https://dashboard.stripe.com/' + (stripeStatus().mode === 'test' ? 'test/' : '') + path;
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput('<a style="font:600 15px Inter,Arial;color:' + BRAND.indigo + '" target="_blank" rel="noopener" href="' + url + '" onclick="setTimeout(function(){google.script.host.close()},300)">Open in Stripe</a>').setWidth(260).setHeight(60), title);
}
function openStripeDashboard() { openStripe('dashboard', 'Stripe Dashboard'); }
function stripeLink(id) { return 'https://dashboard.stripe.com/' + (isTestBook() ? 'test/' : '') + (/^pi_/.test(id) ? 'payments/' : 'invoices/') + id; }
function viewStripeInvoice() {
  var sheet = book().getActiveSheet(), at = sheet.getActiveRange(), row = at ? at.getRow() : 0;
  var i = keyForTab(sheet.getName()) === 'invoices' && rows('invoices').filter(function (r) { return r._row === row; })[0];
  if (!i || !/^\w+$/.test(i['Stripe Invoice ID'])) { SpreadsheetApp.getUi().alert('On the Invoices tab, click a row that came from Stripe, then choose View Stripe Invoice again.'); return; }
  openStripe(stripeLink(i['Stripe Invoice ID']).split('.com/')[1].replace('test/', ''), i['Invoice Number']);
}

// ---------- Questions only a person can answer ----------

function stripeQuestion() { return rows('review').filter(function (r) { return r.Done !== true && /^stripe-(customer|same|project)\|/.test(r['Review ID']); })[0]; }
function stripeReview() {
  var q = stripeQuestion(), ui = SpreadsheetApp.getUi();
  if (!q) { ui.alert('Stripe', 'Nothing to match. Every Stripe invoice has a home.', ui.ButtonSet.OK); return; }
  var id = q['Review ID'], kind = id.split('|')[0], options;
  if (kind === 'stripe-customer') options = [['new', 'Add as a new customer']].concat(customerOptions());
  else if (kind === 'stripe-same') options = [['same', 'Yes, it’s the same money'], ['new', 'No, it’s a separate payment']];
  else {
    var c = decideCustomer(rows('customers'), stripeRow(id.split('|')[1]).data).customer;
    options = rows('services').filter(function (x) { return c && x['Customer ID'] === c['Customer ID']; }).map(function (x) { return [x['Service ID'], (x['Service Purchased'] || 'Project') + ', ' + x['Project Status']]; }).concat([['new', 'A new project']]);
  }
  openForm('Review Unmatched Invoices', 'stripeAnswer', 'Save', [['answer', 'Your answer', 'select', options.map(function (o) { return [id + '::' + o[0], o[1]]; }), true]], q['What to Check']);
}

function saveStripeAnswer(text) {
  var at = String(text).lastIndexOf('::'), review = text.slice(0, at), choice = text.slice(at + 2), kind = review.split('|')[0], key = review.split('|')[1];
  if (at < 0 || !find('review', review)) throw new Error('Choose an answer.');
  if (kind === 'stripe-customer') {
    var theirs = stripeRecords().filter(function (r) { return r.data.customer && stripeCustomerKey(r.data) === key; });
    if (!theirs.length) throw new Error('That Stripe customer is no longer in the feed.');
    if (choice === 'new') newStripeCustomer(theirs[0].data);
    else linkStripeCustomer(find('customers', choice), key);
    theirs.sort(function (a, b) { return (b.data.kind === 'subscription') - (a.data.kind === 'subscription'); }).forEach(function (r) { CACHE = {}; applyStripeRow(r.Key); });
  } else if (kind === 'stripe-same') {
    var s = stripeRow(key).data;
    if (choice === 'new') props().setProperty('stripe-new|' + key, '1');
    else {
      var mine = rows('invoices').filter(function (i) { return i['Stripe Invoice ID'] === s.id; })[0];
      var row = decideInvoice(stripeDb(), s, (decideCustomer(rows('customers'), s).customer || {})['Customer ID'], true).row;
      if (!row) throw new Error('That invoice has changed since. Choose Metivus > Stripe > Sync Stripe Now, then try again.');
      offsetTyped(row['Invoice Number'], s);
      if (mine) joinPlanned(s, mine['Invoice Number'], { action: 'link', row: find('invoices', row['Invoice Number']) });
      else update('invoices', row['Invoice Number'], { 'Stripe Invoice ID': s.id });
    }
    reapplyStripe(key);
  } else {
    var record = stripeRow(key), who = decideCustomer(rows('customers'), record.data).customer, invoice = rows('invoices').filter(function (i) { return i['Stripe Invoice ID'] === key; })[0];
    if (record.data.kind === 'subscription') {
      if (choice === 'new') props().setProperty('stripe-new|' + key, '1'); else update('services', choice, { 'Stripe Subscription ID': key });
    } else if (invoice) {
      var project = choice === 'new' ? newStripeProject(who, invoice.Description) : find('services', choice);
      update('invoices', invoice['Invoice Number'], { 'Service ID': project['Service ID'], 'Deal ID': project['Deal ID'] });
      // It may be the invoice that was already planned for that project.
      var plan = rows('invoices').filter(function (i) { return i['Service ID'] === project['Service ID'] && i['Schedule Key'] && openForStripe(i) && !takenByHand(i) && sameMoney(i['Invoice Amount'], invoice['Invoice Amount']); })[0];
      if (plan && !invoice['Schedule Key']) joinPlanned(record.data, invoice['Invoice Number'], { action: 'link', row: plan });
      else if (record.data.status !== 'draft') setupFeeBilled(record.data, project, invoice['Invoice Number']);
    }
    reapplyStripe(key);
  }
  settled(review);
  CACHE = {};
  return 'Saved.' + (stripeQuestion() ? ' There is another one to match: choose Review Unmatched Invoices again.' : ' The CRM will remember it.');
}
