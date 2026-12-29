// The Dashboard. Numbers are live formulas. The to-do lists and meetings are rewritten after
// every edit and every five minutes.

var D = { today: 5, money: 10, attention: 23, watch: 8, tasks: 34, joe: 35, jake: 48, meetings: 62, business: 73, charts: 80, rates: 114, outreach: 121, last: 127, list: 10, cols: 13 };
var D_ADDED = 17;      // Rows the first release didn't have, all of them after row 16.
var OUT = D.outreach + 2;   // The row holding the outreach totals.

function cr(ref) { var p = ref.split('.'); return colRef(p[0], p[1]); }

var MONEY_CARDS = [
  ['Collected This Month', function () { return '=SUMIFS(' + cr('payments.Net Amount') + ',' + cr('payments.Date') + ',">"&EOMONTH(TODAY(),-1),' + cr('payments.Date') + ',"<="&EOMONTH(TODAY(),0))'; }, 'payments'],
  ['Collected This Year', function () { return '=SUMIFS(' + cr('payments.Net Amount') + ',' + cr('payments.Date') + ',">="&DATE(YEAR(TODAY()),1,1),' + cr('payments.Date') + ',"<="&DATE(YEAR(TODAY()),12,31))'; }, 'payments'],
  ['Collected All Time', function () { return '=SUM(' + cr('payments.Net Amount') + ')'; }, 'payments'],
  ['Money Owed to Us', function () { return '=SUM(' + cr('invoices.Owed Now') + ')'; }, 'invoices'],
  ['Overdue', function () { return '=SUMIFS(' + cr('invoices.Owed Now') + ',' + cr('invoices.Due Date') + ',"<"&TODAY(),' + cr('invoices.Due Date') + ',">0",' + cr('invoices.Payment Problem') + ',"<>Processing")'; }, 'invoices'],
  ['Monthly Recurring', function () { return '=SUM(' + cr('services.Monthly Now') + ')'; }, 'services']];
var MORE_MONEY = [
  ['Yearly Recurring', function () { return '=L12*12'; }, 'services'],
  ['Total Contracted', function () { return '=SUM(' + cr('services.Total Contract Value') + ')'; }, 'services'],
  ['Might Earn (Open Deals)', function () { return '=SUMIFS(' + cr('deals.One-Time Value') + ',' + cr('deals.Open') + ',1)'; }, 'deals'],
  ['Recorded Expenses', function () { return '=SUM(' + cr('expenses.Amount Paid') + ')'; }, 'expenses'],
  ['Recorded Net Cash Flow', function () { return '=F12-F18-H15'; }, 'payments'],
  ['Money We Owe', function () { return '=SUM(' + cr('expenses.Still Owed') + ')'; }, 'expenses'],
  ['Total Invoiced', function () { return '=' + OWED_STATUS.concat('Uncollectible').map(function (s) { return 'SUMIFS(' + cr('invoices.Invoice Amount') + ',' + cr('invoices.Invoice Status') + ',"' + s + '")'; }).join('+'); }, 'invoices'],
  ['Total Refunded', function () { return '=SUM(' + cr('invoices.Refunds') + ')'; }, 'invoices'],
  ['Processing Fees', function () { return '=SUM(' + cr('payments.Processing Fee') + ')'; }, 'payments'],
  ['Collected After Fees', function () { return '=F12-F18'; }, 'payments'],
  ['Monthly Payments, Next 30 Days', function () { return '=' + ['Scheduled', 'Needs Invoice'].map(function (s) { return 'SUMIFS(' + cr('invoices.Remaining Balance') + ',' + cr('invoices.Type') + ',"Recurring",' + cr('invoices.Invoice Status') + ',"' + s + '",' + cr('invoices.Due Date') + ',">="&TODAY(),' + cr('invoices.Due Date') + ',"<="&TODAY()+30)'; }).join('+'); }, 'invoices'],
  ['Contracted, Not Yet Paid', function () { return '=SUM(' + cr('services.Still to Collect') + ')'; }, 'services'],
  ['Failed Payments', function () { return '=' + count('invoices.Payment Status', '"Payment Failed"'); }, 'invoices', '0'],
  ['Disputed Payments', function () { return '=' + count('invoices.Payment Status', '"Disputed"'); }, 'invoices', '0']];

