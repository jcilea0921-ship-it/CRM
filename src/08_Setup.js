// Builds the redesigned CRM inside the existing spreadsheet.
//
// Nothing is deleted. The old tabs are renamed to "Original …" and hidden, and the website's
// tab is not changed at all. "undoSetup" puts everything back.

var ORIGINALS = ['Deal Flow', 'Services & Sales', 'Dashboard', 'Outreach'];
function originalName(name) { return 'Original ' + name; }

function setupCrm() {
  var ss = book(), ui = SpreadsheetApp.getUi();
  if (ss.getSheetByName(SCHEMA.leads.tab)) { ui.alert('The CRM is already set up.'); return; }
  if (ui.alert('Set up the new CRM?', 'Your current tabs will be kept, renamed "Original …" and hidden. Nothing is deleted.', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  var result;
  try { result = withLock(buildCrm); } catch (err) {
    // Never leave the spreadsheet half converted.
    undoSetup();
    ui.alert('Setup did not finish', 'Your original tabs are back as they were.\n\n' + (err.message || err), ui.ButtonSet.OK);
    return;
  }
  refreshDashboard();
  ss.setActiveSheet(ss.getSheetByName(DASH_TAB));
  onOpen();
  ui.alert(result.failed ? 'Please check the Migration Report' : 'Your new CRM is ready', result.checked + ' original values checked, ' + result.failed + ' missing.\n\nNext: Metivus > More > Connect calendar and start automation.', ui.ButtonSet.OK);
}

function buildCrm() {
  var ss = book(), raw = ss.getSheetByName(RAW_TAB);
  if (!raw || ss.getSheets()[0].getName() !== RAW_TAB) throw new Error('"' + RAW_TAB + '" must be the first tab, because the website writes to the first tab. Nothing was changed.');
  var before = snapshot(ORIGINALS);
  ORIGINALS.forEach(function (n) { var s = ss.getSheetByName(n); if (s) s.setName(originalName(n)); });
  // Every tab first: dropdowns on one tab read their choices from another.
  Object.keys(SCHEMA).forEach(function (k) { ss.insertSheet(SCHEMA[k].tab, ss.getSheets().length); });
  Object.keys(SCHEMA).forEach(buildTab);
  startFeed();
  props().setProperty('layout', LAYOUT);
  carryOver(before);
  syncLeads();
  carryStages(before);
  buildDashboard();
  var result = writeReport(before);

  // Tab order: the hidden website tab stays first, then the six everyday tabs.
  [DASH_TAB].concat(VISIBLE.map(function (k) { return SCHEMA[k].tab; })).forEach(function (n, i) { ss.setActiveSheet(ss.getSheetByName(n)); ss.moveActiveSheet(i + 2); });
  ss.setActiveSheet(ss.getSheetByName(DASH_TAB));
  ss.getSheets().forEach(function (s) {
    var n = s.getName();
    if (n !== DASH_TAB && !VISIBLE.some(function (k) { return SCHEMA[k].tab === n; })) s.hideSheet();
  });
  return result;
}

function undoSetup() {
  if (!ORIGINALS.some(function (n) { return book().getSheetByName(originalName(n)); })) return;   // Setup had not changed anything yet.
  var ss = book(), stamp = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'MMM d HH.mm');
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ss.getSheetByName(RAW_TAB).showSheet();
  ORIGINALS.forEach(function (n) {
    var old = ss.getSheetByName(originalName(n)), current = ss.getSheetByName(n);
    if (!old) return;
    if (current) current.setName(n + ' (new, ' + stamp + ')');
    old.setName(n).showSheet();
  });
  Object.keys(SCHEMA).forEach(function (k) { var s = ss.getSheetByName(SCHEMA[k].tab); if (s && ORIGINALS.indexOf(SCHEMA[k].tab) < 0) s.setName(SCHEMA[k].tab + ' (new, ' + stamp + ')').hideSheet(); });
}

// ---------- Tabs ----------

function chipRules(sheet, rangeSets, toneSets) {
  var rules = [];
  rangeSets.forEach(function (ranges, i) {
    toneSets[i].forEach(function (t) {
      rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(t[0]).setBackground(TONES[t[1]][0]).setFontColor(TONES[t[1]][1]).setRanges(ranges).build());
    });
  });
  sheet.setConditionalFormatRules(rules);
}

