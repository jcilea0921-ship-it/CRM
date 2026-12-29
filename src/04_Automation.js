// What happens on its own: new questionnaires, edits, stages, invoices and payments.

// ---------- Website questionnaires ----------

// The backend stores times in UTC, as text. A few early rows were converted to dates by Sheets.
function rawStamp(value) {
  if (value instanceof Date) return Utilities.formatDate(value, book().getSpreadsheetTimeZone(), 'yyyy-MM-dd HH:mm:ss');
  return String(value).trim().replace(/ (\d):/, ' 0$1:');
}
function stampToDate(stamp) {
  var d = new Date(stamp.replace(' ', 'T') + 'Z');
  return isNaN(d) ? new Date() : d;
}

function readSubmissions() {
  var sheet = book().getSheetByName(RAW_TAB);
  if (!sheet) throw new Error('The "' + RAW_TAB + '" tab is missing. The website needs it.');
  if (sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).getValues().filter(function (r) { return r[1] !== '' || r[2] !== ''; }).map(function (r) {
    var stamp = rawStamp(r[0]);
    return { key: stamp + '|' + lower(r[2]), received: stampToDate(stamp), business: String(r[1]), email: String(r[2]), name: String(r[3]), phone: String(r[4]), answers: parseAnswers(r[5], r[7]) };
  });
}

function syncLeads() {
  var done = {}, added = 0;
  rows('submissions').forEach(function (s) { done[s['Submission Key']] = true; });
  readSubmissions().forEach(function (s) {
    if (done[s.key]) return;                               // Already in the CRM, so a retry changes nothing.
    addSubmission(s);
    done[s.key] = true;
    added++;
  });
  props().setProperty('leadsSynced', new Date().toISOString());
  return added;
}

function addSubmission(s) {
  var a = s.answers, stampId = s.key, full = describeAnswers(a);
  var customers = rows('customers'), match = matchCustomer(customers, s.business, s.email), customer = match.customer;
  if (!customer) customer = append('customers', { Business: s.business, 'Main Contact': s.name, Emails: s.email, Phone: s.phone, 'Do Not Contact': false, Added: dayOf(s.received) });
  else if (emailList(customer.Emails).indexOf(lower(s.email)) < 0) update('customers', customer['Customer ID'], { Emails: customer.Emails + ', ' + s.email });
  var cid = customer['Customer ID'];
  if (match.flag) flag('same-name|' + cid, '"' + s.business + '" was submitted with a new email (' + s.email + '). There is already a customer with that name. If they are the same business, let the other founder know and use one record.');

  var lead = rows('leads').filter(function (l) { return l['Customer ID'] === cid; })[0];
  if (lead) {
    var past = Utilities.formatDate(s.received, book().getSpreadsheetTimeZone(), 'MMM d, yyyy') + ' (' + s.email + ')\n' + full;
    update('leads', lead['Lead ID'], { 'Past Submissions': (lead['Past Submissions'] ? lead['Past Submissions'] + '\n\n———\n\n' : '') + past });
    if (LEAD_CLOSED.indexOf(lead['Lead Status']) > 0 || lead['Lead Status'] === 'New Lead') update('leads', lead['Lead ID'], { 'Lead Status': 'Questionnaire Completed', 'Next Action': 'Read their new questionnaire' });
  } else {
    lead = append('leads', {
      'Date Added': dayOf(s.received), 'Business Name': s.business, 'Contact Name': s.name, Source: 'Website', 'Lead Status': 'Questionnaire Completed',
      'Assigned To': 'Joe', 'Next Action': STAGES[0][1], Email: s.email, Phone: s.phone, Website: a.website || '', Industry: a.industry || '',
      Employees: a.size || '', Location: a['business-location'] || '', 'Current Software': [a.software, a['software-other']].filter(String).filter(Boolean).join(', '),
      Challenges: a.tasks || '', 'Wants to Improve': a.improvements || '', 'AI Experience': a.experience || '', 'Full Answers': full, 'View Details': 'Read answers', Notes: '', 'Customer ID': cid });
  }
  showAnswers(lead['Lead ID']);

  var deal = rows('deals').filter(function (d) { return d['Customer ID'] === cid && Number(d.Open) !== 0; })[0];
  if (!deal) deal = addDeal({ Business: s.business, Contact: s.name, 'Customer ID': cid, Source: 'Website', 'Current Stage': STAGE_NAMES[0] }, s.received);

  rows('outreach').forEach(function (o) {
    if (o['Customer ID'] !== cid && lower(o.Email) !== lower(s.email)) return;
    var patch = { 'Customer ID': cid };
    if (['Meeting Booked', 'Do Not Contact'].indexOf(o.Status) < 0) patch.Status = 'Questionnaire Completed';
    update('outreach', o['Outreach ID'], patch);
  });
  append('submissions', { 'Submission Key': stampId, Received: s.received, Business: s.business, 'Customer ID': cid, 'Lead ID': lead['Lead ID'], 'Deal ID': deal['Deal ID'] });
}

