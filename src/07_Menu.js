// The Metivus menu and its forms.

var QUESTIONNAIRE_URL = 'https://metivus.com/book/questionnaire';

function onOpen() {
  var ui = SpreadsheetApp.getUi(), menu = ui.createMenu('Metivus');
  if (!book().getSheetByName(SCHEMA.leads.tab)) {
    menu.addItem('Set up the new CRM', 'setupCrm').addToUi();
    return;
  }
  [['Add Lead', 'formLead'], ['Schedule Meeting', 'formMeeting'], ['Add Deal', 'formDeal'], ['Add Client', 'formClient'], ['Add Service', 'formService'], null,
    ['Create Invoice Record', 'formInvoice'], ['Record Payment', 'formPayment'], ['Record Expense', 'formExpense'], ['Add Follow-Up', 'formFollowUp'], null,
    ['View Questionnaire', 'viewQuestionnaire'], ['Copy Questionnaire Link', 'copyLink'], ['Refresh CRM', 'refreshCrm'], ['Check Connections', 'checkConnections']]
    .forEach(function (m) { if (m) menu.addItem(m[0], m[1]); else menu.addSeparator(); });
  menu.addSubMenu(ui.createMenu('Show Leads').addItem('All Leads', 'showAll').addItem('Website Leads', 'showWebsite').addItem('Manual Leads', 'showManual').addItem('New Leads', 'showNew')
    .addItem('Waiting for Response', 'showWaiting').addItem('Follow-Ups Due', 'showDue').addItem('Meetings Scheduled', 'showMeetings').addItem('Inactive Leads', 'showInactive'));
  menu.addSubMenu(ui.createMenu('Stripe').addItem('Sync Stripe Now', 'stripeSyncNow').addItem('Review Unmatched Invoices', 'stripeReview').addItem('View Stripe Invoice', 'viewStripeInvoice').addItem('Open Stripe Dashboard', 'openStripeDashboard').addSeparator()
    .addItem('Connect Stripe', 'connectStripe').addItem('Check Stripe Connection', 'checkStripe').addItem('Reconcile Payments', 'stripeReconcile').addItem('Run Financial Audit', 'stripeAudit').addItem('Import Stripe History', 'importStripeHistory'));
  menu.addSubMenu(ui.createMenu('More').addItem('Money We Owe', 'openExpenses').addItem('Payment History', 'openPayments').addItem('Service Prices', 'openPrices').addItem('Meeting History', 'openMeetings').addItem('Needs Review', 'openReview')
    .addItem('Original Questionnaires', 'openRaw').addItem('Migration Report', 'openReport').addSeparator().addItem('Connect calendar and start automation', 'startAutomation'));
  menu.addToUi();
}

function openTab(name) { var s = book().getSheetByName(name); s.showSheet(); book().setActiveSheet(s); }
function openExpenses() { openTab(SCHEMA.expenses.tab); }
function openPayments() { openTab(SCHEMA.payments.tab); }
function openPrices() { openTab(SCHEMA.prices.tab); }
function openMeetings() { openTab(SCHEMA.meetings.tab); }
function openReview() { openTab(SCHEMA.review.tab); }
function openRaw() { openTab(RAW_TAB); }
function openReport() { openTab(REPORT_TAB); }

// ---------- Lead filters ----------