function buildTab(key) {
  var schema = SCHEMA[key], ss = book(), sheet = ss.getSheetByName(schema.tab), cols = schema.cols, n = cols.length;
  if (sheet.getMaxColumns() < n) sheet.insertColumnsAfter(sheet.getMaxColumns(), n - sheet.getMaxColumns());
  if (sheet.getMaxColumns() > n) sheet.deleteColumns(n + 1, sheet.getMaxColumns() - n);
  if (sheet.getMaxRows() < MAX_ROWS) sheet.insertRowsAfter(sheet.getMaxRows(), MAX_ROWS - sheet.getMaxRows());
  var body = sheet.getRange(2, 1, MAX_ROWS - 1, n);
  body.setFontFamily(BRAND.body).setFontSize(10).setFontColor(BRAND.ink).setVerticalAlignment('middle').setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP).setBackground(BRAND.white)
    .setBorder(null, null, null, null, null, true, BRAND.line, SpreadsheetApp.BorderStyle.SOLID);
  sheet.getRange(1, 1, 1, n).setValues([cols.map(function (c) { return c.h; })]).setBackground(BRAND.sky).setFontColor(BRAND.dusk).setFontFamily(BRAND.body).setFontWeight('bold').setFontSize(10).setVerticalAlignment('middle').setWrap(true);
  sheet.setFrozenRows(1); sheet.setFrozenColumns(schema.frozen || 0);
  sheet.setHiddenGridlines(true).setTabColor(schema.hidden ? '#c9c8c2' : BRAND.indigo);
  sheet.setRowHeight(1, 40); sheet.setRowHeights(2, MAX_ROWS - 1, 32);

  var firstDetail = 0;
  cols.forEach(function (c, i) {
    if (c.detail && !firstDetail) firstDetail = i + 1;
    styleColumn(sheet, key, i);
  });
  colorTab(key);
  if (firstDetail) {
    sheet.getRange(1, firstDetail, 1, n - firstDetail + 1).shiftColumnGroupDepth(1);
    sheet.setColumnGroupControlPosition(SpreadsheetApp.GroupControlTogglePosition.BEFORE);
    sheet.getColumnGroup(firstDetail, 1).collapse();
  }
  if (!schema.hidden) sheet.getRange(1, 1, MAX_ROWS, n).createFilter();   // Sort and filter buttons.
  if (schema.locked) sheet.protect().setDescription('Kept by the CRM').setWarningOnly(true);
}

function styleColumn(sheet, key, i) {
  var schema = SCHEMA[key], ss = book(), c = schema.cols[i], range = sheet.getRange(2, i + 1, MAX_ROWS - 1, 1), rule = null;
  sheet.setColumnWidth(i + 1, c.w || 140);
  if (c.t === 'date') { range.setNumberFormat('mmm d, yyyy').setHorizontalAlignment('left'); if (!schema.locked && !c.f) rule = SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false).setHelpText('Pick a date.'); }
  else if (c.t === 'datetime') range.setNumberFormat('mmm d, yyyy h:mm am/pm').setHorizontalAlignment('left');
  else if (c.t === 'money') { range.setNumberFormat('$#,##0.00').setHorizontalAlignment('right'); sheet.getRange(1, i + 1).setHorizontalAlignment('right'); if (!schema.locked && !c.f) rule = SpreadsheetApp.newDataValidation().requireNumberGreaterThanOrEqualTo(0).setAllowInvalid(false).setHelpText('Type an amount, like 2500.'); }
  else if (c.t === 'number') range.setNumberFormat('0');
  else if (c.t === 'check') { rule = SpreadsheetApp.newDataValidation().requireCheckbox(); range.setHorizontalAlignment('center'); }
  else if (!c.t && !c.f && !c.list) range.setNumberFormat('@');        // Plain text stays as typed: phone numbers, "2–10", times.
  if (c.list) rule = SpreadsheetApp.newDataValidation().requireValueInList(c.list, true).setAllowInvalid(false).setHelpText('Choose from the list.');
  if (c.range) { var ref = c.range.split('.'); rule = SpreadsheetApp.newDataValidation().requireValueInRange(ss.getRange("'" + SCHEMA[ref[0]].tab + "'!A2:A100"), true).setAllowInvalid(true); }
  if (rule) range.setDataValidation(rule.build());
  if (c.note) sheet.getRange(1, i + 1).setNote(c.note);
  if ((c.f || c.auto) && !schema.locked) range.protect().setDescription(c.h + ' fills itself in').setWarningOnly(true);
}