// Puts the full answers in a note on the View Details cell. Notes open on phones too.
function showAnswers(leadId) {
  var lead = find('leads', leadId);
  if (!lead) return;
  var text = String(lead['Full Answers']) + (lead['Past Submissions'] ? '\n\nSUBMITTED AGAIN\n' + lead['Past Submissions'] : '');
  sheetFor('leads').getRange(lead._row, colIndex('leads', 'View Details')).setValue('Read answers').setNote(text.slice(0, 49000));
}

// ---------- Deals ----------

function historyLine(stage, when) { return Utilities.formatDate(when || new Date(), book().getSpreadsheetTimeZone(), 'MMM d, yyyy') + ': ' + stage; }

function addDeal(record, when) {
  var stage = record['Current Stage'] || STAGE_NAMES[0], info = stageInfo(stage);
  record['Current Stage'] = stage;
  record['Next Action'] = record['Next Action'] || info.action;
  record['Assigned To'] = record['Assigned To'] || info.owner;
  record['Due Date'] = record['Due Date'] || (stage === STAGE_NAMES[0] ? dayOf(when || new Date()) : '');
  record.Priority = record.Priority || 'Normal';
  record['Furthest Step'] = info.step;
  record['Stage History'] = historyLine(stage, when);
  record = append('deals', record);
  logChange(record.Business, record['Deal ID'], 'Stage', '', stage);
  return record;
}

function setStage(dealId, stage, from) {
  var deal = find('deals', dealId), info = stageInfo(stage);
  if (!deal || !info) return;
  from = from === undefined ? deal['Current Stage'] : from;
  var patch = { 'Current Stage': stage, 'Furthest Step': Math.max(Number(deal['Furthest Step']) || 0, info.step),
    'Stage History': historyLine(stage) + (deal['Stage History'] ? '\n' + deal['Stage History'] : ''), 'Last Interaction': today() };
  if (isSuggested(deal['Next Action'])) patch['Next Action'] = info.action;
  var oldInfo = stageInfo(from);
  if (!deal['Assigned To'] || (oldInfo && deal['Assigned To'] === oldInfo.owner)) patch['Assigned To'] = info.owner;
  if (from !== stage) patch['Due Date'] = '';              // The old due date belonged to the old step.
  update('deals', dealId, patch);
  if (from !== stage) logChange(deal.Business, dealId, 'Stage', from, stage);

  if (info.step >= STAGE.WON) {
    var project = ensureProject(find('deals', dealId));
    if (stage === 'In Development' && project['Project Status'] === 'Not Started') update('services', project['Service ID'], { 'Project Status': 'In Development' });
    if (stage === 'Delivered' && ['Ongoing Support', 'Completed'].indexOf(project['Project Status']) < 0) setProjectStatus(project['Service ID'], 'Delivered');
  }
  if (info.step > 1) rows('leads').forEach(function (l) {
    if (l['Customer ID'] === deal['Customer ID'] && deal['Customer ID'] && LEAD_CLOSED.indexOf(l['Lead Status']) < 0) update('leads', l['Lead ID'], { 'Lead Status': 'Moved to Deal Flow', 'Next Action': '', 'Next Follow-Up': '' });
  });
}