function count(ref, rule) { return 'COUNTIFS(' + cr(ref) + ',' + rule + ')'; }
function followUps(key, status, closed) {
  return 'COUNTIFS(' + cr(key + '.Next Follow-Up') + ',"<="&TODAY(),' + cr(key + '.Next Follow-Up') + ',">0"' + closed.map(function (s) { return ',' + cr(key + '.' + status) + ',"<>' + s + '"'; }).join('') + ')';
}
var BUSINESS_CARDS = [
  ['New Leads', function () { return '=' + count('leads.Lead Status', '"New Lead"') + '+' + count('leads.Lead Status', '"Questionnaire Completed"'); }, 'leads'],
  ['Questionnaires Received', function () { return "=COUNTA('" + RAW_TAB + "'!$B$2:$B)"; }, 'leads'],
  ['Meetings Booked', function () { return '=COUNTIFS(' + cr('meetings.Status') + ',"Scheduled",' + cr('meetings.Start') + ',">="&NOW())'; }, 'deals'],
  ['Active Deals', function () { return '=SUM(' + cr('deals.Open') + ')'; }, 'deals'],
  ['Proposals Sent', function () { return '=' + count('deals.Current Stage', '"Proposal Sent"'); }, 'deals'],
  ['Follow-Ups Due', function () { return '=' + followUps('leads', 'Lead Status', LEAD_CLOSED) + '+' + followUps('outreach', 'Status', OUTREACH_CLOSED); }, 'leads'],
  ['Active Clients', function () { return '=ROUND(SUM(' + cr('services.Client Share') + '),0)'; }, 'services'],
  ['Active Projects', function () { return '=SUM(' + cr('services.Active') + ')'; }, 'services'],
  ['Projects Completed', function () { return '=' + count('services.Project Status', '"Delivered"') + '+' + count('services.Project Status', '"Completed"') + '+' + count('services.Project Status', '"Ongoing Support"'); }, 'services'],
  ['Invoices to Send', function () { return '=SUM(' + cr('invoices.To Send') + ')'; }, 'invoices'],
  ['Contacted This Week', function () { return '=COUNTIFS(' + cr('outreach.Last Contact') + ',">"&TODAY()-7,' + cr('outreach.Last Contact') + ',"<="&TODAY())'; }, 'outreach'],
  ['Outreach Reply Rate', function () { return '=IF(B' + OUT + '=0,0,D' + OUT + '/B' + OUT + ')'; }, 'outreach', '0%']];

// Conversion rates count each deal once, using the furthest step it ever reached.
function reached(step) { return 'COUNTIFS(' + cr('deals.Source') + ',"Website",' + cr('deals.Furthest Step') + ',">=' + step + '")'; }
function share(top, bottom) { return '=IF(' + bottom + '=0,0,' + top + '/' + bottom + ')'; }
var RATE_CARDS = [
  ['Outreach to Questionnaire', function () { return '=IF(B' + OUT + '=0,0,F' + OUT + '/B' + OUT + ')'; }],
  ['Questionnaire to Meeting', function () { return share(reached(STAGE.MEETING), reached(1)); }],
  ['Meeting to Presentation', function () { return share(reached(STAGE.PRESENTATION), reached(STAGE.MEETING)); }],
  ['Presentation to Won', function () { return share(reached(STAGE.WON), reached(STAGE.PRESENTATION)); }],
  ['Questionnaire to Delivered', function () { return share(reached(STAGE.DELIVERED), reached(1)); }],
  ['Overall Close Rate', function () { return share('COUNTIFS(' + cr('deals.Furthest Step') + ',">=' + STAGE.WON + '")', 'COUNTIFS(' + cr('deals.Furthest Step') + ',">=1")'); }]];

function linkTo(key, row) { return '#gid=' + sheetFor(key).getSheetId() + (row ? '&range=A' + row : ''); }