function filterLeads(rules) {
  var sheet = sheetFor('leads'), old = sheet.getFilter();
  if (old) old.remove();
  var filter = sheet.getRange(1, 1, sheet.getMaxRows(), SCHEMA.leads.cols.length).createFilter();
  Object.keys(rules).forEach(function (h) { filter.setColumnFilterCriteria(colIndex('leads', h), rules[h]); });
  book().setActiveSheet(sheet);
}
function only(header, keep) {
  var hide = {};
  rows('leads').forEach(function (l) { if (keep.indexOf(l[header]) < 0) hide[l[header]] = true; });
  var rule = {};
  rule[header] = SpreadsheetApp.newFilterCriteria().setHiddenValues(Object.keys(hide)).build();
  return rule;
}
function showAll() { filterLeads({}); }
function showWebsite() { filterLeads(only('Source', ['Website'])); }
function showManual() { filterLeads(only('Source', SOURCES.filter(function (s) { return s !== 'Website'; }))); }
function showNew() { filterLeads(only('Lead Status', ['New Lead', 'Questionnaire Completed'])); }
function showWaiting() { filterLeads(only('Lead Status', ['Reached Out'])); }
function showDue() { filterLeads({ 'Next Follow-Up': SpreadsheetApp.newFilterCriteria().whenDateBefore(addDays(today(), 1)).build() }); }
function showMeetings() { filterLeads(only('Lead Status', ['Meeting Scheduled'])); }
function showInactive() { filterLeads(only('Lead Status', ['Inactive', 'Not Interested'])); }

// ---------- Forms ----------

function customerOptions() {
  return rows('customers').map(function (c) { return [c['Customer ID'], c.Business + (c['Main Contact'] ? ' (' + c['Main Contact'] + ')' : '')]; }).sort(function (a, b) { return a[1] < b[1] ? -1 : 1; });
}
function invoiceOptions() {
  return rows('invoices').filter(function (i) { return Number(i['Remaining Balance']) > 0 || Number(i['Amount Received']) > 0; })
    .map(function (i) { return [i['Invoice Number'], i['Invoice Number'] + ', ' + i.Business + ', ' + money(i['Remaining Balance']) + ' owed']; });
}
function plain(list) { return list.map(function (x) { return [x, x]; }); }
function iso(date) { return Utilities.formatDate(date, book().getSpreadsheetTimeZone(), 'yyyy-MM-dd'); }
function fromIso(text) { return text ? new Date(text + 'T00:00:00') : ''; }