function ensureProject(deal) {
  var project = rows('services').filter(function (s) { return s['Deal ID'] === deal['Deal ID']; })[0];
  if (project) return project;
  // A client who paid through Stripe before the deal was marked won already has a project.
  var paid = rows('services').filter(function (s) { return deal['Customer ID'] && s['Customer ID'] === deal['Customer ID'] && s['Created From'] === 'Stripe' && !s['Deal ID']; });
  if (paid.length === 1) {
    var adopted = paid[0]['Service ID'];
    updateAll('invoices', rows('invoices').filter(function (i) { return i['Service ID'] === adopted && !i['Deal ID']; }).map(function (i) { return [i['Invoice Number'], { 'Deal ID': deal['Deal ID'] }]; }));
    var billed = Number(paid[0]['One-Time Price']) || 0, agreed = Number(deal['One-Time Value']) || 0;
    project = update('services', adopted, { 'Created From': 'Deal and Stripe', 'One-Time Price': Math.max(billed, agreed) || '', 'Monthly Price': paid[0]['Monthly Price'] || deal['Monthly Value'] || '',
      'Deal ID': deal['Deal ID'], 'Scope of Work': paid[0]['Scope of Work'] || deal['Proposed Solution'] || '', 'Contract Link': paid[0]['Contract Link'] || deal['Contract Link'] || '' });
    // What Stripe already billed counts toward the agreed price. Only the rest is still to invoice.
    if (billed) {
      var rest = Math.max(0, cents(agreed - billed));
      addInvoice({ Business: deal.Business, Description: (project['Service Purchased'] || 'Project') + ', balance', 'Invoice Amount': rest, 'Invoice Status': rest ? 'Needs Invoice' : 'Canceled', 'Billing Period': 'Balance',
        'Customer ID': deal['Customer ID'], 'Service ID': adopted, 'Deal ID': deal['Deal ID'], 'Schedule Key': adopted + '|once' });
      if (rest) flag('stripe-deposit|' + deal['Deal ID'], deal.Business + ' already paid or was billed ' + money(billed) + ' in Stripe before this deal was won. The CRM counted it toward the agreed ' + money(agreed) + ', leaving ' + money(rest) + ' to invoice. Change the project’s One-Time Price if it was for something else.');
    }
    ensureInvoices(find('services', adopted));
    return find('services', adopted);
  }
  project = append('services', { Business: deal.Business, 'Project Status': 'Not Started', 'Assigned To': 'Jake', 'Start Date': today(),
    'One-Time Price': deal['One-Time Value'] || '', 'Monthly Price': deal['Monthly Value'] || '', Billing: 'Monthly', 'Next Action': PROJECT_STATUS[0][2],
    'Scope of Work': deal['Proposed Solution'] || '', 'Contract Link': deal['Contract Link'] || '', 'Customer ID': deal['Customer ID'], 'Deal ID': deal['Deal ID'] });
  logChange(deal.Business, project['Service ID'], 'Client project', '', 'Created from won deal');
  ensureInvoices(project);
  return project;
}

function setProjectStatus(serviceId, status) {
  var s = find('services', serviceId), info = PROJECT_STATUS.filter(function (p) { return p[0] === status; })[0];
  if (!s || !info) return;
  var patch = { 'Project Status': status };
  if (isSuggested(s['Next Action'])) patch['Next Action'] = info[2];
  update('services', serviceId, patch);
}

// ---------- Invoices and payments ----------

function lastInvoiceNumber() {
  var start = 'INV-' + today().getFullYear() + '-', top = 0;
  rows('invoices').forEach(function (i) { var n = String(i['Invoice Number']); if (n.indexOf(start) === 0) top = Math.max(top, Number(n.slice(start.length)) || 0); });
  return top;
}
function invoiceNumber(n) { return 'INV-' + today().getFullYear() + '-' + ('000' + n).slice(-Math.max(3, String(n).length)); }
function nextInvoiceNumber() { return invoiceNumber(lastInvoiceNumber() + 1); }

function addInvoice(record) { return addInvoices([record])[0]; }
function addInvoices(records) {
  var top = lastInvoiceNumber();
  records.forEach(function (record, i) {
    record['Invoice Number'] = record['Invoice Number'] || invoiceNumber(top + 1 + i);
    record['Invoice Status'] = record['Invoice Status'] || 'Needs Invoice';
    record['Sent?'] = record['Invoice Status'] === 'Sent';
    record.Type = record.Type || 'One-time';
  });
  appendAll('invoices', records);
  appendAll('log', records.map(function (r) { return logEntry(r.Business, r['Invoice Number'], 'Invoice', '', 'Created for ' + money(r['Invoice Amount'])); }));
  return records;
}