function drawCards(sheet, row, cards, format) {
  cards.forEach(function (card, i) {
    var col = 2 + (i % 6) * 2, top = row + Math.floor(i / 6) * 3;
    var label = sheet.getRange(top, col, 1, 2).merge(), value = sheet.getRange(top + 1, col, 1, 2).merge();
    if (card[2] && !SCHEMA[card[2]].hidden) label.setFormula('=HYPERLINK("' + linkTo(card[2]) + '","' + card[0] + '")'); else label.setValue(card[0]);
    value.setFormula(card[1]()).setNumberFormat(card[3] || format);
    label.setFontFamily(BRAND.body).setFontSize(10).setFontColor(BRAND.muted).setFontLine('none').setBackground(BRAND.white).setVerticalAlignment('bottom');
    value.setFontFamily(BRAND.display).setFontSize(20).setFontColor(BRAND.dusk).setHorizontalAlignment('left').setBackground(BRAND.white).setVerticalAlignment('middle');
    sheet.getRange(top, col, 2, 2).setBorder(true, true, true, true, false, false, BRAND.line, SpreadsheetApp.BorderStyle.SOLID);
  });
}
function heading(sheet, row, text) {
  sheet.getRange(row, 2).setValue(text).setFontFamily(BRAND.display).setFontSize(17).setFontColor(BRAND.ink);
  sheet.setRowHeight(row, 38);
}
// Lists share one 12-column grid: each entry is [heading, how many columns it covers].
var TASK_GRID = [['Business', 3], ['What to do', 5], ['Due', 1], ['Priority', 2], ['', 1]];
var WATCH_GRID = [['What', 3], ['Business', 2], ['Invoice', 2], ['Amount', 1], ['Due', 1], ['Days late', 1], ['', 1], ['', 1]];
var MEETING_GRID = [['When', 2], ['Business', 3], ['Type', 2], ['Who', 1], ['Status', 2], ['', 2]];
function drawGrid(sheet, row, grid, count) {
  var col = 2;
  grid.forEach(function (g) {
    sheet.getRange(row, col).setValue(g[0]);
    if (g[1] > 1) sheet.getRange(row, col, count + 1, g[1]).mergeAcross();
    col += g[1];
  });
  sheet.getRange(row, 2, 1, 12).setBackground(BRAND.sky).setFontColor(BRAND.dusk).setFontWeight('bold');
  sheet.getRange(row + 1, 2, count, 12).setBackground(BRAND.white).setBorder(null, null, true, null, null, true, BRAND.line, SpreadsheetApp.BorderStyle.SOLID);
}
// Google restyles a cell when a date is written to it, so the date format goes on afterwards.
function writeGrid(sheet, row, grid, count, lines, empty, dateColumn, format) {
  var values = [];
  for (var i = 0; i < count; i++) {
    var out = [], line = lines[i] || [];
    grid.forEach(function (g, j) { out.push(line[j] === undefined ? '' : line[j]); for (var k = 1; k < g[1]; k++) out.push(''); });
    values.push(out);
  }
  if (!lines.length) values[0][0] = empty;
  sheet.getRange(row + 1, 2, count, 12).setValues(values);
  sheet.getRange(row + 1, dateColumn, count, 1).setNumberFormat(format).setHorizontalAlignment('left');
}