// field: [name, label, type, options or starting value, required]
function openForm(title, action, button, fields, note) {
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(formHtml({ action: action, button: button, fields: fields, note: note || '', nonce: Utilities.getUuid() })).setWidth(440).setHeight(Math.min(620, 150 + fields.length * 68)), title);
}
function formLead() {
  openForm('Add Lead', 'lead', 'Add Lead', [['business', 'Business name', 'text', '', true], ['contact', 'Contact name', 'text'], ['email', 'Email', 'email'], ['phone', 'Phone', 'tel'],
    ['source', 'Where did they come from?', 'select', plain(SOURCES.filter(function (s) { return s !== 'Website'; })), true], ['owner', 'Who will handle it?', 'select', plain(FOUNDERS), true], ['due', 'Follow up on', 'date'], ['notes', 'Notes', 'area']]);
}
function formDeal() {
  openForm('Add Deal', 'deal', 'Add Deal', [['customer', 'Business', 'select', customerOptions(), true], ['stage', 'Where are we?', 'select', plain(STAGE_NAMES), true], ['once', 'One-time value', 'money'], ['monthly', 'Monthly value', 'money'], ['due', 'Next step due', 'date']],
    'New business? Use Add Lead or Add Client first.');
}
function formClient() {
  openForm('Add Client', 'client', 'Add Client', [['business', 'Business name', 'text', '', true], ['contact', 'Contact name', 'text'], ['email', 'Email', 'email'], ['phone', 'Phone', 'tel']].concat(serviceFields()));
}
function serviceFields() {
  return [['service', 'Service', 'select', rows('prices').map(function (p) { return [p.Service, p.Service + ', ' + money(p['Standard Price']) + ' ' + lower(p.Billing)]; }), true],
    ['once', 'One-time price (blank uses the standard price)', 'money'], ['monthly', 'Monthly price', 'money'], ['months', 'How many months? (blank if ongoing)', 'number'], ['monthlyStart', 'First monthly payment', 'date'], ['deadline', 'Delivery deadline', 'date']];
}
function formService() { openForm('Add Service', 'service', 'Add Service', [['customer', 'Business', 'select', customerOptions(), true]].concat(serviceFields())); }
function formInvoice() {
  openForm('Create Invoice Record', 'invoice', 'Create Invoice Record', [['customer', 'Business', 'select', customerOptions(), true], ['description', 'What is it for?', 'text', '', true], ['amount', 'Amount', 'money', '', true], ['due', 'Due date', 'date'], ['type', 'Type', 'select', plain(['One-time', 'Deposit', 'Other']), true]],
    'This keeps track of the invoice. It does not send anything to the client.');
}
function formPayment() {
  openForm('Record Payment', 'payment', 'Save Payment', [['invoice', 'Invoice', 'select', invoiceOptions(), true], ['type', 'Type', 'select', plain(['Payment', 'Deposit', 'Refund']), true], ['amount', 'Amount', 'money', '', true], ['date', 'Date received', 'date', iso(today()), true], ['method', 'How was it paid?', 'select', plain(METHODS), true], ['notes', 'Notes', 'text']]);
}
function formExpense() {
  openForm('Record Expense', 'expense', 'Save Expense', [['vendor', 'Who do we pay?', 'text', '', true], ['description', 'What is it for?', 'text'], ['category', 'Category', 'select', plain(EXPENSE_TYPES), true], ['amount', 'Amount', 'money', '', true], ['due', 'Due date', 'date', iso(today()), true], ['paid', 'Already paid?', 'select', plain(['Yes', 'No']), true], ['repeats', 'Does it repeat?', 'select', plain(['No', 'Monthly', 'Yearly']), true]]);
}
function formFollowUp() {
  openForm('Add Follow-Up', 'followup', 'Save Follow-Up', [['customer', 'Business', 'select', customerOptions(), true], ['action', 'What needs to happen?', 'text', '', true], ['due', 'When?', 'date', iso(addDays(today(), 1)), true], ['owner', 'Who?', 'select', plain(FOUNDERS), true]]);
}
function formMeeting() {
  openForm('Schedule Meeting', 'meeting', 'Preview', [['customer', 'Business', 'select', customerOptions(), true], ['type', 'Meeting type', 'select', plain(MEETING_TYPES), true], ['date', 'Date', 'date', '', true], ['time', 'Time (Eastern)', 'time', '10:00', true], ['minutes', 'Length', 'select', [['30', '30 minutes'], ['45', '45 minutes'], ['60', '1 hour'], ['90', '1 hour 30 minutes']], true],
    ['guests', 'Guest emails (blank uses the client’s email)', 'text'], ['notes', 'Notes', 'area'], ['invite', 'Email an invitation to the guests?', 'select', [['no', 'No, just add it to our calendar'], ['yes', 'Yes, send invitations']], true]], 'You will see a preview before anything is created.');
}

// One entry point for every form. Returns { message } or { preview }.
function submitForm(action, f, nonce, confirmed) {
  if (action === 'meeting') {
    var c = find('customers', f.customer);
    if (!c) throw new Error('Choose a business.');
    f.guests = f.guests || String(c.Emails).split(',')[0]; f.nonce = nonce; f.invite = f.invite === 'yes';
    if (!confirmed) {
      return { preview: f.type + ' with ' + c.Business + '\n' + Utilities.formatDate(new Date(f.date + 'T' + f.time + ':00'), book().getSpreadsheetTimeZone(), "EEEE, MMMM d 'at' h:mm a") + ', ' + f.minutes + ' minutes\nGuests: ' + (f.guests || 'none') +
        '\n\n' + (f.invite ? 'Google will email an invitation to these guests.' : 'No one will be emailed.'), button: f.invite ? 'Create and Send Invitations' : 'Create Meeting' };
    }
  }
  CACHE = {};
  var message = withLock(function () {
    // A double-click, or a retry after a slow connection, is only saved once.
    var seen = CacheService.getDocumentCache(), before = seen.get('form-' + nonce);
    if (before) return before;
    var text = saveForm(action, f, nonce);
    seen.put('form-' + nonce, text, 3600);
    return text;
  });
  refreshDashboard();
  return { message: message };
}