function ensureInvoices(service) {
  var have = {};
  rows('invoices').forEach(function (i) { if (i['Schedule Key']) have[i['Schedule Key']] = true; });
  addInvoices(plannedInvoices(service, today()).filter(function (p) { return !have[p.key]; }).map(function (p) {
    return { Business: service.Business, Description: p.description, 'Invoice Amount': p.amount, 'Due Date': p.due || '', Type: p.type, 'Billing Period': p.period,
      'Invoice Status': p.type === 'Recurring' && service['Stripe Subscription ID'] ? 'Scheduled' : 'Needs Invoice',
      'Customer ID': service['Customer ID'], 'Service ID': service['Service ID'], 'Deal ID': service['Deal ID'], 'Schedule Key': p.key };
  }));
}

// When an agreed price or schedule changes, invoices that were not sent or paid follow it.
function refreshUnsent(service) {
  var plan = {}, changes = [];
  plannedInvoices(service, today()).forEach(function (p) { plan[p.key] = p; });
  rows('invoices').forEach(function (i) {
    if (i['Service ID'] !== service['Service ID'] || !i['Schedule Key'] || ['Needs Invoice', 'Scheduled'].indexOf(i['Invoice Status']) < 0 || i['Stripe Invoice ID'] || Number(i['Amount Received']) > 0) return;
    var p = plan[i['Schedule Key']];
    if (p && i['Billing Period'] === 'Balance') {
      var already = rows('invoices').reduce(function (n, x) { return n + (x['Service ID'] === i['Service ID'] && x['Stripe Invoice ID'] && x.Type !== 'Recurring' && ['Canceled', 'Void'].indexOf(x['Invoice Status']) < 0 ? Number(x['Invoice Amount']) : 0); }, 0);
      changes.push([i['Invoice Number'], { 'Invoice Amount': Math.max(0, cents(p.amount - already)) }]);
    } else if (p) {
      var patch = { Description: p.description, 'Invoice Amount': p.amount, 'Billing Period': p.period };
      if (p.due) patch['Due Date'] = p.due;
      if (p.type === 'Recurring' && service['Stripe Subscription ID']) patch['Invoice Status'] = 'Scheduled';
      changes.push([i['Invoice Number'], patch]);
    } else if (i.Type === 'Recurring') changes.push([i['Invoice Number'], { 'Invoice Status': 'Canceled' }]);
  });
  updateAll('invoices', changes);
  ensureInvoices(service);
}

function markSent(number, sent) {
  var i = find('invoices', number);
  if (!i) return;
  if (sent) update('invoices', number, { 'Sent?': true, 'Date Sent': i['Date Sent'] || today(), 'Invoice Status': 'Sent' });
  else update('invoices', number, { 'Sent?': false, 'Date Sent': '', 'Invoice Status': 'Needs Invoice' });
  logChange(i.Business, number, 'Invoice', i['Invoice Status'], sent ? 'Sent' : 'Needs Invoice');
}

// The one place money received is recorded. Typed payments and Stripe both come through here.
// externalId makes it safe to deliver the same payment twice: the second one is ignored.
function recordPayment(p) {
  SpreadsheetApp.flush();
  var history = rows('payments');
  if (p.externalId && history.some(function (h) { return h['External ID'] === p.externalId; })) return { ok: true, repeat: true };
  var invoice = find('invoices', p.invoice);
  if (!invoice) return { ok: false, message: 'Choose an invoice first.' };
  p.type = p.type || 'Payment';
  var problem = p.trusted ? '' : checkPayment(invoice, p);      // Stripe's own records of money moved are facts.
  if (problem) return { ok: false, message: problem };
  var service = invoice['Service ID'] ? find('services', invoice['Service ID']) : null, amount = cents(p.amount);
  append('payments', { 'Invoice Number': p.invoice, Business: invoice.Business, Date: dayOf(p.date), Type: p.type, Amount: amount, 'Net Amount': p.net !== undefined ? cents(p.net) : p.type === 'Refund' ? -amount : amount,
    Method: p.method || 'Other', Notes: p.notes || '', Service: (service && service['Service Purchased']) || invoice.Description || 'Other', 'Customer ID': invoice['Customer ID'],
    'Service ID': invoice['Service ID'], 'Deal ID': invoice['Deal ID'], 'External ID': p.externalId || '', 'Processing Fee': p.fee || '', Recorded: new Date(), 'Recorded By': p.by || who(),
    'Fee Status': p.feeStatus || '', 'Available On': p.available || '', 'Paid At': p.at || '', 'Stripe Reference': p.reference || '' });
  logChange(invoice.Business, p.invoice, p.type, '', money(amount));
  SpreadsheetApp.flush();
  var after = find('invoices', p.invoice);
  return { ok: true, message: p.type + ' of ' + money(amount) + ' saved. ' + (after['Remaining Balance'] > 0 ? money(after['Remaining Balance']) + ' still owed.' : 'Nothing left to pay.') };
}

