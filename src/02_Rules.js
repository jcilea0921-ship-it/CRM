// Business rules with no spreadsheet access, so they can be tested on their own.

var DAY = 86400000;

function dayOf(value) {
  if (!(value instanceof Date) || isNaN(value)) return null;
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}
function addDays(date, n) { return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n); }
function addMonths(date, n) {
  var last = new Date(date.getFullYear(), date.getMonth() + n + 1, 0).getDate();
  return new Date(date.getFullYear(), date.getMonth() + n, Math.min(date.getDate(), last));
}
function dayGap(from, to) { return Math.round((dayOf(to) - dayOf(from)) / DAY); }
function money(n) { return '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
function cents(n) { return Math.round(Number(n || 0) * 100) / 100; }
function lower(s) { return String(s == null ? '' : s).trim().toLowerCase(); }

function stageInfo(stage) {
  var i = STAGE_NAMES.indexOf(stage);
  return i < 0 ? null : { step: stage === 'Lost' || stage === 'On Hold' ? 0 : i + 1, action: STAGES[i][1], owner: STAGES[i][2] };
}
function isSuggested(action) {
  return !action || /^Reschedule the canceled/.test(action) || STAGES.some(function (s) { return s[1] === action; }) || PROJECT_STATUS.some(function (s) { return s[2] === action; });
}

// ---------- Questionnaires ----------

var ANSWER_LABELS = {
  'business-location': 'Location', industry: 'Industry', size: 'Number of employees', description: 'What the business does',
  improvements: 'Areas to improve', tasks: 'Time-consuming tasks', software: 'Current software', 'software-other': 'Other software',
  experience: 'Experience with AI', barriers: 'Concerns about AI', 'barriers-other': 'Other concerns', goals: 'Goals', timing: 'When to start',
  'full-name': 'Full name', role: 'Role', phone: 'Phone', website: 'Website', notes: 'Anything else'
};
function answerLabel(key) {
  if (ANSWER_LABELS[key]) return ANSWER_LABELS[key];
  var words = String(key).replace(/[-_]+/g, ' ');           // A question added later still gets a readable name.
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Newer rows carry the answers as JSON. Older rows only have "key: value" lines, where an
// answer can itself contain line breaks, so only known keys start a new answer.
function parseAnswers(text, json) {
  if (json) {
    try {
      var data = JSON.parse(json), out = {};
      Object.keys(data).forEach(function (k) { out[k] = Array.isArray(data[k]) ? data[k].join(', ') : String(data[k]); });
      return out;
    } catch (err) { /* fall back to the text */ }
  }
  var answers = {}, current = null;
  String(text || '').split('\n').forEach(function (line) {
    var m = /^([A-Za-z][\w-]*): ?(.*)$/.exec(line);
    var key = m && m[1].toLowerCase();
    if (m && ANSWER_LABELS[key] && !(key in answers)) { current = key; answers[key] = m[2]; }
    else if (current) answers[current] += '\n' + line;
    else if (line) { current = 'other'; answers.other = line; }
  });
  return answers;
}
function describeAnswers(answers) {
  return Object.keys(answers).map(function (k) { return answerLabel(k) + ': ' + answers[k]; }).join('\n\n');
}

// ---------- Matching people ----------

var SHARED_MAIL = ['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com', 'aol.com', 'me.com', 'live.com', 'msn.com', 'proton.me', 'protonmail.com', 'comcast.net', 'verizon.net'];
function emailList(value) { return String(value || '').split(/[,;\s]+/).map(lower).filter(function (e) { return e.indexOf('@') > 0; }); }
function mailDomain(email) { return lower(email).split('@')[1] || ''; }
function ownDomain(email) { var d = mailDomain(email); return d && SHARED_MAIL.indexOf(d) < 0 ? d : ''; }

function findByEmail(customers, email) {
  var e = lower(email);
  return e ? customers.filter(function (c) { return emailList(c.Emails).indexOf(e) >= 0; })[0] || null : null;
}

// Same email means same customer. Same name *and* same company email domain means a second contact at
// one business. A matching name alone is never merged; it is flagged for a person to decide.
function matchCustomer(customers, business, email) {
  var hit = findByEmail(customers, email);
  if (hit) return { customer: hit, flag: null };
  var same = lower(business) ? customers.filter(function (c) { return lower(c.Business) === lower(business); }) : [];
  var domain = ownDomain(email);
  var colleague = domain && same.filter(function (c) { return emailList(c.Emails).some(function (e) { return ownDomain(e) === domain; }); })[0];
  if (colleague) return { customer: colleague, flag: null };
  return { customer: null, flag: same.length ? same[0] : null };
}

// ---------- Calendar ----------

function meetingType(title) {
  var t = lower(title);
  if (/present|demo|pitch/.test(t)) return 'Presentation';
  if (/technical|scoping|tech call/.test(t)) return 'Technical meeting';
  if (/implement|onboard|kick-?off|training/.test(t)) return 'Implementation meeting';
  if (/check-?in|review|monthly/.test(t)) return 'Client check-in';
  if (/discovery|intro|consult|questionnaire/.test(t)) return 'Discovery call';
  if (/follow/.test(t)) return 'Follow-up meeting';
  return '';
}

// Decides which customer an event belongs to. Anything that isn't clearly business is ignored, so
// personal events never reach the CRM. A likely but unproven match goes to Needs Review.
function matchEvent(event, db) {
  var known = db.meetings.filter(function (m) { return m['Event ID'] === event.id && m['Customer ID']; })[0];
  if (known) return { customerId: known['Customer ID'], dealId: known['Deal ID'] };
  var tag = event.extendedProperties && event.extendedProperties.private;
  if (tag && tag.crmCustomer) return { customerId: tag.crmCustomer, dealId: tag.crmDeal || '' };
  var guests = (event.attendees || []).map(function (a) { return lower(a.email); });
  var hits = {};
  guests.forEach(function (g) { var c = findByEmail(db.customers, g); if (c) hits[c['Customer ID']] = true; });
  var ids = Object.keys(hits);
  if (ids.length === 1) return { customerId: ids[0], dealId: '' };
  if (ids.length > 1) return { review: 'more than one customer is invited' };
  var title = lower(event.summary);
  var maybe = db.customers.filter(function (c) {
    var domains = emailList(c.Emails).map(ownDomain).filter(String);
    return (lower(c.Business).length > 3 && title.indexOf(lower(c.Business)) >= 0) ||
      guests.some(function (g) { return ownDomain(g) && domains.indexOf(ownDomain(g)) >= 0; });
  })[0];
  return maybe ? { review: 'it may be with ' + maybe.Business } : null;
}

// ---------- Billing ----------

// The invoices a service should have. Each has a key, so running this twice never bills twice.
function plannedInvoices(service, today) {
  var plan = [], id = service['Service ID'], name = service['Service Purchased'] || 'Project', byStripe = !!service['Stripe Subscription ID'];
  if (Number(service['One-Time Price']) > 0 && service['Created From'] !== 'Stripe') {   // Stripe already billed those.
    plan.push({ key: id + '|once', type: 'One-time', period: '', amount: cents(service['One-Time Price']), description: name, due: null });
  }
  var monthly = Number(service['Monthly Price']), start = dayOf(service['Monthly Start']);
  if (!(monthly > 0) || !start) return plan;
  if (byStripe && !/^(Monthly|Yearly)/.test(service['Stripe Billing'])) return plan;   // Weekly, quarterly: only real invoices.
  var yearly = service.Billing === 'Yearly', step = yearly ? 12 : 1, months = Number(service.Months) || 0;
  var ends = months ? addMonths(start, months) : null, stopped = dayOf(service['Service End Date']);
  if (stopped && (!ends || stopped < ends)) ends = stopped;
  var count = months ? Math.ceil(months / step) : 600;
  for (var n = 0; n < count; n++) {
    var due = addMonths(start, n * step);
    if (ends && due >= ends) break;
    if (!months) {                                        // Ongoing: only the current and next payment.
      if (due > addDays(today, 31 * step)) break;
      if (due < addDays(today, -31)) continue;
    } else if (byStripe && due < addDays(today, -31)) continue;   // Stripe has the real record of the past.
    var span = months ? Math.min(step, months - n * step) : step;
    plan.push({ key: id + '|' + (n + 1), type: 'Recurring', period: months ? (n + 1) + ' of ' + count : 'Payment ' + (n + 1),
      amount: cents(monthly * span), description: name + (yearly ? ' (yearly)' : ' (monthly)'), due: due });
  }
  return plan;
}

// Which scheduled payment a billing period belongs to, or null if it isn't one of them.
// The day can differ by a week or two, for example when a client moves from checks to Stripe.
function periodFor(service, date) {
  var start = dayOf(service['Monthly Start']), day = dayOf(date), step = service.Billing === 'Yearly' ? 12 : 1, months = Number(service.Months) || 0;
  if (!start || !day || !/^(Monthly|Yearly)/.test(service['Stripe Billing'])) return null;
  var n = Math.round(((day.getFullYear() - start.getFullYear()) * 12 + day.getMonth() - start.getMonth() + (day.getDate() - start.getDate()) / 30) / step);
  if (n < 0 || (months && n * step >= months)) return null;
  return { key: service['Service ID'] + '|' + (n + 1), due: addMonths(start, n * step), period: months ? (n + 1) + ' of ' + Math.ceil(months / step) : 'Payment ' + (n + 1) };
}

function checkPayment(invoice, payment) {
  var amount = cents(payment.amount), received = cents(invoice['Amount Received']), balance = cents(invoice['Remaining Balance']);
  if (!(amount > 0)) return 'Enter an amount above $0.';
  if (!dayOf(payment.date)) return 'Enter the date the money arrived.';
  if (payment.type === 'Refund') {
    var left = cents(received - Number(invoice.Refunds || 0));
    return amount > left ? 'You can refund up to ' + money(left) + ' on this invoice.' : '';
  }
  if (invoice['Invoice Status'] === 'Canceled' || invoice['Invoice Status'] === 'Void') return 'This invoice is canceled, so it can’t take a payment.';
  return amount > balance ? 'That is more than the ' + money(balance) + ' still owed on this invoice.' : '';
}

// ---------- To-do lists ----------

function buildTasks(db, today) {
  var tasks = [], blocked = {};
  db.customers.forEach(function (c) { if (c['Do Not Contact'] === true) blocked[c['Customer ID']] = true; });
  db.outreach.forEach(function (o) { if (o.Status === 'Do Not Contact' && o['Customer ID']) blocked[o['Customer ID']] = true; });

  function add(owner, business, action, due, tab, id, priority) {
    due = dayOf(due);
    var gap = due ? dayGap(today, due) : null;
    tasks.push({ owner: owner || 'Joe', business: business, action: action, due: due, tab: tab, id: id,
      priority: gap !== null && gap < 0 ? 'Overdue' : gap === 0 ? 'Today' : priority || 'Normal',
      rank: gap === null ? 3 : gap < 0 ? 0 : gap === 0 ? 1 : 2 });
  }

  var openDeal = {};
  db.deals.forEach(function (d) {
    var stage = d['Current Stage'], info = stageInfo(stage);
    if (!info || stage === 'Lost') return;
    openDeal[d['Customer ID']] = true;
    if (blocked[d['Customer ID']]) return;
    if (stage === 'On Hold') {
      if (dayOf(d['Review Date']) && dayGap(today, d['Review Date']) <= 0) add(d['Assigned To'], d.Business, info.action, d['Review Date'], 'deals', d['Deal ID']);
      return;
    }
    if (info.step >= STAGE.WON) return;                   // The project and its invoices take over from here.
    var action = d['Next Action'] || info.action;
    var due = d['Due Date'] || (stage === 'Meeting Scheduled' || stage === 'Presentation Scheduled' ? d['Next Meeting'] : '');
    add(d['Assigned To'] || info.owner, d.Business, action, due, 'deals', d['Deal ID'], d.Priority);
    if (stage === 'Building Presentation') add(d['Assigned To'] === 'Jake' ? 'Joe' : 'Jake', d.Business, action, due, 'deals', d['Deal ID'], d.Priority);
  });

  db.leads.forEach(function (l) {
    if (LEAD_CLOSED.indexOf(l['Lead Status']) >= 0 || openDeal[l['Customer ID']] || blocked[l['Customer ID']]) return;
    var fresh = l['Lead Status'] === 'New Lead' || l['Lead Status'] === 'Questionnaire Completed';
    if (fresh || l['Next Follow-Up']) add(l['Assigned To'], l['Business Name'], l['Next Action'] || (fresh ? 'Make first contact' : 'Follow up'), l['Next Follow-Up'] || l['Date Added'], 'leads', l['Lead ID']);
  });

  db.outreach.forEach(function (o) {
    if (OUTREACH_CLOSED.indexOf(o.Status) >= 0 || blocked[o['Customer ID']]) return;
    if (o.Status === 'To Contact') add('Joe', o['Business Name'], 'Make first contact', o['Next Follow-Up'], 'outreach', o['Outreach ID']);
    else if (dayOf(o['Next Follow-Up']) && dayGap(today, o['Next Follow-Up']) <= 7) add('Joe', o['Business Name'], 'Follow up on outreach', o['Next Follow-Up'], 'outreach', o['Outreach ID']);
  });

  db.services.forEach(function (s) {
    var status = PROJECT_STATUS.filter(function (p) { return p[0] === s['Project Status']; })[0];
    if (status && PROJECT_DONE.indexOf(status[0]) < 0 && !(status[0] === 'Ongoing Support' && isSuggested(s['Next Action']) && !s['Delivery Deadline'])) {
      add(s['Assigned To'] || 'Jake', s.Business, s['Next Action'] || status[2], status[0] === 'Delivered' ? '' : s['Delivery Deadline'], 'services', s['Service ID']);
    }
    [['Renewal Date', 'Talk about renewing'], ['Billing Ends', 'Monthly agreement is ending: ask about renewing']].forEach(function (r) {
      var date = dayOf(s[r[0]]), gap = date ? dayGap(today, date) : -1;
      if (gap >= 0 && gap <= 30) add('Joe', s.Business, r[1], date, 'services', s['Service ID']);
    });
    if (Number(s['Monthly Price']) > 0 && !s['Monthly Start']) add('Joe', s.Business, 'Add the date monthly payments start', '', 'services', s['Service ID']);
  });

  db.invoices.forEach(function (i) {
    var amount = Number(i['Remaining Balance']);
    if (Number(i['To Send']) === 1 && amount > 0) add('Joe', i.Business, 'Send invoice ' + i['Invoice Number'] + ' for ' + money(amount), i['Due Date'], 'invoices', i['Invoice Number']);
    if (i['Payment Problem'] === 'Disputed') { add('Joe', i.Business, 'Answer the dispute on ' + i['Invoice Number'] + ' in Stripe', today, 'invoices', i['Invoice Number'], 'High'); return; }
    if (i['Payment Problem'] === 'Payment Failed' && amount > 0) { add('Joe', i.Business, 'Payment failed for ' + i['Invoice Number'] + ', ' + money(amount), today, 'invoices', i['Invoice Number'], 'High'); return; }
    if (i['Payment Problem'] === 'Processing' || i['Invoice Status'] === 'Auto-Charged') return;   // Stripe is collecting it.
    if (OWED_STATUS.indexOf(i['Invoice Status']) >= 0 && Number(i['To Send']) !== 1 && amount > 0) {
      var gap = dayOf(i['Due Date']) ? dayGap(today, i['Due Date']) : null;
      if (gap === null || gap <= 7) add('Joe', i.Business, 'Collect ' + money(amount) + ' for ' + i['Invoice Number'], i['Due Date'], 'invoices', i['Invoice Number']);
    }
  });

  return tasks.sort(function (a, b) {
    return a.rank - b.rank || (a.due || 0) - (b.due || 0) || (b.priority === 'High') - (a.priority === 'High') || (a.business < b.business ? -1 : 1);
  });
}

// Everything about money that a person should look at, most urgent first.
function moneyAttention(db, reviews, today) {
  var items = [];
  function add(rank, what, i, due) {
    due = dayOf(due === undefined ? i['Due Date'] : due);
    items.push({ rank: rank, what: what, business: i.Business || '', number: i['Invoice Number'] || '', amount: i.amount === undefined ? Number(i['Remaining Balance']) || Number(i['Invoice Amount']) || 0 : i.amount,
      due: due, late: due && dayGap(due, today) > 0 ? dayGap(due, today) : '', tab: i.tab || 'invoices', id: i.id || i['Invoice Number'], stripe: i['Stripe Invoice ID'] || '' });
  }
  db.invoices.forEach(function (i) {
    var owed = Number(i['Owed Now']) || 0, gap = dayOf(i['Due Date']) ? dayGap(today, i['Due Date']) : null;
    if (i['Payment Problem'] === 'Disputed') return add(0, 'Payment disputed', i);
    if (i['Payment Problem'] === 'Payment Failed' && owed > 0) return add(1, 'Payment failed', i);
    if (Number(i['To Send']) === 1) return add(5, 'Invoice to send', i);
    if (!(owed > 0) || i['Payment Problem'] === 'Processing' || gap === null) return;
    if (gap < 0) add(2, 'Overdue', i);
    else if (i['Invoice Status'] !== 'Auto-Charged' && gap <= 3) add(gap ? 4 : 3, gap ? 'Due within 3 days' : 'Due today', i);
  });
  reviews.forEach(function (r) {
    if (r.Done !== true && /^stripe/.test(r['Review ID'])) add(3, 'Needs your answer: ' + r['What to Check'], { tab: 'review', id: r['Review ID'], amount: 0 }, null);
  });
  db.services.forEach(function (s) {
    var next = dayOf(s['Next Stripe Charge']);
    if (next && dayGap(today, next) >= 0 && dayGap(today, next) <= 7) add(6, 'Renews in Stripe', { Business: s.Business, tab: 'services', id: s['Service ID'], amount: cents(Number(s['Monthly Price']) * (s.Billing === 'Yearly' ? 12 : 1)) }, next);
  });
  return items.sort(function (a, b) { return a.rank - b.rank || (a.due || 0) - (b.due || 0); });
}