function customerFrom(f) {
  if (f.customer) { var c = find('customers', f.customer); if (!c) throw new Error('Choose a business.'); return c; }
  if (!String(f.business || '').trim()) throw new Error('Enter the business name.');
  var match = matchCustomer(rows('customers'), f.business, f.email);
  if (match.customer) return match.customer;
  var made = append('customers', { Business: f.business.trim(), 'Main Contact': f.contact || '', Emails: f.email || '', Phone: f.phone || '', 'Do Not Contact': false, Added: today() });
  if (match.flag) flag('same-name|' + made['Customer ID'], 'There are two customers called "' + f.business + '". Check whether they are the same business.');
  return made;
}
function amountOf(text) {
  if (text === '' || text === undefined) return '';
  var n = Number(String(text).replace(/[$,\s]/g, ''));
  if (isNaN(n) || n < 0) throw new Error('"' + text + '" is not an amount. Try something like 2500.');
  return cents(n);
}

function saveForm(action, f, nonce) {
  var c = ['payment', 'expense', 'stripeAnswer'].indexOf(action) >= 0 ? null : customerFrom(f);
  if (action === 'lead') {
    if (rows('leads').some(function (l) { return l['Customer ID'] === c['Customer ID']; })) return c.Business + ' is already on the Leads tab, so nothing was added twice.';
    append('leads', { 'Date Added': today(), 'Business Name': c.Business, 'Contact Name': f.contact || '', Source: f.source, 'Lead Status': 'New Lead', 'Assigned To': f.owner, 'Next Action': 'Make first contact', 'Next Follow-Up': fromIso(f.due), Email: f.email || '', Phone: f.phone || '', Notes: f.notes || '', 'Customer ID': c['Customer ID'] });
    return c.Business + ' was added to Leads.';
  }
  if (action === 'deal') {
    var info = stageInfo(f.stage), deal = addDeal({ Business: c.Business, Contact: c['Main Contact'], 'Customer ID': c['Customer ID'], 'Current Stage': f.stage, 'One-Time Value': amountOf(f.once), 'Monthly Value': amountOf(f.monthly), 'Due Date': fromIso(f.due), Source: 'Manual Entry' });
    if (info.step >= STAGE.WON) setStage(deal['Deal ID'], f.stage);
    return 'Deal added for ' + c.Business + '.';
  }
  if (action === 'client' || action === 'service') {
    var price = rows('prices').filter(function (p) { return p.Service === f.service; })[0], once = amountOf(f.once), monthly = amountOf(f.monthly);
    if (once === '' && monthly === '' && price) { if (price.Billing === 'One-time') once = price['Standard Price']; else monthly = price.Billing === 'Yearly' ? cents(price['Standard Price'] / 12) : price['Standard Price']; }
    var s = append('services', { Business: c.Business, 'Service Purchased': f.service, 'Project Status': 'Not Started', 'Assigned To': 'Jake', 'Start Date': today(), 'Delivery Deadline': fromIso(f.deadline), 'One-Time Price': once, 'Monthly Price': monthly,
      Months: f.months ? Math.round(Number(f.months)) : '', 'Monthly Start': fromIso(f.monthlyStart), Billing: price && price.Billing === 'Yearly' ? 'Yearly' : 'Monthly', 'Next Action': PROJECT_STATUS[0][2], 'Customer ID': c['Customer ID'] });
    linkDeal(s);
    ensureInvoices(find('services', s['Service ID']));
    logChange(c.Business, s['Service ID'], 'Service', '', f.service);
    return f.service + ' added for ' + c.Business + '.';
  }
  if (action === 'invoice') {
    var amount = amountOf(f.amount);
    if (!(amount > 0)) throw new Error('Enter an amount above $0.');
    var i = addInvoice({ Business: c.Business, Description: f.description, 'Invoice Amount': amount, 'Due Date': fromIso(f.due), Type: f.type, 'Customer ID': c['Customer ID'] });
    linkService(i);
    return i['Invoice Number'] + ' created. Check Sent? on the Invoices tab once you have sent it.';
  }
  if (action === 'payment') {
    var result = recordPayment({ invoice: f.invoice, amount: amountOf(f.amount), date: fromIso(f.date), method: f.method, type: f.type, notes: f.notes, externalId: 'form-' + nonce });
    if (!result.ok) throw new Error(result.message);
    return result.message || 'That payment was already saved.';
  }
  if (action === 'stripeAnswer') return saveStripeAnswer(f.answer);
  if (action === 'expense') {
    var cost = amountOf(f.amount), paid = f.paid === 'Yes', due = fromIso(f.due);
    append('expenses', { Vendor: f.vendor, Description: f.description || '', Category: f.category, 'Amount Owed': cost, 'Due Date': due, 'Amount Paid': paid ? cost : '', 'Date Paid': paid ? due : '', Repeats: f.repeats });
    return money(cost) + ' for ' + f.vendor + ' saved.';
  }
  if (action === 'followup') {
    var open = rows('deals').filter(function (d) { return d['Customer ID'] === c['Customer ID'] && Number(d.Open) !== 0; })[0], lead = rows('leads').filter(function (l) { return l['Customer ID'] === c['Customer ID']; })[0], svc = rows('services').filter(function (x) { return x['Customer ID'] === c['Customer ID']; })[0];
    if (open) update('deals', open['Deal ID'], { 'Next Action': f.action, 'Due Date': fromIso(f.due), 'Assigned To': f.owner });
    else if (svc) update('services', svc['Service ID'], { 'Next Action': f.action, 'Delivery Deadline': svc['Delivery Deadline'] || fromIso(f.due), 'Assigned To': f.owner });
    else if (lead) update('leads', lead['Lead ID'], { 'Next Action': f.action, 'Next Follow-Up': fromIso(f.due), 'Assigned To': f.owner });
    else throw new Error('Add this business as a lead or deal first.');
    return 'Follow-up saved for ' + c.Business + '.';
  }
  if (action === 'meeting') {
    var ev = createMeeting(f);
    return 'Meeting created.' + (eventLink(ev) ? ' Link: ' + eventLink(ev) : '');
  }
  throw new Error('Unknown form.');
}