// Repeating bills: once one is paid, the next one is added.
function repeatExpenses() {
  var all = rows('expenses'), have = {};
  all.forEach(function (e) { if (e['Repeat Key']) have[e['Repeat Key']] = true; });
  all.forEach(function (e) {
    var due = dayOf(e['Due Date']);
    if (!due || (e.Repeats !== 'Monthly' && e.Repeats !== 'Yearly') || !(Number(e['Amount Paid']) >= Number(e['Amount Owed']))) return;
    var next = addMonths(due, e.Repeats === 'Monthly' ? 1 : 12), root = String(e['Repeat Key'] || e['Expense ID'] + '|').split('|')[0];
    var key = root + '|' + next.getFullYear() + '-' + (next.getMonth() + 1);
    if (have[key] || next > addDays(today(), 45)) return;
    append('expenses', { Vendor: e.Vendor, Description: e.Description, Category: e.Category, 'Amount Owed': e['Amount Owed'], 'Due Date': next, Repeats: e.Repeats, 'Repeat Key': key });
    have[key] = true;
  });
}

// ---------- Edits made by hand ----------

function keyForTab(name) { return Object.keys(SCHEMA).filter(function (k) { return SCHEMA[k].tab === name; })[0]; }

// Runs on every edit, including on a phone. It needs no permissions.
function onEdit(e) {
  if (!e || !e.range) return;
  var key = keyForTab(e.range.getSheet().getName());
  if (['leads', 'deals', 'services', 'invoices', 'outreach', 'expenses', 'customers'].indexOf(key) < 0) return;
  if (!isUpgraded()) { book().toast('The CRM is being updated. Please make this change again in a few minutes.', 'Metivus CRM', 8); return; }
  try {
    withLock(function () { handleEdit(key, e); });
    refreshDashboard();
  } catch (err) { book().toast(String(err.message || err), 'Metivus CRM', 8); }
}

function handleEdit(key, e) {
  var first = Math.max(2, e.range.getRow()), last = Math.min(e.range.getLastRow(), first + 99);
  var from = e.range.getColumn(), to = e.range.getLastColumn(), single = first === last && from === to;
  for (var row = first; row <= last; row++) {
    var record = claimRow(key, row);
    if (!record) continue;
    for (var c = from; c <= Math.min(to, SCHEMA[key].cols.length); c++) {
      var header = SCHEMA[key].cols[c - 1].h;
      if (SCHEMA[key].cols[c - 1].f) { fillFormulas(key, row); continue; }  // Put back a formula typed over by mistake.
      fieldEdited(key, record[SCHEMA[key].id], header, single ? e.oldValue : undefined);
    }
  }
}

