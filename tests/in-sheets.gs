// Runs the main journey inside Google Sheets itself. Paste into the script of a COPY only.
// It adds a made-up business and refuses to run unless the file name starts with TEST.
function testInSheets() {
  if (!/^TEST/.test(book().getName())) throw new Error('Only run this on a TEST copy.');
  var out = [], t0 = Date.now(), slowest = 0;
  function is(name, got, want) { out.push((String(got) === String(want) ? 'ok   ' : 'FAIL ') + name + (String(got) === String(want) ? '' : ': got ' + got + ', wanted ' + want)); }
  function one(key, test) { CACHE = {}; var r = rows(key).filter(test); if (r.length !== 1) throw new Error(key + ': expected 1 row, found ' + r.length + '\n' + out.join('\n')); return r[0]; }
  function edit(key, row, header, value) {
    var range = sheetFor(key).getRange(row, colIndex(key, header)), old = range.getValue(), t = Date.now();
    range.setValue(value); CACHE = {};
    onEdit({ range: range, oldValue: old === '' ? undefined : old, value: value });
    slowest = Math.max(slowest, Date.now() - t);
  }
  function dash(a1) { SpreadsheetApp.flush(); return book().getSheetByName(DASH_TAB).getRange(a1).getValue(); }

  var report = book().getSheetByName(REPORT_TAB).getDataRange().getValues().slice(1);
  is('migration: values checked > 40', report.length > 40, true);
  is('migration: values missing', report.filter(function (r) { return r[4] !== 'Kept'; }).length, 0);

  var raw = book().getSheetByName(RAW_TAB), answers = { industry: 'Plumbing', size: '2-10', software: ['QuickBooks', 'Excel'], 'brand-new-question': 'Still captured', website: '=HYPERLINK("http://x","y")', 'full-name': 'Pat Lee', phone: '+16035550199' };
  var stamp = Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd HH:mm:ss'), text = Object.keys(answers).slice(0, 5).map(function (k) { return k + ': ' + answers[k]; }).join('\n');
  raw.getRange(raw.getLastRow() + 1, 1, 1, 8).setNumberFormat('@').setValues([[stamp, 'Test Co', 'pat@testco.example', 'Pat Lee', "'+16035550199", text, 'test-id', JSON.stringify(answers)]]);
  CACHE = {}; syncLeads(); syncLeads(); refreshDashboard();
  var mine = function (r) { return r.Business === 'Test Co' || r['Business Name'] === 'Test Co'; };
  var lead = one('leads', mine), deal = function () { return one('deals', mine); };
  is('lead status', lead['Lead Status'], 'Questionnaire Completed'); is('lead source', lead.Source, 'Website');
  is('employees stay text', lead.Employees, '2-10'); is('phone kept', lead.Phone, '+16035550199');
  is('website is text, not a formula', lead.Website, '=HYPERLINK("http://x","y")');
  is('new question captured', /Brand new question: Still captured/.test(lead['Full Answers']), true);
  is('answers note', /Plumbing/.test(sheetFor('leads').getRange(lead._row, colIndex('leads', 'View Details')).getNote()), true);
  is('deal stage', deal()['Current Stage'], 'Filled Out Questionnaire');

  edit('deals', deal()._row, 'Current Stage', 'Reached Out'); is('next action', deal()['Next Action'], 'Follow up');

  // A real event on the connected calendar, with no guests, deleted at the end.
  props().setProperty('calendarId', Session.getEffectiveUser().getEmail());
  var day = addDays(today(), 3), event = createMeeting({ customer: lead['Customer ID'], type: 'Discovery call', date: iso(day), time: '10:00', minutes: '30', guests: '', invite: false, nonce: Utilities.getUuid() });
  try {
    is('meeting link', /^https:\/\/meet\.google\.com/.test(eventLink(event)), true);
    CACHE = {}; is('meeting moves the deal', deal()['Current Stage'], 'Meeting Scheduled'); is('meeting date', +dayOf(deal()['Meeting Date']), +day);
    syncCalendar(); CACHE = {};
    is('sync does not duplicate', rows('meetings').filter(function (m) { return m['Event ID'] === event.id; }).length, 1);
    Calendar.Events.patch({ start: { dateTime: new Date(+day + 38 * 3600000).toISOString() }, end: { dateTime: new Date(+day + 39 * 3600000).toISOString() } }, calendarId(), event.id, { sendUpdates: 'none' });
    syncCalendar(); CACHE = {};
    is('moved meeting followed', +dayOf(deal()['Meeting Date']), +addDays(day, 1));
  } finally { Calendar.Events.remove(calendarId(), event.id, { sendUpdates: 'none' }); }
  syncCalendar(); CACHE = {};
  is('canceled, not lost', find('meetings', event.id).Status + '/' + deal()['Current Stage'], 'Canceled/Meeting Scheduled');

  edit('deals', deal()._row, 'One-Time Value', 2500); edit('deals', deal()._row, 'Monthly Value', 100);
  is('open deal is not collected', dash('F12'), 0);
  edit('deals', deal()._row, 'Current Stage', 'Deal Won');
  var project = function () { return one('services', mine); };
  edit('services', project()._row, 'Service Purchased', rows('prices')[1].Service);
  is('agreed price kept', project()['One-Time Price'], 2500);
  edit('services', project()._row, 'Months', 6); edit('services', project()._row, 'Monthly Start', today());
  is('contract value', project()['Total Contract Value'], 3100); is('monthly recurring', dash('L12'), 100);
  CACHE = {}; var invoices = rows('invoices').filter(mine);
  is('invoices', invoices.length, 7);
  var up = invoices.filter(function (i) { return i.Type === 'One-time'; })[0], number = up['Invoice Number'];
  is('unsent is not owed', dash('H12'), 0);
  edit('invoices', up._row, 'Sent?', true); is('owed once sent', dash('H12'), 2500);
  edit('invoices', up._row, 'Add Payment', 1000); edit('invoices', up._row, 'Paid By', 'Check');
  CACHE = {}; is('partly paid', find('invoices', number)['Payment Status'], 'Partially Paid');
  CACHE = {}; recordPayment({ invoice: number, amount: 1500, date: today(), method: 'ACH', externalId: 'x1' }); CACHE = {}; is('repeat ignored', recordPayment({ invoice: number, amount: 1500, date: today(), method: 'ACH', externalId: 'x1' }).repeat, true);
  CACHE = {}; is('paid in full', find('invoices', number)['Payment Status'] + ' ' + find('invoices', number)['Remaining Balance'], 'Paid in Full 0');
  is('collected', dash('F12'), 2500); is('collected this month', dash('B12'), 2500); is('still to collect', project()['Still to Collect'], 600);
  rows('invoices').filter(function (i) { return mine(i) && i.Type === 'Recurring'; }).forEach(function (i) { CACHE = {}; recordPayment({ invoice: i['Invoice Number'], amount: 100, date: today(), method: 'Zelle' }); });
  is('everything collected', dash('F12'), 3100); is('nothing left', project()['Still to Collect'], 0); is('contracted', dash('D15'), 3100);
  var t = Date.now(); CACHE = {};
  submitForm('client', { business: 'Long Co', email: 'l@long.example', service: rows('prices')[1].Service, once: '1000', monthly: '100', months: '36', monthlyStart: iso(today()) }, Utilities.getUuid());
  out.push('36-month agreement ' + Math.round((Date.now() - t) / 100) / 10 + 's');
  edit('services', one('services', function (s) { return s.Business === 'Long Co'; })._row, 'Monthly Price', 150);
  CACHE = {}; is('36 invoices repriced', rows('invoices').filter(function (i) { return i.Business === 'Long Co' && i['Invoice Amount'] === 150; }).length, 36);

  var errors = [];
  book().getSheets().forEach(function (s) { if (/^Original /.test(s.getName()) || !s.getLastRow()) return; s.getDataRange().getDisplayValues().forEach(function (r, i) { r.forEach(function (v, j) { if (/^#(REF|N\/A|VALUE|NAME|DIV|ERROR|NUM)/.test(v)) errors.push(s.getName() + ' ' + columnLetter(j + 1) + (i + 1) + ' ' + v); }); }); });
  is('formula errors', errors.slice(0, 5).join('; '), '');
  out.push('slowest edit ' + Math.round(slowest / 100) / 10 + 's, total ' + Math.round((Date.now() - t0) / 1000) + 's');
  console.log(out.join('\n'));
}