function formHtml(spec) {
  return '<!DOCTYPE html><html><head><base target="_top"><style>body{font:14px Inter,Arial,sans-serif;color:' + BRAND.ink + ';margin:4px 6px}label{display:block;margin:0 0 12px;font-weight:600}input,select,textarea{display:block;width:100%;box-sizing:border-box;margin-top:5px;padding:9px;font:inherit;font-weight:400;border:1px solid #a9a7b4;border-radius:6px;background:#fff}textarea{height:64px}' +
    'button{font:inherit;font-weight:600;padding:10px 18px;border-radius:6px;border:1px solid ' + BRAND.indigo + ';background:' + BRAND.indigo + ';color:#fff;cursor:pointer}button.plain{background:#fff;color:' + BRAND.indigo + ';margin-left:8px}button:disabled{opacity:.6}:focus-visible{outline:3px solid ' + BRAND.sun + '}p{color:' + BRAND.muted + '}pre{font:inherit;white-space:pre-wrap;background:' + BRAND.blush + ';padding:14px;border-radius:6px}#msg{min-height:20px;color:#97231a}</style></head><body><form id="f"></form><div id="msg" role="alert"></div><script>' +
    'var S=' + JSON.stringify(spec).replace(/</g, '\\u003c') + ';var f=document.getElementById("f"),msg=document.getElementById("msg"),data=null;' +
    'function el(t,p){var e=document.createElement(t);for(var k in p)e[k]=p[k];return e}' +
    'if(S.note)f.appendChild(el("p",{textContent:S.note}));' +
    'S.fields.forEach(function(d){var l=el("label",{textContent:d[1]}),i;if(d[2]==="select"){i=el("select",{});if(d[0]==="customer"||d[0]==="invoice"||(d[3].length>3&&d[0]!=="minutes"))i.appendChild(el("option",{value:"",textContent:"Choose one"}));d[3].forEach(function(o){i.appendChild(el("option",{value:o[0],textContent:o[1]}))})}' +
    'else if(d[2]==="area")i=el("textarea",{});else{i=el("input",{type:d[2]==="money"?"text":d[2],value:d[3]||""});if(d[2]==="money")i.inputMode="decimal"}i.name=d[0];i.required=!!d[4];l.appendChild(i);f.appendChild(l)});' +
    'var go=el("button",{type:"submit",textContent:S.button});f.appendChild(go);' +
    'function send(ok){msg.textContent="";[].forEach.call(document.querySelectorAll("button"),function(b){b.disabled=true});google.script.run.withSuccessHandler(done).withFailureHandler(function(e){[].forEach.call(document.querySelectorAll("button"),function(b){b.disabled=false});msg.textContent=String(e.message||e).replace(/^Error: /,"")}).submitForm(S.action,data,S.nonce,ok)}' +
    'function done(r){if(r.preview){f.style.display="none";var v=el("div",{});v.appendChild(el("pre",{textContent:r.preview}));var y=el("button",{textContent:r.button});y.onclick=function(){send(true)};var n=el("button",{textContent:"Go Back",className:"plain"});n.onclick=function(){v.remove();f.style.display="";go.disabled=false};v.appendChild(y);v.appendChild(n);document.body.insertBefore(v,msg)}' +
    'else{document.body.textContent="";document.body.appendChild(el("pre",{textContent:r.message}));var c=el("button",{textContent:"Done"});c.onclick=function(){google.script.host.close()};document.body.appendChild(c)}}' +
    'f.onsubmit=function(e){e.preventDefault();data={};[].forEach.call(f.elements,function(i){if(i.name)data[i.name]=i.value});send(false)};</script></body></html>';
}