function colorTab(key) {
  var sheet = sheetFor(key), toned = [], tones = [];
  SCHEMA[key].cols.forEach(function (c, i) { if (c.tones) { toned.push([sheet.getRange(2, i + 1, MAX_ROWS - 1, 1)]); tones.push(c.tones); } });
  chipRules(sheet, toned, tones);
  if (key !== 'invoices') return;
  // The parts of an invoice that Stripe fills in are lightly tinted.
  var id = columnLetter(colIndex(key, 'Stripe Invoice ID')), ranges = STRIPE_OWNS.map(function (h) { return sheet.getRange(2, colIndex(key, h), MAX_ROWS - 1, 1); });
  sheet.setConditionalFormatRules(sheet.getConditionalFormatRules().concat(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$' + id + '2<>""').setBackground('#f3f3fa').setRanges(ranges).build()));
  sheet.getRange(1, 1).setNote('Tinted cells are filled in by Stripe. To change them, change the invoice in Stripe.');
}

// ---------- Upgrading a CRM that is already in use ----------

var LAYOUT = 'stripe-1';
function isUpgraded() { return props().getProperty('layout') === LAYOUT; }

// Rows 2 and 3 are fixed: the Stripe reader reports its health in one and finds requests in the other.
function startFeed() {
  if (!find('stripe', 'status')) appendAll('stripe', [{ Key: 'status' }, { Key: 'request' }]);
}

// Only adds: columns at the end of four tabs, the Stripe Feed tab, and a Dashboard section.
// Every existing cell stays where it is. Safe to run again if it was interrupted.
function upgradeCrm() {
  if (isUpgraded()) return;
  var ss = book(), tabs = ['services', 'invoices', 'payments', 'customers'];
  // Check everything before changing anything.
  tabs.forEach(function (key) {
    var sheet = sheetFor(key), cols = SCHEMA[key].cols, old = cols.filter(function (c) { return !c.added; }).length, have = sheet.getMaxColumns();
    var heads = sheet.getRange(1, 1, 1, Math.min(have, cols.length)).getValues()[0];
    if (have < old || have > cols.length || heads.some(function (h, i) { return i < old ? h !== cols[i].h : h !== '' && h !== cols[i].h; })) throw new Error('The columns on ' + SCHEMA[key].tab + ' were moved or renamed, so the update stopped. Nothing was changed.');
  });
  tabs.forEach(function (key) {
    var sheet = sheetFor(key), n = SCHEMA[key].cols.length;
    if (sheet.getMaxColumns() < n) sheet.insertColumnsAfter(sheet.getMaxColumns(), n - sheet.getMaxColumns());
  });
  if (!ss.getSheetByName(SCHEMA.stripe.tab)) { ss.insertSheet(SCHEMA.stripe.tab, ss.getSheets().length); buildTab('stripe'); ss.getSheetByName(SCHEMA.stripe.tab).hideSheet(); }
  startFeed();
  CACHE = {};
  tabs.forEach(function (key) {
    var schema = SCHEMA[key], sheet = sheetFor(key), cols = schema.cols, n = cols.length, height = sheet.getMaxRows();
    cols.forEach(function (c, i) {
      if (c.added) {
        var head = sheet.getRange(1, i + 1);
        if (head.getValue() !== c.h) head.setValue(c.h);
        head.setBackground(BRAND.sky).setFontColor(BRAND.dusk).setFontFamily(BRAND.body).setFontWeight('bold').setFontSize(10).setVerticalAlignment('middle').setWrap(true);
        styleColumn(sheet, key, i);
        if (c.detail && !sheet.getColumnGroupDepth(i + 1)) sheet.getRange(1, i + 1, 1, 1).shiftColumnGroupDepth(1);
      } else if (c.h === 'Invoice Status') {                  // The list of choices grew.
        sheet.getRange(2, i + 1, height - 1, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(c.list, true).setAllowInvalid(false).setHelpText('Choose from the list.').build());
      }
    });
    // Sorting must move whole rows, so the filter has to reach the new columns too.
    var filter = sheet.getFilter();
    if (!schema.hidden && (!filter || filter.getRange().getLastColumn() < n)) {
      var kept = [];
      if (filter) {
        for (var i = 1; i <= filter.getRange().getLastColumn(); i++) kept.push(filter.getColumnFilterCriteria(i));
        filter.remove();
      }
      filter = sheet.getRange(1, 1, height, n).createFilter();
      kept.forEach(function (rule, i) { if (rule) filter.setColumnFilterCriteria(i + 1, rule); });
    }
  });
  ['services', 'invoices', 'payments', 'deals', 'expenses'].forEach(colorTab);
  ['invoices', 'services', 'deals'].forEach(function (key) {
    var list = rows(key), sheet = sheetFor(key);
    if (list.length) SCHEMA[key].cols.forEach(function (c, i) { if (c.f) list.forEach(function (r) { sheet.getRange(r._row, i + 1).setFormula(expand(c.f, key, r._row)); }); });
  });
  var dash = ss.getSheetByName(DASH_TAB);
  if (dash.getRange(D.tasks - D_ADDED, 2).getValue() === 'What needs to get done') dash.insertRowsAfter(16, D_ADDED);
  buildDashboard();
  SpreadsheetApp.flush();
  CACHE = {};
  props().setProperty('layout', LAYOUT);
}

// ---------- Moving the existing records ----------

function snapshot(tabs) {
  var out = {};
  tabs.forEach(function (name) {
    var s = book().getSheetByName(name);
    out[name] = s && s.getLastRow() ? s.getRange(1, 1, s.getLastRow(), s.getLastColumn()).getValues() : [];
  });
  return out;
}
function oldRows(before, tab) {
  var v = before[tab], head = v[0] || [];
  return v.slice(1).map(function (r) { var o = {}; head.forEach(function (h, i) { if (h !== '' && !(h in o)) o[h] = r[i]; }); return o; });
}

function carryOver(before) {
  before['Services & Sales'].slice(1).forEach(function (r) { if (r[11]) append('prices', { Service: r[11], 'Standard Price': r[12], Billing: r[13] }); });

  oldRows(before, 'Outreach').forEach(function (o) {
    if (!o['Business Name']) return;
    var method = { Email: 'Cold Email', Phone: 'Cold Call' }[o['Contact Method']] || o['Contact Method'];
    append('outreach', { 'Business Name': o['Business Name'], Email: o.Email, Phone: o.Phone, 'Contact Method': method, 'Date Reached Out': o['Date Reached Out'], 'Last Contact': o['Date Reached Out'], 'Next Follow-Up': o['Next Follow-Up'],
      Status: { Contacted: 'Reached Out', 'Filled Out Questionnaire': 'Questionnaire Completed' }[o.Stage] || 'To Contact' });
  });
}

function carryStages(before) {
  var ss = book(), tz = ss.getSpreadsheetTimeZone(), links = rows('submissions'), submissions = readSubmissions(), used = {};
  oldRows(before, 'Deal Flow').forEach(function (o, i) {
    if (!o['Business Name']) return;
    // The old Deal Flow showed the questionnaire on the same line, so the match is exact.
    var s = submissions[i], link = s && s.business === o['Business Name'] ? links.filter(function (l) { return l['Submission Key'] === s.key; })[0] : null;
    if (!link || used[link['Deal ID']]) {
      if (link || o.Stage || o.Notes || o['Meeting Date'] || o['Presentation Date']) flag('old-deal|' + i, 'Row ' + (i + 2) + ' of "Original Deal Flow" (' + o['Business Name'] + ') needs to be matched by hand.');
      return;
    }
    used[link['Deal ID']] = true;
    var id = link['Deal ID'], stage = OLD_STAGES[o.Stage] || o.Stage || STAGE_NAMES[0], info = stageInfo(stage), patch = {};
    if (!info) { flag('old-stage|' + i, 'The old stage "' + o.Stage + '" for ' + o['Business Name'] + ' is not in the new list.'); return; }
    if (stage !== STAGE_NAMES[0]) {
      patch = { 'Current Stage': stage, 'Furthest Step': Math.max(1, info.step), 'Next Action': info.action, 'Assigned To': info.owner, 'Due Date': '',
        'Stage History': 'Before ' + Utilities.formatDate(new Date(), tz, 'MMM d, yyyy') + ': ' + stage + (stage !== o.Stage ? ' (was "' + o.Stage + '")' : '') + ' (carried over)\n' + find('deals', id)['Stage History'] };
      logChange(o['Business Name'], id, 'Stage', o.Stage, stage + ' (carried over from the old CRM)');
    }
    if (o['Meeting Date']) patch['Meeting Date'] = o['Meeting Date'];
    if (o['Presentation Date']) patch['Presentation Date'] = o['Presentation Date'];
    if (o['One-time Value']) patch['One-Time Value'] = o['One-time Value'];
    if (o['Monthly Recurring']) patch['Monthly Value'] = o['Monthly Recurring'];
    if (o.Notes) patch.Notes = o.Notes;
    if (stage === 'Lost') patch['Next Action'] = '';
    update('deals', id, patch);
    if (info.step > 1 || stage === 'Lost') update('leads', link['Lead ID'], { 'Lead Status': 'Moved to Deal Flow', 'Next Action': '', 'Next Follow-Up': '' });
  });

  // Sales with money attached are copied for a person to confirm, never guessed at.
  before['Services & Sales'].slice(1).forEach(function (r, i) {
    if (r[0] || r[1]) flag('old-sale|' + i, 'Row ' + (i + 2) + ' of "Original Services & Sales" (' + r[0] + ', ' + r[1] + ', ' + money(r[4]) + ', collected ' + money(r[7]) + ') needs to be added with Add Service and Record Payment.');
  });
}

// ---------- Before and after ----------

function writeReport(before) {
  SpreadsheetApp.flush();
  CACHE = {};
  var ss = book(), lines = [], tz = ss.getSpreadsheetTimeZone();
  function show(v) { return v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : String(v); }
  function line(record, field, was, now, where) { lines.push([record, field, show(was), show(now), show(was) === show(now) ? 'Kept' : 'MISSING', where]); }
  var links = rows('submissions'), leads = rows('leads'), deals = rows('deals'), subs = readSubmissions();

  subs.forEach(function (s, i) {
    var link = links.filter(function (l) { return l['Submission Key'] === s.key; })[0] || {}, lead = leads.filter(function (l) { return l['Lead ID'] === link['Lead ID']; })[0] || {};
    var customer = find('customers', link['Customer ID']) || {}, held = String(lead['Full Answers']) + String(lead['Past Submissions']);
    line(s.business, 'Business name', s.business, link.Business || '', 'Leads');
    line(s.business, 'Email', lower(s.email), emailList(customer.Emails).indexOf(lower(s.email)) >= 0 ? lower(s.email) : '', 'Leads');
    if (lead.Email === s.email) { line(s.business, 'Contact name', s.name, lead['Contact Name'], 'Leads'); line(s.business, 'Phone', s.phone, lead.Phone, 'Leads'); }
    Object.keys(s.answers).forEach(function (k) { line(s.business, 'Answer: ' + answerLabel(k), s.answers[k], held.indexOf(s.answers[k]) >= 0 ? s.answers[k] : '', 'Leads'); });
    var old = oldRows(before, 'Deal Flow')[i], deal = deals.filter(function (d) { return d['Deal ID'] === link['Deal ID']; })[0];
    if (!old || !deal) return;
    line(s.business, 'Stage', OLD_STAGES[old.Stage] || old.Stage || STAGE_NAMES[0], deal['Current Stage'], 'Deal Flow');
    line(s.business, 'Meeting date', old['Meeting Date'], deal['Meeting Date'], 'Deal Flow');
    line(s.business, 'Presentation date', old['Presentation Date'], deal['Presentation Date'], 'Deal Flow');
    line(s.business, 'Notes', old.Notes === undefined ? '' : old.Notes, deal.Notes, 'Deal Flow');
  });
  before['Services & Sales'].slice(1).forEach(function (r) {
    if (!r[11]) return;
    var p = find('prices', r[11]) || {};
    line(r[11], 'Standard price', r[12], p['Standard Price'], 'Service Prices'); line(r[11], 'Billing', r[13], p.Billing, 'Service Prices');
  });
  var outreach = rows('outreach');
  oldRows(before, 'Outreach').forEach(function (o) {
    if (!o['Business Name']) return;
    var hit = outreach.filter(function (x) { return x['Business Name'] === o['Business Name'] && String(x.Email) === String(o.Email); })[0] || {};
    ['Business Name', 'Email', 'Phone', 'Date Reached Out', 'Next Follow-Up'].forEach(function (h) { line(o['Business Name'], h, o[h], hit[h] === undefined ? '' : hit[h], 'Outreach'); });
  });
  ORIGINALS.forEach(function (n) {
    var now = snapshot([originalName(n)])[originalName(n)];
    line(n, 'Original tab, rows with data', before[n].filter(function (r) { return r.join('') !== ''; }).length, now.filter(function (r) { return r.join('') !== ''; }).length, originalName(n));
  });

  var failed = lines.filter(function (l) { return l[4] !== 'Kept'; }).length;
  var sheet = ss.getSheetByName(REPORT_TAB) || ss.insertSheet(REPORT_TAB, ss.getSheets().length);
  sheet.clear();
  sheet.getRange(1, 1, 1, 6).setValues([['Record', 'What', 'Before', 'After', 'Result', 'Now lives in']]).setBackground(BRAND.sky).setFontWeight('bold');
  sheet.getRange(2, 1, lines.length, 6).setNumberFormat('@').setValues(lines.map(function (l) { return l.map(safe); }));
  sheet.setFrozenRows(1); sheet.setColumnWidths(1, 6, 200);
  return { checked: lines.length, failed: failed };
}