// Gives a hand-typed row its ID, formulas and sensible defaults. A copied row gets its own ID.
function claimRow(key, row) {
  var schema = SCHEMA[key], sheet = sheetFor(key), all = rows(key);
  var record = all.filter(function (r) { return r._row === row; })[0];
  if (!record || record[schema.need] === '') return null;
  var id = record[schema.id], copies = id ? all.filter(function (r) { return r[schema.id] === id; }).length : 0;
  if (copies === 1) return record;

  id = key === 'invoices' ? nextInvoiceNumber() : newId(schema.prefix);
  var set = {}; set[schema.id] = id;
  var business = record.Business || record['Business Name'], email = record.Email || '';
  if (schema.cols.some(function (c) { return c.h === 'Customer ID'; }) && key !== 'customers' && (copies > 1 || !record['Customer ID'])) {
    var c = findCustomerFor(business, email);
    if (!c && key !== 'outreach') c = append('customers', { Business: business, 'Main Contact': record['Contact Name'] || record.Contact || '', Emails: email, Phone: record.Phone || '', 'Do Not Contact': false, Added: today() });
    if (c) set['Customer ID'] = c['Customer ID'];
  }
  function fallback(h, v) { if (record[h] === '' || record[h] === undefined) set[h] = v; }
  if (key === 'leads') { fallback('Date Added', today()); fallback('Lead Status', 'New Lead'); fallback('Source', 'Manual Entry'); fallback('Assigned To', 'Joe'); fallback('Next Action', 'Make first contact'); }
  if (key === 'deals') { fallback('Current Stage', STAGE_NAMES[0]); fallback('Priority', 'Normal'); }
  if (key === 'services') { fallback('Project Status', 'Not Started'); fallback('Assigned To', 'Jake'); fallback('Billing', 'Monthly'); }
  if (key === 'invoices') { fallback('Invoice Status', 'Needs Invoice'); fallback('Type', 'One-time'); if (copies > 1) { set['Schedule Key'] = ''; set['Invoice Status'] = 'Needs Invoice'; set['Sent?'] = false; set['Date Sent'] = ''; ['Stripe Invoice ID', 'Stripe Subscription ID', 'Payment Problem', 'Invoice Link'].forEach(function (h) { set[h] = ''; }); } }
  if (key === 'outreach') fallback('Status', 'To Contact');
  Object.keys(set).forEach(function (h) { sheet.getRange(row, colIndex(key, h)).setValue(safe(set[h])); record[h] = set[h]; });
  changed(key);
  fillFormulas(key, row);
  if (key === 'deals') setStage(id, record['Current Stage'], '');
  if (key === 'services') { linkDeal(record); ensureInvoices(find('services', id)); }
  if (key === 'invoices') linkService(record);
  SpreadsheetApp.flush();
  return find(key, id);
}

// By name only when exactly one customer has that name, because the person typing chose it.
function findCustomerFor(business, email) {
  var all = rows('customers'), hit = findByEmail(all, email);
  if (hit || email) return hit;
  var same = all.filter(function (c) { return lower(c.Business) === lower(business); });
  return same.length === 1 ? same[0] : null;
}
function linkDeal(service) {
  if (service['Deal ID']) return;
  var won = rows('deals').filter(function (d) { return d['Customer ID'] === service['Customer ID'] && Number(d['Furthest Step']) >= STAGE.WON && d['Current Stage'] !== 'Lost'; });
  if (won.length === 1) update('services', service['Service ID'], { 'Deal ID': won[0]['Deal ID'] });
}
function linkService(invoice) {
  if (invoice['Service ID']) return;
  var mine = rows('services').filter(function (s) { return s['Customer ID'] === invoice['Customer ID']; });
  if (mine.length === 1) update('invoices', invoice['Invoice Number'], { 'Service ID': mine[0]['Service ID'], 'Deal ID': mine[0]['Deal ID'] });
}

