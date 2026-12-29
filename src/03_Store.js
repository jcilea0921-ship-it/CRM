// Reading and writing records. Records are always found by their ID, never by row number,
// so sorting or filtering a tab can't mix up customers.

function book() { return SpreadsheetApp.getActiveSpreadsheet(); }
function sheetFor(key) {
  var sheet = book().getSheetByName(SCHEMA[key].tab);
  if (!sheet) throw new Error('The "' + SCHEMA[key].tab + '" tab is missing. It may have been renamed.');
  return sheet;
}
function today() { return dayOf(new Date()); }
function props() { return PropertiesService.getDocumentProperties(); }
function who() { try { return Session.getActiveUser().getEmail() || 'Someone'; } catch (err) { return 'Someone'; } }
function newId(prefix) { return prefix + '-' + Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase(); }

// Text from the website or a calendar invite must never run as a formula.
function safe(value) { return typeof value === 'string' && /^[=+\-@\t]/.test(value) ? "'" + value : value; }

function withLock(work) {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(25000)) throw new Error('The CRM is busy saving something else. Please try again in a moment.');
  try { return work(); } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}

function readRow(key, values, row) {
  var record = { _row: row };
  SCHEMA[key].cols.forEach(function (c, i) {
    var v = values[i];
    if ((c.t === 'date' || c.t === 'datetime') && typeof v === 'number') v = serialToDate(v);
    record[c.h] = v === undefined ? '' : v;
  });
  return record;
}
function serialToDate(n) { return new Date(1899, 11, 30 + Math.floor(n), 0, 0, Math.round((n % 1) * 86400)); }

// Tabs already read in this run. Any write clears what could have changed, formulas included.
var CACHE = {};
function changed(key) {
  [key, 'deals', 'services', 'invoices'].forEach(function (k) { delete CACHE[k]; });
}

function rows(key) {
  if (!CACHE[key]) CACHE[key] = readRows(key);
  return CACHE[key].map(function (r) { return Object.assign({}, r); });
}
function readRows(key) {
  var schema = SCHEMA[key], sheet = sheetFor(key), last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, schema.cols.length).getValues()
    .map(function (v, i) { return readRow(key, v, i + 2); })
    .filter(function (r) { return r[schema.need] !== '' || r[schema.id] !== ''; });
}
function find(key, id) { return rows(key).filter(function (r) { return r[SCHEMA[key].id] === id; })[0] || null; }
function readDb() {
  var db = {};
  ['leads', 'deals', 'services', 'invoices', 'outreach', 'customers', 'meetings'].forEach(function (k) { db[k] = rows(k); });
  return db;
}

function fillFormulas(key, row) {
  var sheet = sheetFor(key);
  SCHEMA[key].cols.forEach(function (c, i) { if (c.f) sheet.getRange(row, i + 1).setFormula(expand(c.f, key, row)); });
  changed(key);
}

function append(key, record) { return appendAll(key, [record])[0]; }

// One write for all the rows: Google stops an edit's script after 30 seconds.
function appendAll(key, records) {
  if (!records.length) return records;
  var schema = SCHEMA[key], sheet = sheetFor(key), existing = rows(key);
  var first = existing.length ? existing[existing.length - 1]._row + 1 : 2, last = first + records.length - 1;
  if (last > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), Math.max(200, last - sheet.getMaxRows()));
  sheet.getRange(first, 1, records.length, schema.cols.length).setValues(records.map(function (record, i) {
    if (schema.prefix && !record[schema.id]) record[schema.id] = newId(schema.prefix);
    record._row = first + i;
    return schema.cols.map(function (c) {
      if (c.f) return expand(c.f, key, record._row);
      var v = record[c.h];
      return v === undefined || v === null ? '' : safe(v);
    });
  }));
  changed(key);
  return records;
}

function update(key, id, patch) {
  var record = updateAll(key, [[id, patch]])[0];
  if (!record) throw new Error('That record could not be found on ' + SCHEMA[key].tab + '.');
  return record;
}

// changes: [[id, { Header: value }], ...]
function updateAll(key, changes) {
  var sheet = sheetFor(key), byId = {}, wrote = false;
  rows(key).forEach(function (r) { byId[r[SCHEMA[key].id]] = r; });
  var out = changes.map(function (c) {
    var record = byId[c[0]], patch = c[1];
    if (record) Object.keys(patch).forEach(function (h) {
      if (record[h] === patch[h] || (record[h] instanceof Date && patch[h] instanceof Date && +record[h] === +patch[h])) return;
      sheet.getRange(record._row, colIndex(key, h)).setValue(patch[h] === null ? '' : safe(patch[h]));
      record[h] = patch[h];
      wrote = true;
    });
    return record;
  });
  if (wrote) changed(key);
  return out;
}

function logChange(record, id, field, from, to) { append('log', logEntry(record, id, field, from, to)); }
function logEntry(record, id, field, from, to) {
  return { When: new Date(), Who: who(), Record: record, 'Record ID': id, Field: field, From: String(from == null ? '' : from), To: String(to == null ? '' : to), 'Log ID': newId('A') };
}
function flag(id, message) {
  if (!find('review', id)) append('review', { 'What to Check': message, Found: new Date(), Done: false, 'Review ID': id });
}
// A question that still needs an answer comes back, even if its Done box was checked by mistake.
function ask(id, message) {
  var r = find('review', id);
  if (!r) flag(id, message); else if (r.Done === true) update('review', id, { Done: false, 'What to Check': message });
}
function settled(id) { var r = find('review', id); if (r && r.Done !== true) update('review', id, { Done: true }); }