function viewQuestionnaire() {
  var sheet = book().getActiveSheet(), key = keyForTab(sheet.getName()), record = null, row = sheet.getActiveRange() ? sheet.getActiveRange().getRow() : 0;
  if (key) record = rows(key).filter(function (r) { return r._row === row; })[0];
  var lead = record && rows('leads').filter(function (l) { return l['Customer ID'] === record['Customer ID']; })[0];
  if (!lead || !lead['Full Answers']) { SpreadsheetApp.getUi().alert('Click any row for a business that filled out the questionnaire, then choose View Questionnaire again.'); return; }
  var text = JSON.stringify([lead['Business Name'], lead['Full Answers'] + (lead['Past Submissions'] ? '\n\nSubmitted again\n\n' + lead['Past Submissions'] : '')]).replace(/</g, '\\u003c');
  SpreadsheetApp.getUi().showSidebar(HtmlService.createHtmlOutput('<body style="font:14px/1.5 Inter,Arial;color:' + BRAND.ink + ';padding:8px"><h2 id="t" style="color:' + BRAND.indigo + '"></h2><div id="a" style="white-space:pre-wrap"></div><script>var d=' + text + ';t.textContent=d[0];a.textContent=d[1]</script></body>').setTitle('Questionnaire'));
}
function copyLink() {
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput('<input id="u" readonly style="width:100%;box-sizing:border-box;padding:10px;font:14px Arial" value="' + QUESTIONNAIRE_URL + '"><p id="m" style="font:14px Arial">Press Ctrl+C or Cmd+C to copy.</p><script>u.focus();u.select();try{if(document.execCommand("copy"))m.textContent="Copied."}catch(e){}</script>').setWidth(380).setHeight(110), 'Questionnaire link');
}