function fieldEdited(key, id, field, old) {
  var r = find(key, id);
  if (!r) return;
  var value = r[field];
  if (key === 'deals') {
    if (field === 'Current Stage') { if (stageInfo(value) && String(old || '') !== value && String(r['Stage History']).split('\n')[0] !== historyLine(value)) setStage(id, value, old === undefined ? '' : old); }
    if (field === 'One-Time Value' || field === 'Monthly Value') logChange(r.Business, id, field, old, value);
  }
  if (key === 'leads') {
    if (field === 'Lead Status') {
      logChange(r['Business Name'], id, field, old, value);
      if (value === 'Reached Out' || value === 'Responded') update('leads', id, { 'Last Contact': today(), 'Next Action': 'Follow up' });
      if (value === 'Moved to Deal Flow') {
        var open = rows('deals').some(function (d) { return d['Customer ID'] === r['Customer ID'] && Number(d.Open) !== 0; });
        if (!open) addDeal({ Business: r['Business Name'], Contact: r['Contact Name'], 'Customer ID': r['Customer ID'], Source: r.Source, 'Current Stage': 'Reached Out' });
        update('leads', id, { 'Next Action': '', 'Next Follow-Up': '' });
      }
    }
    if (field === 'Email' && value && r['Customer ID']) {
      var c = find('customers', r['Customer ID']);
      if (c && emailList(c.Emails).indexOf(lower(value)) < 0) update('customers', c['Customer ID'], { Emails: (c.Emails ? c.Emails + ', ' : '') + value });
    }
  }
  if (key === 'services') {
    if (field === 'Service Purchased' && value) {
      var price = rows('prices').filter(function (p) { return p.Service === value; })[0];
      if (price && r['One-Time Price'] === '' && r['Monthly Price'] === '') {
        update('services', id, price.Billing === 'One-time' ? { 'One-Time Price': price['Standard Price'] }
          : { 'Monthly Price': price.Billing === 'Yearly' ? cents(price['Standard Price'] / 12) : price['Standard Price'], Billing: price.Billing });
      }
      refreshUnsent(find('services', id));
    }
    if (['One-Time Price', 'Monthly Price', 'Months', 'Monthly Start', 'Billing', 'Service End Date'].indexOf(field) >= 0) { logChange(r.Business, id, field, old, value); refreshUnsent(r); }
    if (field === 'Project Status') {
      setProjectStatus(id, value);
      logChange(r.Business, id, field, old, value);
      var deal = r['Deal ID'] ? find('deals', r['Deal ID']) : null, next = value === 'In Development' ? 'In Development' : value === 'Delivered' || value === 'Completed' ? 'Delivered' : '';
      var siblings = rows('services').filter(function (s) { return s['Deal ID'] && s['Deal ID'] === r['Deal ID'] && ['Delivered', 'Completed', 'Ongoing Support'].indexOf(s['Project Status']) < 0; });
      if (deal && next && !(next === 'Delivered' && siblings.length) && stageInfo(next).step > stageInfo(deal['Current Stage']).step && deal['Current Stage'] !== 'Lost' && deal['Current Stage'] !== 'On Hold') setStage(deal['Deal ID'], next);
    }
  }
  if (key === 'invoices' && r['Stripe Invoice ID'] && (STRIPE_OWNS.indexOf(field) >= 0 || (field === 'Sent?' && value !== true))) {
    if (reapplyStripe(r['Stripe Invoice ID'])) book().toast('Stripe fills in this part, so it was put back. Change the invoice in Stripe and it will update here.', 'Metivus CRM', 8);
    return;
  }
  if (key === 'invoices') {
    if (field === 'Sent?') markSent(id, value === true);
    if (field === 'Invoice Status' && value) {
      if (value === 'Sent') markSent(id, true);
      else { if (r['Sent?'] === true && value !== 'Canceled' && value !== 'Void') update('invoices', id, { 'Sent?': false, 'Date Sent': '' }); logChange(r.Business, id, field, old, value); }
    }
    if (field === 'Invoice Amount' || field === 'Credits' || field === 'Due Date') logChange(r.Business, id, field, old, value instanceof Date ? value.toDateString() : value);
    if ((field === 'Add Payment' || field === 'Paid By') && r['Add Payment'] !== '' && r['Paid By']) {
      var result = recordPayment({ invoice: id, amount: r['Add Payment'], date: today(), method: r['Paid By'] });
      if (result.ok) update('invoices', id, { 'Add Payment': '', 'Paid By': '' });
      book().toast(result.message, result.ok ? 'Payment saved' : 'Payment not saved', 8);
    }
  }
  if (key === 'outreach') {
    if (field === 'Date Reached Out' && value) {
      var patch = { 'Last Contact': r['Last Contact'] || value };
      if (!r['Next Follow-Up']) patch['Next Follow-Up'] = addMonths(value, 3);   // Same three-month rule as before.
      if (r.Status === 'To Contact') patch.Status = 'Reached Out';
      update('outreach', id, patch);
    }
    if (field === 'Status') {
      logChange(r['Business Name'], id, field, old, value);
      if (['Reached Out', 'Follow-Up 1', 'Follow-Up 2', 'Responded', 'Questionnaire Sent'].indexOf(value) >= 0) {
        update('outreach', id, { 'Date Reached Out': r['Date Reached Out'] || today(), 'Last Contact': today(), 'Next Follow-Up': dayOf(r['Next Follow-Up']) && r['Next Follow-Up'] > today() ? r['Next Follow-Up'] : addMonths(today(), 3) });
      }
      if (value === 'Do Not Contact') {
        var person = findCustomerFor(r['Business Name'], r.Email);
        if (person) { update('customers', person['Customer ID'], { 'Do Not Contact': true }); update('outreach', id, { 'Customer ID': person['Customer ID'] }); }
      }
    }
  }
}
