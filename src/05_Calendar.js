// Google Calendar. Uses the calendar of whoever set up the CRM (stored in the spreadsheet, not here).

function calendarId() { return props().getProperty('calendarId') || 'primary'; }

// Reads only what changed since last time. If Google says the bookmark is too old, reads everything again.
function syncCalendar() {
  var token = props().getProperty('calendarToken'), page, result, events = [];
  try {
    do {
      var options = { singleEvents: true, showDeleted: true, maxResults: 250, pageToken: page };
      if (token) options.syncToken = token; else options.timeMin = addDays(today(), -30).toISOString();
      result = Calendar.Events.list(calendarId(), options);
      events = events.concat(result.items || []);
      page = result.nextPageToken;
    } while (page);
  } catch (err) {
    if (token && /410|sync token|full sync/i.test(String(err))) { props().deleteProperty('calendarToken'); return syncCalendar(); }
    props().setProperty('calendarError', String(err.message || err).slice(0, 300));
    throw err;
  }
  // The bookmark moves only after every event is saved, so a failure part-way is retried.
  events.forEach(applyEvent);
  if (result.nextSyncToken) props().setProperty('calendarToken', result.nextSyncToken);
  props().setProperty('calendarSynced', new Date().toISOString()).deleteProperty('calendarError');
  return events.length;
}

function eventTime(t) { return !t ? null : t.dateTime ? new Date(t.dateTime) : t.date ? new Date(t.date + 'T00:00:00') : null; }
function eventLink(ev) {
  if (ev.hangoutLink) return ev.hangoutLink;
  var points = (ev.conferenceData && ev.conferenceData.entryPoints || []).filter(function (p) { return p.entryPointType === 'video'; });
  if (points.length) return points[0].uri;
  var m = /https:\/\/[^\s<>"]*(zoom\.us|teams\.microsoft\.com|meet\.google\.com)[^\s<>"]*/.exec((ev.location || '') + ' ' + (ev.description || ''));
  return m ? m[0] : '';
}
function clock(d) { return Utilities.formatDate(d, book().getSpreadsheetTimeZone(), 'h:mm a'); }

function applyEvent(ev) {
  var saved = find('meetings', ev.id);
  if (ev.status === 'cancelled') { if (saved) cancelMeeting(saved); return; }
  var start = eventTime(ev.start), end = eventTime(ev.end);
  if (!start) return;
  var match = matchEvent(ev, { meetings: saved ? [saved] : [], customers: rows('customers') });
  if (!match) return;
  if (match.review) {
    if (start >= today()) flag('event|' + ev.id, 'Meeting "' + (ev.summary || 'Untitled') + '" on ' + Utilities.formatDate(start, book().getSpreadsheetTimeZone(), 'MMM d, h:mm a') + ': ' + match.review + '. Add their email to the invite to connect it.');
    return;
  }
  var customer = find('customers', match.customerId);
  if (!customer) return;
  var deals = rows('deals').filter(function (d) { return d['Customer ID'] === match.customerId; });
  var deal = deals.filter(function (d) { return d['Deal ID'] === match.dealId; })[0] || deals.filter(function (d) { return Number(d.Open) !== 0; })[0] || deals[deals.length - 1];
  var tag = ev.extendedProperties && ev.extendedProperties.private || {};
  var type = tag.crmType || meetingType(ev.summary) || (!deal || Number(deal['Furthest Step']) < STAGE.MET ? 'Discovery call' : Number(deal['Furthest Step']) >= STAGE.WON ? 'Client check-in' : 'Follow-up meeting');
  var record = { 'Event ID': ev.id, Business: customer.Business, Title: ev.summary || '', 'Meeting Type': type, Start: start, End: end || start,
    'Assigned To': type === 'Technical meeting' || type === 'Implementation meeting' ? 'Jake' : 'Joe', 'Meeting Link': eventLink(ev), Status: 'Scheduled',
    Attendees: (ev.attendees || []).map(function (a) { return a.email; }).join(', '), 'Customer ID': match.customerId, 'Deal ID': deal ? deal['Deal ID'] : '', Updated: new Date() };

  var moved = saved && +saved.Start !== +start;
  if (saved) {
    if (moved) record.History = 'Moved from ' + Utilities.formatDate(saved.Start, book().getSpreadsheetTimeZone(), 'MMM d, h:mm a') + (saved.History ? '\n' + saved.History : '');
    update('meetings', ev.id, record);
  } else append('meetings', record);
  if (!deal || (saved && !moved && saved.Status === 'Scheduled')) return;

  if (type === 'Discovery call') update('deals', deal['Deal ID'], { 'Meeting Date': dayOf(start), 'Meeting Time': clock(start) });
  if (type === 'Presentation') update('deals', deal['Deal ID'], { 'Presentation Date': dayOf(start), 'Presentation Time': clock(start) });
  if (start < new Date()) return;                          // A meeting in the past never moves a deal forward.
  var step = type === 'Discovery call' ? STAGE.MEETING : type === 'Presentation' ? STAGE.PRESENTATION : 0, now = stageInfo(deal['Current Stage']);
  if (step && now && now.step && now.step < step) setStage(deal['Deal ID'], STAGE_NAMES[step - 1]);
  else if (/^Reschedule the canceled/.test(deal['Next Action'])) update('deals', deal['Deal ID'], { 'Next Action': now.action, 'Due Date': '' });
  rows('outreach').forEach(function (o) { if (o['Customer ID'] === match.customerId && o.Status !== 'Do Not Contact') update('outreach', o['Outreach ID'], { Status: 'Meeting Booked' }); });
}