// ---------- Keeping things in sync ----------

function syncAll() {
  var problems = [];
  function attempt(name, work) { try { work(); } catch (err) { problems.push(name + ': ' + (err.message || err)); } }
  var t0 = Date.now();
  CACHE = {};
  if (!isUpgraded()) { attempt('Update', function () { withLock(upgradeCrm); }); if (problems.length) { props().setProperty('lastProblems', problems.join('\n')); return problems; } }
  attempt('Questionnaires', function () { withLock(syncLeads); });
  if (props().getProperty('calendarId')) attempt('Calendar', function () { withLock(syncCalendar); });
  attempt('Reading Stripe', function () { readStripe(t0); });
  CACHE = {};
  attempt('Stripe', function () { syncStripe(t0); });
  attempt('Billing', function () { withLock(function () { rows('services').forEach(ensureInvoices); repeatExpenses(); }); });
  attempt('Dashboard', refreshDashboard);
  props().setProperty('lastProblems', problems.join('\n'));
  return problems;
}
function refreshCrm() {
  var problems = syncAll();
  book().toast(problems.length ? problems.join('\n') : 'Everything is up to date.', 'Metivus CRM', 8);
}

// Run once by the person whose calendar the CRM should use. Google asks them for permission here.
function startAutomation() {
  var id = props().getProperty('calendarId') || Session.getEffectiveUser().getEmail(), ui = SpreadsheetApp.getUi();
  var answer = ui.prompt('Connect calendar', 'Which Google Calendar should the CRM use?\nPress OK to use ' + id + ', or type another calendar’s email.', ui.ButtonSet.OK_CANCEL);
  if (answer.getSelectedButton() !== ui.Button.OK) return;
  id = answer.getResponseText().trim() || id;
  if (id !== props().getProperty('calendarId')) props().deleteProperty('calendarToken');
  props().setProperty('calendarId', id);
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'syncAll') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('syncAll').timeBased().everyMinutes(5).create();
  refreshCrm();
}

function checkConnections() {
  var lines = [], P = props();
  function check(name, work) { try { lines.push('✓ ' + name + ': ' + work()); } catch (err) { lines.push('✗ ' + name + ': ' + (err.message || err)); } }
  check('Spreadsheet', function () { Object.keys(SCHEMA).forEach(sheetFor); return 'all tabs found'; });
  check('Questionnaires', function () { if (book().getSheets()[0].getName() !== RAW_TAB) throw new Error('"' + RAW_TAB + '" must be the first tab'); return readSubmissions().length + ' received, ' + rows('submissions').length + ' in the CRM'; });
  check('Website', function () { var code = UrlFetchApp.fetch(QUESTIONNAIRE_URL, { muteHttpExceptions: true }).getResponseCode(); if (code !== 200) throw new Error('the questionnaire page answered ' + code); return 'questionnaire page is up'; });
  check('Google Calendar', function () { if (!P.getProperty('calendarId')) throw new Error('not connected. Use More > Connect calendar'); Calendar.Events.list(calendarId(), { maxResults: 1 }); return 'connected to ' + calendarId(); });
  check('Stripe', function () { var h = stripeHealth(); if (!h.ok) throw new Error(h.text); return 'connected. More under Metivus > Stripe'; });
  check('Automatic updates', function () { if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'syncAll'; })) throw new Error('not running under your account. The person who connected the calendar can check'); return 'every 5 minutes'; });
  if (P.getProperty('lastProblems')) lines.push('\nLast sync reported:\n' + P.getProperty('lastProblems'));
  SpreadsheetApp.getUi().alert('Connections', lines.join('\n'), SpreadsheetApp.getUi().ButtonSet.OK);
}