function buildDashboard() {
  var ss = book(), sheet = ss.getSheetByName(DASH_TAB) || ss.insertSheet(DASH_TAB, 1);
  if (sheet.getMaxColumns() > D.cols + 1) sheet.deleteColumns(D.cols + 2, sheet.getMaxColumns() - D.cols - 1);
  if (sheet.getMaxRows() > D.last) sheet.deleteRows(D.last + 1, sheet.getMaxRows() - D.last);
  sheet.setHiddenGridlines(true).setTabColor(BRAND.sun);
  sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns()).setBackground(BRAND.paper).setFontFamily(BRAND.body).setFontSize(10).setFontColor(BRAND.ink).setVerticalAlignment('middle');
  sheet.setColumnWidth(1, 24); sheet.setColumnWidths(2, 12, 92); sheet.setColumnWidth(D.cols + 1, 24);

  sheet.getRange('B2').setValue('METIVUS').setFontFamily(BRAND.display).setFontSize(28).setFontColor(BRAND.indigo);
  sheet.getRange('B3').setValue('Business Dashboard').setFontSize(12).setFontColor(BRAND.muted);
  sheet.getRange('H2:M2').merge().setFormula('=TODAY()').setNumberFormat('dddd, mmmm d, yyyy').setHorizontalAlignment('right').setFontSize(12);
  sheet.getRange('H3:M3').merge().setHorizontalAlignment('right').setFontColor(BRAND.muted);
  sheet.setRowHeight(2, 46);
  sheet.getRange(4, 2, 1, 12).setBackground(BRAND.sun); sheet.setRowHeight(4, 4);

  sheet.getRange(D.today, 2).setValue('Good morning, Metivus').setFontFamily(BRAND.display).setFontSize(17); sheet.setRowHeight(D.today, 44);
  ['Today’s Meetings', 'Follow-Ups', 'Projects', 'Money'].forEach(function (label, i) {
    sheet.getRange(6, 2 + i * 3, 1, 3).merge().setValue(label).setFontWeight('bold').setFontColor(BRAND.dusk);
    sheet.getRange(7, 2 + i * 3, 1, 3).merge().setFontSize(12);
  });
  sheet.getRange(6, 2, 2, 12).setBackground(BRAND.blush); sheet.setRowHeights(6, 2, 30);

  heading(sheet, D.money, 'Money');
  drawCards(sheet, 11, MONEY_CARDS, '$#,##0');
  drawCards(sheet, 14, MORE_MONEY, '$#,##0');
  [12, 15, 18, 21].forEach(function (r) { sheet.setRowHeight(r, 44); });
  sheet.setRowHeight(13, 8);

  heading(sheet, D.attention, 'Money that needs attention');
  drawGrid(sheet, D.attention + 1, WATCH_GRID, D.watch);

  heading(sheet, D.tasks, 'What needs to get done');
  [['Joe', D.joe], ['Jake', D.jake]].forEach(function (p) {
    sheet.getRange(p[1], 2).setValue(p[0] + '’s tasks').setFontWeight('bold').setFontSize(12);
    drawGrid(sheet, p[1] + 1, TASK_GRID, D.list);
  });
  heading(sheet, D.meetings, 'Next 7 days of meetings');
  drawGrid(sheet, D.meetings + 1, MEETING_GRID, 8);

  heading(sheet, D.business, 'Business overview');
  drawCards(sheet, D.business + 1, BUSINESS_CARDS, '0');
  heading(sheet, D.charts, 'Charts');
  heading(sheet, D.rates, 'How well we turn interest into work');
  drawCards(sheet, D.rates + 1, RATE_CARDS, '0%');
  sheet.getRange(D.rates + 4, 2).setValue('Each deal is counted once, by the furthest step it reached.').setFontColor(BRAND.muted);

  // Outreach totals used by the cards above.
  heading(sheet, D.outreach, 'Outreach totals');
  var sent = 'COUNTIFS(' + cr('outreach.Date Reached Out') + ',">0")';
  [['Businesses contacted', '=' + sent], ['Replies', '=' + ['Responded', 'Questionnaire Sent', 'Questionnaire Completed', 'Meeting Booked', 'Not Interested'].map(function (s) { return 'COUNTIFS(' + cr('outreach.Status') + ',"' + s + '",' + cr('outreach.Date Reached Out') + ',">0")'; }).join('+')],
    ['Questionnaires', '=COUNTIFS(' + cr('outreach.Status') + ',"Questionnaire Completed",' + cr('outreach.Date Reached Out') + ',">0")+COUNTIFS(' + cr('outreach.Status') + ',"Meeting Booked",' + cr('outreach.Date Reached Out') + ',">0")'],
    ['Meetings', '=COUNTIFS(' + cr('outreach.Status') + ',"Meeting Booked")']].forEach(function (c, i) {
    sheet.getRange(OUT - 1, 2 + i * 2, 1, 2).merge().setValue(c[0]).setFontColor(BRAND.muted);
    sheet.getRange(OUT, 2 + i * 2, 1, 2).merge().setFormula(c[1]).setNumberFormat('0').setHorizontalAlignment('left').setFontSize(14);
  });
  sheet.getRange(OUT + 2, 2, 1, 12).merge().setFontColor(BRAND.muted);

  chipRules(sheet, [[sheet.getRange(D.joe + 2, 11, D.list, 1), sheet.getRange(D.jake + 2, 11, D.list, 1)]], [[['Overdue', 'red'], ['Today', 'orange'], ['High', 'yellow']]]);
  // The extra money cards fold away under the main ones. The attention list always shows, although
  // rows added by the update start out in the fold above them.
  for (var r = 14; r < D.tasks; r++) { var off = (r < D.attention ? 1 : 0) - sheet.getRowGroupDepth(r); if (off) sheet.getRange(r, 1, 1, 1).shiftRowGroupDepth(off); }
  sheet.collapseAllRowGroups();
  sheet.showRows(D.attention, D.tasks - D.attention);
  buildCharts(sheet);
  if (!sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).length) sheet.protect().setDescription('The Dashboard fills itself in').setWarningOnly(true);
}

