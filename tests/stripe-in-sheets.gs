// Runs the update and the Stripe scenarios inside Google Sheets itself. Paste into the script of
// a COPY only. It adds made-up businesses and refuses to run unless the file name starts with TEST.
function testStripeInSheets() {
  if (!isTestBook()) throw new Error('Only run this on a TEST copy.');
  var out = { push: function (line) { console.log(line); } }, t0 = Date.now(), now = Math.floor(+today() / 1000) + 43200, DAY = 86400;
  function is(name, got, want) { var ok = String(got) === String(want); out.push((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ': got ' + got + ', wanted ' + want)); }
  function dash(a1) { SpreadsheetApp.flush(); return book().getSheetByName(DASH_TAB).getRange(a1).getValue(); }
  function took(name, work) { var t = Date.now(); work(); out.push(name + ' ' + Math.round((Date.now() - t) / 100) / 10 + 's'); }
  // Every value that was there before, so nothing can go missing without being noticed.
  function contents() {
    var all = {};
    book().getSheets().forEach(function (s) { if ([DASH_TAB, 'Stripe Feed', 'Stripe Import Report'].indexOf(s.getName()) < 0 && s.getLastRow()) all[s.getName()] = s.getDataRange().getDisplayValues(); });
    return all;
  }
  var before = contents(), first = !isUpgraded();
  took('update', function () { CACHE = {}; withLock(upgradeCrm); });
  var after = contents(), lost = [];
  Object.keys(before).forEach(function (tab) { before[tab].forEach(function (r, i) { r.forEach(function (v, j) { if (v !== '' && (after[tab] || [])[i] && after[tab][i][j] !== v || v !== '' && !(after[tab] || [])[i]) lost.push(tab + ' ' + columnLetter(j + 1) + (i + 1)); }); }); });
  is('update ran', first, true); is('values changed by the update', lost.slice(0, 5).join(', '), '');
  is('dashboard moved down', dash('B34'), 'What needs to get done'); is('attention list', dash('B23'), 'Money that needs attention');

  var board = book().getSheetByName(DASH_TAB), hidden = [];
  for (var h = D.attention; h <= D.tasks; h++) if (board.isRowHiddenByUser(h) || board.getRowGroupDepth(h)) hidden.push(h);
  is('attention list is in view', hidden.join(','), '');

  var version = Date.now(), start = { all: dash('F12'), owed: dash('H12'), mrr: dash('L12'), fees: dash('F18') };
  function feed(s) {
    var sheet = sheetFor('stripe'), key = s.kind + ':' + s.id, all = sheet.getRange(1, 1, Math.max(4, sheet.getLastRow() + 1), 1).getValues(), row = 0;
    all.forEach(function (r, i) { if (r[0] === key) row = i + 1; });
    if (!row) row = Math.max(4, sheet.getLastRow() + 1);
    sheet.getRange(row, 1, 1, 4).setValues([[key, ++version, JSON.stringify(s), 'test']]);
    sheet.getRange(2, 3).setValue(JSON.stringify({ at: Date.now() / 1000, mode: 'test', account: 'acct_test', name: 'Metivus', confirmed: true, waiting: 0, stuck: 0, recent: now, full: now, done: '', error: '' }));
    CACHE = {}; syncStripe(); CACHE = {};
  }
  var tag = String(version).slice(-6), who = { id: 'cus_' + tag, name: 'Stripe Test ' + tag, email: tag + '@stripetest.example', phone: null };
  function invoice(id, amount, o) {
    return Object.assign({ kind: 'invoice', id: 'in_' + id + tag, livemode: false, number: 'T' + tag + '-' + id, status: 'open', currency: 'usd', created: now, finalized: now, due: now + 7 * DAY, paid_at: null, auto: false, subtotal: amount, discount: 0, tax: 0, total: amount, remaining: amount, outside: 0, overpaid: 0,
      credited_after_payment: 0, description: '', lines: [{ text: 'Implementation', amount: amount }], one_time: amount, period_start: now, period_end: now, subscription: null, url: 'https://invoice.stripe.com/i/test', pdf: '', customer: who, crm: {}, payments: [], refunds: [], disputes: [], problem: null, sent: now, resent: null }, o);
  }
  function pay(id, amount) { return { id: 'inpay_' + id + tag, amount: amount, at: now, method: 'card', receipt: '', reference: 'ch_' + id, fee: 300, available: now + 2 * DAY }; }
  function inv(id) { return rows('invoices').filter(function (i) { return i['Stripe Invoice ID'] === 'in_' + id + tag; })[0]; }

  took('draft', function () { feed(invoice('A', 250000, { number: null, status: 'draft', sent: null })); });
  is('draft', inv('A')['Payment Status'] + ' ' + inv('A')['Sent?'], 'Draft false'); is('draft not owed', dash('H12') - start.owed, 0);
  took('sent', function () { feed(invoice('A', 250000)); });
  is('sent', inv('A')['Invoice Status'] + ' ' + inv('A')['Payment Status'], 'Sent Unpaid'); is('owed', dash('H12') - start.owed, 2500);
  feed(invoice('A', 250000, { payments: [pay(1, 100000)], remaining: 150000 }));
  is('part paid', inv('A')['Payment Status'] + ' ' + inv('A')['Remaining Balance'], 'Partially Paid 1500');
  var paid = invoice('A', 250000, { status: 'paid', payments: [pay(1, 100000), pay(2, 150000)], remaining: 0, paid_at: now });
  took('paid', function () { feed(paid); }); feed(paid); feed(paid);
  is('paid', inv('A')['Payment Status'], 'Paid in Full'); is('collected once', dash('F12') - start.all, 2500); is('real fees', dash('F18') - start.fees, 6);
  is('two payments', rows('payments').filter(function (p) { return p['Invoice Number'] === 'T' + tag + '-A'; }).length, 2);

  took('subscription', function () { feed({ kind: 'subscription', id: 'sub_' + tag, livemode: false, status: 'active', paused: false, currency: 'usd', created: now, auto: true, amount: 10000, varies: false, interval: 'month', interval_count: 1, start: now, next: now + 30 * DAY, ends: +addMonths(today(), 6) / 1000 + 43200, ended: null, description: 'Ongoing Relationship', customer: who, crm: {} }); });
  is('monthly', dash('L12') - start.mrr, 100);
  is('six periods', rows('invoices').filter(function (i) { return i.Business === who.name && i['Invoice Status'] === 'Scheduled'; }).length, 6);
  feed(invoice('M', 10000, { auto: true, sent: null, one_time: 0, subscription: 'sub_' + tag, status: 'paid', payments: [pay(3, 10000)], remaining: 0, paid_at: now }));
  is('first month', inv('M')['Billing Period'] + ' ' + inv('M')['Payment Status'], '1 of 6 Paid in Full');
  var project = rows('services').filter(function (s) { return s.Business === who.name; });
  is('one project worth $3,100', project.length + ' ' + project[0]['Total Contract Value'] + ' ' + project[0]['Still to Collect'], '1 3100 500');
  feed(Object.assign({}, paid, { refunds: [{ id: 're_' + tag, payment: 'inpay_2' + tag, amount: 50000, at: now, status: 'succeeded', fee: 0, shared: false }] }));
  is('refund', inv('A')['Payment Status'] + ' ' + (dash('F12') - start.all), 'Partially Refunded 2100');
  feed(invoice('F', 5000, { problem: 'failed' })); refreshDashboard();
  is('failed', inv('F')['Payment Status'], 'Payment Failed'); is('needs attention', dash('B25'), 'Payment failed');

  var row = inv('A')._row, cell = sheetFor('invoices').getRange(row, colIndex('invoices', 'Invoice Amount'));
  took('typed-over cell put back', function () { cell.setValue(1); CACHE = {}; onEdit({ range: cell, oldValue: 2500, value: 1 }); }); CACHE = {};
  is('Stripe amount protected', inv('A')['Invoice Amount'], 2500);
  is('audit', auditStripe(false).problems.join('; '), '');
  var errors = [];
  book().getSheets().forEach(function (s) { if (/^Original /.test(s.getName()) || !s.getLastRow()) return; s.getDataRange().getDisplayValues().forEach(function (r, i) { r.forEach(function (v, j) { if (/^#(REF|N\/A|VALUE|NAME|DIV|ERROR|NUM)/.test(v)) errors.push(s.getName() + ' ' + columnLetter(j + 1) + (i + 1) + ' ' + v); }); }); });
  is('formula errors', errors.slice(0, 5).join('; '), '');
  is('questionnaire tab first', book().getSheets()[0].getName(), RAW_TAB);
  out.push('total ' + Math.round((Date.now() - t0) / 1000) + 's');
}