// The meeting stays in the history. The deal is never marked lost because of a cancellation.
function cancelMeeting(m) {
  if (m.Status === 'Canceled') return;
  update('meetings', m['Event ID'], { Status: 'Canceled', Updated: new Date() });
  var deal = m['Deal ID'] && find('deals', m['Deal ID']);
  if (!deal || !(m.Start > new Date())) return;
  var patch = {}, field = m['Meeting Type'] === 'Presentation' ? 'Presentation' : m['Meeting Type'] === 'Discovery call' ? 'Meeting' : '';
  if (field && dayOf(deal[field + ' Date']) && +dayOf(deal[field + ' Date']) === +dayOf(m.Start)) { patch[field + ' Date'] = ''; patch[field + ' Time'] = ''; }
  if (Number(deal.Open) !== 0) { patch['Next Action'] = 'Reschedule the canceled ' + lower(m['Meeting Type']); patch['Due Date'] = today(); }
  update('deals', deal['Deal ID'], patch);
  logChange(m.Business, m['Event ID'], 'Meeting', 'Scheduled', 'Canceled');
}

// Called only after the person has seen the preview and pressed the button.
function createMeeting(form) {
  var customer = find('customers', form.customer), start = new Date(form.date + 'T' + form.time + ':00'), minutes = Number(form.minutes) || 30;
  if (!customer) throw new Error('Choose a business.');
  if (isNaN(start) || start < new Date()) throw new Error('Choose a date and time in the future.');
  var guests = emailList(form.guests);
  if (customer['Do Not Contact'] === true && guests.length) throw new Error(customer.Business + ' is marked Do Not Contact, so guests can’t be invited.');
  var deal = rows('deals').filter(function (d) { return d['Customer ID'] === form.customer && Number(d.Open) !== 0; })[0];
  var event = {
    id: 'crm' + String(form.nonce).toLowerCase().replace(/[^0-9a-v]/g, ''),      // Pressing the button twice reuses the same event.
    summary: form.type + ': ' + customer.Business + ' and Metivus', description: form.notes || '',
    start: { dateTime: start.toISOString(), timeZone: 'America/New_York' }, end: { dateTime: new Date(+start + minutes * 60000).toISOString(), timeZone: 'America/New_York' },
    attendees: guests.map(function (g) { return { email: g }; }),
    extendedProperties: { private: { crmCustomer: form.customer, crmDeal: deal ? deal['Deal ID'] : '', crmType: form.type } },
    conferenceData: { createRequest: { requestId: String(form.nonce), conferenceSolutionKey: { type: 'hangoutsMeet' } } }
  };
  try {
    event = Calendar.Events.insert(event, calendarId(), { conferenceDataVersion: 1, sendUpdates: form.invite ? 'all' : 'none' });
  } catch (err) {
    if (!/409|already exists/i.test(String(err))) throw err;
    event = Calendar.Events.get(calendarId(), event.id);
  }
  applyEvent(event);
  return event;
}