function buildCharts(sheet) {
  var ss = book(), data = ss.getSheetByName(DATA_TAB) || ss.insertSheet(DATA_TAB);
  var month = [['Month', 'Collected', 'Monthly recurring']], i;
  for (i = 0; i < 12; i++) {
    var r = i + 2;
    month.push(['=EOMONTH(TODAY(),' + (i - 12) + ')+1',
      '=SUMIFS(' + cr('payments.Net Amount') + ',' + cr('payments.Date') + ',">="&A' + r + ',' + cr('payments.Date') + ',"<="&EOMONTH(A' + r + ',0))',
      // Agreements running on the last day of the month (or today, for this month).
      '=SUMIFS(' + cr('services.Monthly Price') + ',' + cr('services.Monthly Start') + ',"<="&MIN(TODAY(),EOMONTH(A' + r + ',0)),' + cr('services.Monthly Start') + ',">0")-SUMIFS(' + cr('services.Monthly Price') + ',' + cr('services.Monthly Start') + ',">0",' + cr('services.Billing Ends') + ',"<="&MIN(TODAY(),EOMONTH(A' + r + ',0)))']);
  }
  data.getRange(1, 1, 13, 3).setValues(month);
  data.getRange(2, 1, 12, 1).setNumberFormat('mmm yyyy'); data.getRange(2, 2, 12, 2).setNumberFormat('$#,##0');
  data.getRange(1, 5, STAGE_NAMES.length + 1, 2).setValues([['Stage', 'Deals']].concat(STAGE_NAMES.map(function (s, n) { return [s, '=COUNTIFS(' + cr('deals.Current Stage') + ',E' + (n + 2) + ')']; })));
  data.getRange(1, 8, 13, 2).setValues([['Service', 'Collected']].concat(Array.apply(null, Array(12)).map(function (_, n) {
    return n < 11 ? ['=IF(' + "'" + SCHEMA.prices.tab + "'!$A$" + (n + 2) + '="","",' + "'" + SCHEMA.prices.tab + "'!$A$" + (n + 2) + ')', '=IF(H' + (n + 2) + '="","",SUMIFS(' + cr('payments.Net Amount') + ',' + cr('payments.Service') + ',H' + (n + 2) + '))'] : ['Everything else', '=SUM(' + cr('payments.Net Amount') + ')-SUM(I2:I12)'];
  })));
  sheet.getCharts().forEach(function (c) { sheet.removeChart(c); });
  function chart(type, title, ranges, row, col, format) {
    var bar = type === Charts.ChartType.BAR;
    var b = sheet.newChart().setChartType(type);
    ranges.forEach(function (a1) { b.addRange(data.getRange(a1)); });
    sheet.insertChart(b.setNumHeaders(1).setPosition(row, col, 0, 0).setOption('title', title).setOption('legend', { position: 'none' }).setOption('colors', [BRAND.indigo])
      .setOption('backgroundColor', BRAND.white).setOption('width', 540).setOption('height', 310).setOption('titleTextStyle', { color: BRAND.ink, fontSize: 14 })
      .setOption(bar ? 'hAxis' : 'vAxis', format === '0' ? { format: format, minValue: 0, maxValue: 4, gridlines: { count: 5 } } : { format: format, minValue: 0 })
      .setOption(bar ? 'vAxis' : 'hAxis', { textStyle: { fontSize: 9 } }).build());
  }
  chart(Charts.ChartType.COLUMN, 'Money collected each month', ['A1:A13', 'B1:B13'], D.charts + 1, 2, '$#,##0');
  chart(Charts.ChartType.BAR, 'Deals by stage', ['E1:E17', 'F1:F17'], D.charts + 1, 8, '0');
  chart(Charts.ChartType.BAR, 'Money collected by service', ['H1:H13', 'I1:I13'], D.charts + 17, 2, '$#,##0');
  chart(Charts.ChartType.LINE, 'Monthly recurring income', ['A1:A13', 'C1:C13'], D.charts + 17, 8, '$#,##0');
}

// Meeting and presentation dates typed on Deal Flow that have no calendar event that day.
function typedMeetings(db) {
  var out = [];
  db.deals.forEach(function (d) {
    if (Number(d.Open) === 0) return;
    [['Meeting', 'Discovery call'], ['Presentation', 'Presentation']].forEach(function (k) {
      var date = dayOf(d[k[0] + ' Date']);
      if (!date || db.meetings.some(function (m) { return m['Deal ID'] === d['Deal ID'] && m.Status === 'Scheduled' && +dayOf(m.Start) === +date; })) return;
      var t = /^\s*(\d{1,2})(?::(\d\d))?\s*([ap])\.?m/i.exec(d[k[0] + ' Time']);
      var start = t ? new Date(date.getFullYear(), date.getMonth(), date.getDate(), t[1] % 12 + (/p/i.test(t[3]) ? 12 : 0), Number(t[2] || 0)) : date;
      out.push({ Start: start, End: addDays(date, 1), timed: !!t, Business: d.Business, 'Meeting Type': k[1], 'Assigned To': 'Joe', Status: 'Not on calendar' });
    });
  });
  return out;
}

function refreshDashboard() {
  var sheet = book().getSheetByName(DASH_TAB);
  if (!sheet) return;
  SpreadsheetApp.flush();
  CACHE = {};
  var db = readDb(), now = new Date(), day = today(), tasks = buildTasks(db, day);
  function link(key, id) { var r = db[key].filter(function (x) { return x[SCHEMA[key].id] === id; })[0]; return r ? '=HYPERLINK("' + linkTo(key, r._row) + '","Open")' : ''; }
  [['Joe', D.joe], ['Jake', D.jake]].forEach(function (p) {
    var mine = tasks.filter(function (t) { return t.owner === p[0]; });
    writeGrid(sheet, p[1] + 1, TASK_GRID, D.list, mine.slice(0, D.list).map(function (t) { return [safe(t.business), safe(t.action), t.due || 'No date', t.priority, link(t.tab, t.id)]; }), 'All caught up.', 10, 'mmm d');
    sheet.getRange(p[1], 5).setValue(mine.length > D.list ? 'Showing the first ' + D.list + ' of ' + mine.length : '').setFontColor(BRAND.muted);
  });
  var watch = moneyAttention(db, rows('review'), day);
  writeGrid(sheet, D.attention + 1, WATCH_GRID, D.watch, watch.slice(0, D.watch).map(function (w) {
    var line = db[w.tab] ? link(w.tab, w.id) : '=HYPERLINK("' + linkTo('review') + '","Open")';
    return [safe(w.what), safe(w.business), safe(w.number), w.amount ? money(w.amount) : '', w.due || '', w.late, line, w.stripe && /^\w+$/.test(w.stripe) ? '=HYPERLINK("' + stripeLink(w.stripe) + '","Stripe")' : ''];
  }), 'Nothing right now.', 10, 'mmm d');
  sheet.getRange(D.attention, 6).setValue(watch.length > D.watch ? 'Showing the first ' + D.watch + ' of ' + watch.length : '').setFontColor(BRAND.muted);
  // Next Meeting shows a time only when there is one.
  if (db.deals.length) {
    var lastDeal = db.deals[db.deals.length - 1]._row, formats = [];
    for (var r = 2; r <= lastDeal; r++) formats.push(['mmm d, yyyy']);
    db.deals.forEach(function (d) { var next = d['Next Meeting']; if (next instanceof Date && +next !== +dayOf(next)) formats[d._row - 2] = ['mmm d, yyyy h:mm am/pm']; });
    sheetFor('deals').getRange(2, colIndex('deals', 'Next Meeting'), formats.length, 1).setNumberFormats(formats);
  }
  var planned = db.meetings.filter(function (m) { return m.Status === 'Scheduled'; }).concat(typedMeetings(db));
  var soon = planned.filter(function (m) { return m.End >= now && m.Start < addDays(day, 7); }).sort(function (a, b) { return a.Start - b.Start; });
  writeGrid(sheet, D.meetings + 1, MEETING_GRID, 8, soon.slice(0, 8).map(function (m) {
    return [m.timed === false ? Utilities.formatDate(m.Start, book().getSpreadsheetTimeZone(), 'EEE, MMM d') + ' (no time set)' : m.Start, safe(m.Business), m['Meeting Type'], m['Assigned To'], m.Status, /^https:\/\//.test(m['Meeting Link']) ? '=HYPERLINK("' + String(m['Meeting Link']).replace(/"/g, '%22') + '","Join Meeting")' : 'No link'];
  }), 'No meetings in the next 7 days.', 2, 'ddd, mmm d, h:mm am/pm');

  function many(n, one, more) { return n === 0 ? 'None' : n + ' ' + (n === 1 ? one : more); }
  var meet = planned.filter(function (m) { return +dayOf(m.Start) === +day; }).length;
  var follow = tasks.filter(function (t) { return ['leads', 'deals', 'outreach'].indexOf(t.tab) >= 0 && t.rank < 2; }).length;
  var close = db.services.filter(function (s) { return dayOf(s['Delivery Deadline']) && dayGap(day, s['Delivery Deadline']) <= 7 && ['Delivered', 'Completed', 'On Hold', 'Ongoing Support'].indexOf(s['Project Status']) < 0; }).length;
  var owed = db.invoices.reduce(function (sum, i) { return sum + (Number(i['Owed Now']) || 0); }, 0);
  [many(meet, 'meeting', 'meetings'), many(follow, 'business needs attention', 'businesses need attention'), many(close, 'deadline this week or overdue', 'deadlines this week or overdue'), owed ? money(owed) + ' awaiting payment' : 'Nothing awaiting payment']
    .forEach(function (text, i) { sheet.getRange(7, 2 + i * 3).setValue(text); });
  var hour = now.getHours();
  sheet.getRange(D.today, 2).setValue('Good ' + (hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening') + ', Metivus');
  var review = rows('review').filter(function (r) { return r.Done !== true; }).length;
  sheet.getRange(OUT + 2, 2).setValue(review ? review + (review === 1 ? ' item needs' : ' items need') + ' a quick check. Open Metivus > More > Needs Review.' : '');
  var synced = props().getProperty('leadsSynced'), cal = props().getProperty('calendarError') ? 'calendar needs attention' : props().getProperty('calendarSynced') ? 'calendar connected' : 'calendar not connected yet';
  sheet.getRange('H3').setValue((synced ? 'Last synced ' + Utilities.formatDate(new Date(synced), book().getSpreadsheetTimeZone(), 'MMM d, h:mm a') : 'Not synced yet') + ', ' + cal + (stripeStatus().at ? ', Stripe ' + (stripeHealth().ok ? 'connected' : 'needs attention') : ''));
}
