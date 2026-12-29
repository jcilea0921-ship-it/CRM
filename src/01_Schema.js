// Every tab, column, dropdown and formula in the CRM is defined here.
//
// Formula shorthand:  [Header]        the cell in this row, under that header
//                     {tab.Header}    that whole column on another tab
// Column options:     w width, t type, list dropdown, detail collapsed by default,
//                     f formula (filled in when the row gets its ID), auto filled in by the script,
//                     added since the first release: always at the end, so older sheets can be upgraded

var FOUNDERS = ['Joe', 'Jake'];

var BRAND = {
  ink: '#1b1b19', muted: '#5f5e5a', paper: '#fbfaf7', white: '#ffffff', line: '#e4e2db',
  indigo: '#4a4e83', dusk: '#3b3f6e', sky: '#e9e9f5', sun: '#f8bca8', blush: '#fdeee7',
  display: 'Newsreader', body: 'Inter'
};

// Status colors carry meaning only: done, scheduled, waiting, in progress, urgent, inactive.
var TONES = {
  green: ['#e0f0e3', '#1f5b2e'], blue: ['#dfeaf8', '#1d4b80'], yellow: ['#fdf3cf', '#6b5200'],
  orange: ['#fde6d2', '#83400c'], red: ['#fadcd9', '#97231a'], purple: ['#ebe1f5', '#5b2a86'], gray: ['#ebebe8', '#55544f']
};

var STAGES = [
  // name, suggested next step, who usually does it, color
  ['Filled Out Questionnaire', 'Review answers and contact the lead', 'Joe', 'yellow'],
  ['Reached Out', 'Follow up', 'Joe', 'yellow'],
  ['Meeting Scheduled', 'Get ready for the meeting', 'Joe', 'blue'],
  ['Discovery Meeting Completed', 'Review notes and list opportunities', 'Joe', 'orange'],
  ['Research Phase', 'Evaluate technical solutions', 'Jake', 'orange'],
  ['Building Presentation', 'Prepare the presentation', 'Joe', 'orange'],
  ['Presentation Scheduled', 'Get ready to present', 'Joe', 'blue'],
  ['Presentation Completed', 'Follow up and prepare the proposal', 'Joe', 'orange'],
  ['Waiting for Decision', 'Follow up on their decision', 'Joe', 'yellow'],
  ['Proposal Sent', 'Check whether they have replied', 'Joe', 'yellow'],
  ['Paperwork Phase', 'Get the contract signed', 'Joe', 'yellow'],
  ['Deal Won', 'Kick off the project', 'Joe', 'green'],
  ['In Development', 'Build the solution', 'Jake', 'orange'],
  ['Delivered', 'Confirm delivery and final payment', 'Joe', 'green'],
  ['Lost', '', 'Joe', 'gray'],
  ['On Hold', 'Review whether to restart', 'Joe', 'gray']
];
var STAGE_NAMES = STAGES.map(function (s) { return s[0]; });
var STAGE = { MEETING: 3, MET: 4, PRESENTATION: 7, PRESENTED: 8, WON: 12, BUILDING: 13, DELIVERED: 14 };

// Stage names used before the redesign.
var OLD_STAGES = {
  'Emailed to Schedule Meeting': 'Reached Out', 'Met With': 'Discovery Meeting Completed',
  'Presentation': 'Presentation Scheduled', 'Waiting': 'Waiting for Decision'
};

var LEAD_STATUS = [['New Lead', 'yellow'], ['Questionnaire Completed', 'yellow'], ['Reached Out', 'yellow'],
  ['Responded', 'orange'], ['Meeting Scheduled', 'blue'], ['Follow Up Later', 'yellow'],
  ['Moved to Deal Flow', 'green'], ['Not Interested', 'gray'], ['Inactive', 'gray']];
var LEAD_CLOSED = ['Moved to Deal Flow', 'Not Interested', 'Inactive'];
var SOURCES = ['Website', 'Manual Entry', 'Referral', 'Cold Email', 'Cold Call', 'LinkedIn', 'Instagram',
  'Networking', 'Existing Relationship', 'Other'];
var PROJECT_STATUS = [
  ['Not Started', 'gray', 'Plan the work'], ['Researching', 'orange', 'Research the solution'],
  ['In Development', 'orange', 'Build the solution'], ['Testing', 'orange', 'Test before delivery'],
  ['Waiting on Client', 'yellow', 'Get what we need from the client'], ['Revisions', 'orange', 'Make the requested changes'],
  ['Ready to Deliver', 'blue', 'Deliver to the client'], ['Delivered', 'green', 'Confirm the client is happy'],
  ['Ongoing Support', 'green', 'Check in and maintain'], ['Completed', 'green', ''], ['On Hold', 'gray', '']];
var PROJECT_DONE = ['Completed', 'On Hold'];
// Finalized: ready in Stripe but not emailed. Auto-Charged: Stripe takes the payment itself.
// Scheduled: a future monthly payment that Stripe will bill.
var INVOICE_STATUS = [['Needs Invoice', 'yellow'], ['Drafted', 'gray'], ['Sent', 'blue'], ['Canceled', 'gray'], ['Void', 'gray'],
  ['Finalized', 'blue'], ['Auto-Charged', 'blue'], ['Scheduled', 'gray'], ['Uncollectible', 'gray']];
var OWED_STATUS = ['Sent', 'Finalized', 'Auto-Charged'];
var PAYMENT_STATUS = [['Not Invoiced', 'gray'], ['Draft', 'gray'], ['Unpaid', 'blue'], ['Deposit Received', 'yellow'], ['Partially Paid', 'yellow'],
  ['Paid in Full', 'green'], ['Overdue', 'red'], ['Payment Failed', 'orange'], ['Processing', 'blue'], ['Refunded', 'purple'], ['Partially Refunded', 'purple'],
  ['Disputed', 'red'], ['Dispute Lost', 'red'], ['Credited', 'gray'], ['Uncollectible', 'gray'],
  ['Waiting for Payment', 'yellow'], ['Invoice to Send', 'yellow'], ['Up to Date', 'green']];
var METHODS = ['Cash', 'Check', 'Zelle', 'Venmo', 'ACH', 'Bank Transfer', 'Credit Card', 'Stripe', 'Other'];
var CONTACT_METHODS = ['Cold Email', 'Cold Call', 'Text', 'LinkedIn', 'Instagram', 'Referral', 'In Person', 'Other'];
var OUTREACH_STATUS = [['To Contact', 'yellow'], ['Reached Out', 'yellow'], ['Follow-Up 1', 'yellow'], ['Follow-Up 2', 'yellow'],
  ['Responded', 'orange'], ['Questionnaire Sent', 'yellow'], ['Questionnaire Completed', 'green'], ['Meeting Booked', 'blue'],
  ['Not Interested', 'gray'], ['Do Not Contact', 'gray']];
var OUTREACH_CLOSED = ['Questionnaire Completed', 'Meeting Booked', 'Not Interested', 'Do Not Contact'];
var MEETING_TYPES = ['Discovery call', 'Follow-up meeting', 'Presentation', 'Technical meeting', 'Implementation meeting', 'Client check-in'];
var EXPENSE_TYPES = ['Software', 'Hosting', 'API costs', 'AI usage', 'Domains', 'Contractor', 'Operating expense', 'Other'];

function names(pairs) { return pairs.map(function (p) { return p[0]; }); }

var SCHEMA = {
  leads: { tab: 'Leads', id: 'Lead ID', prefix: 'L', need: 'Business Name', frozen: 2, cols: [
    { h: 'Date Added', t: 'date', w: 110 },
    { h: 'Business Name', w: 210 },
    { h: 'Contact Name', w: 160 },
    { h: 'Source', list: SOURCES, w: 130 },
    { h: 'Lead Status', list: names(LEAD_STATUS), tones: LEAD_STATUS, w: 190 },
    { h: 'Assigned To', list: FOUNDERS, w: 100 },
    { h: 'Next Action', w: 250 },
    { h: 'Next Follow-Up', t: 'date', w: 125 },
    { h: 'View Details', auto: true, w: 130 },
    { h: 'Email', detail: true, w: 220 }, { h: 'Phone', detail: true, w: 130 },
    { h: 'Website', detail: true, w: 200 }, { h: 'Industry', detail: true, w: 140 },
    { h: 'Employees', detail: true, w: 100 }, { h: 'Location', detail: true, w: 140 },
    { h: 'Current Software', detail: true, w: 220 }, { h: 'Challenges', detail: true, w: 220 },
    { h: 'Wants to Improve', detail: true, w: 220 }, { h: 'AI Experience', detail: true, w: 200 },
    { h: 'Full Answers', detail: true, auto: true, w: 260 }, { h: 'Past Submissions', detail: true, auto: true, w: 220 },
    { h: 'Last Contact', t: 'date', detail: true, w: 110 }, { h: 'Notes', detail: true, w: 280 },
    { h: 'Customer ID', detail: true, auto: true, w: 110 }, { h: 'Lead ID', detail: true, auto: true, w: 110 }] },

  deals: { tab: 'Deal Flow', id: 'Deal ID', prefix: 'D', need: 'Business', frozen: 1, cols: [
    { h: 'Business', w: 210 }, { h: 'Contact', w: 150 },
    { h: 'Current Stage', list: STAGE_NAMES, tones: STAGES.map(function (s) { return [s[0], s[3]]; }), w: 210 },
    { h: 'Next Action', w: 260 }, { h: 'Assigned To', list: FOUNDERS, w: 100 }, { h: 'Due Date', t: 'date', w: 110 },
    { h: 'Next Meeting', t: 'datetime', w: 170, f: '=IF(COUNTIFS({meetings.Deal ID},[Deal ID],{meetings.Status},"Scheduled",{meetings.Start},">="&NOW())>0,MINIFS({meetings.Start},{meetings.Deal ID},[Deal ID],{meetings.Status},"Scheduled",{meetings.Start},">="&NOW()),IF(N([Meeting Date])>=TODAY(),[Meeting Date],IF(N([Presentation Date])>=TODAY(),[Presentation Date],"")))' },
    { h: 'One-Time Value', t: 'money', w: 125 }, { h: 'Monthly Value', t: 'money', w: 120 },
    { h: 'Priority', list: ['High', 'Normal', 'Low'], tones: [['High', 'red']], w: 95 },
    { h: 'Meeting Date', t: 'date', detail: true, w: 115 }, { h: 'Meeting Time', detail: true, w: 110 },
    { h: 'Presentation Date', t: 'date', detail: true, w: 130 }, { h: 'Presentation Time', detail: true, w: 130 },
    { h: 'Proposed Solution', detail: true, w: 240 }, { h: 'Estimated Development Time', detail: true, w: 190 },
    { h: 'Proposal Link', detail: true, w: 160 }, { h: 'Contract Link', detail: true, w: 160 },
    { h: 'Last Interaction', t: 'date', detail: true, w: 120 }, { h: 'Notes', detail: true, w: 280 },
    { h: 'Stage History', detail: true, auto: true, w: 260 },
    { h: 'Payment Status', detail: true, tones: PAYMENT_STATUS, w: 160, f: '=IF(COUNTIFS({services.Deal ID},[Deal ID])=0,"",IF(SUMIFS({invoices.Owed Now},{invoices.Deal ID},[Deal ID])>0,"Waiting for Payment",IF(SUMIFS({invoices.To Send},{invoices.Deal ID},[Deal ID])>0,"Invoice to Send","Up to Date")))' },
    { h: 'Reason Lost', detail: true, w: 180 }, { h: 'Review Date', t: 'date', detail: true, w: 110 },
    { h: 'Source', list: SOURCES, detail: true, w: 120 },
    { h: 'Furthest Step', t: 'number', detail: true, auto: true, w: 100 },
    { h: 'Open', t: 'number', detail: true, w: 60, f: '=IF(OR([Current Stage]="Deal Won",[Current Stage]="In Development",[Current Stage]="Delivered",[Current Stage]="Lost"),0,1)' },
    { h: 'Customer ID', detail: true, auto: true, w: 110 }, { h: 'Deal ID', detail: true, auto: true, w: 110 }] },

  services: { tab: 'Clients & Services', id: 'Service ID', prefix: 'S', need: 'Business', frozen: 1, cols: [
    { h: 'Business', w: 210 }, { h: 'Service Purchased', range: 'prices.Service', w: 190 },
    { h: 'Project Status', list: names(PROJECT_STATUS), tones: PROJECT_STATUS, w: 160 },
    { h: 'Assigned To', list: FOUNDERS, w: 100 }, { h: 'Start Date', t: 'date', w: 110 }, { h: 'Delivery Deadline', t: 'date', w: 130 },
    { h: 'One-Time Price', t: 'money', w: 125 }, { h: 'Monthly Price', t: 'money', w: 120 },
    { h: 'Payment Status', tones: PAYMENT_STATUS, w: 160, f: '=IF(COUNTIFS({invoices.Service ID},[Service ID],{invoices.Payment Status},"Overdue")>0,"Overdue",IF(SUMIFS({invoices.Owed Now},{invoices.Service ID},[Service ID])>0,"Waiting for Payment",IF(SUMIFS({invoices.To Send},{invoices.Service ID},[Service ID])>0,"Invoice to Send",IF(AND([Collected]>0,[Still to Collect]=0),"Paid in Full",IF([Collected]>0,"Up to Date","Not Invoiced")))))' },
    { h: 'Next Action', w: 240 },
    { h: 'Months', t: 'number', detail: true, w: 80, note: 'How many monthly payments. Leave blank for an ongoing subscription.' },
    { h: 'Monthly Start', t: 'date', detail: true, w: 115, note: 'Date of the first monthly payment.' },
    { h: 'Billing', list: ['Monthly', 'Yearly'], detail: true, w: 95 },
    { h: 'Service End Date', t: 'date', detail: true, w: 130, note: 'Only for an ongoing service that has been stopped.' },
    { h: 'Billing Ends', t: 'date', detail: true, w: 110, f: '=IF(AND(N([Months])>0,N([Monthly Start])>0),IF(N([Service End Date])>0,MIN([Service End Date],EDATE([Monthly Start],[Months])),EDATE([Monthly Start],[Months])),IF(N([Service End Date])>0,[Service End Date],""))' },
    { h: 'Next Billing Date', t: 'date', detail: true, w: 130, f: '=IF(N([Next Stripe Charge])>0,[Next Stripe Charge],IF(COUNTIFS({invoices.Service ID},[Service ID],{invoices.Type},"Recurring",{invoices.Invoice Status},"Needs Invoice")>0,MINIFS({invoices.Due Date},{invoices.Service ID},[Service ID],{invoices.Type},"Recurring",{invoices.Invoice Status},"Needs Invoice"),""))' },
    { h: 'Final Billing Date', t: 'date', detail: true, w: 130, f: '=IF(AND(N([Months])>0,N([Monthly Start])>0),EDATE([Monthly Start],[Months]-1),"")' },
    { h: 'Total Contract Value', t: 'money', detail: true, w: 140, f: '=N([One-Time Price])+N([Monthly Price])*N([Months])' },
    { h: 'Collected', t: 'money', detail: true, w: 110, f: '=SUMIFS({payments.Net Amount},{payments.Service ID},[Service ID])' },
    { h: 'Still to Collect', t: 'money', detail: true, w: 120, f: '=MAX(0,ROUND([Total Contract Value]-[Collected],2))' },
    { h: 'Monthly Now', t: 'money', detail: true, w: 110, f: '=IF(AND(N([Monthly Price])>0,N([Monthly Start])>0,N([Monthly Start])<=TODAY(),OR([Billing Ends]="",N([Billing Ends])>TODAY())),[Monthly Price],0)' },
    { h: 'Scope of Work', detail: true, w: 260 }, { h: 'Deliverables', detail: true, w: 220 },
    { h: 'Technology Used', detail: true, w: 180 }, { h: 'Milestones', detail: true, w: 220 },
    { h: 'Contract Link', detail: true, w: 160 }, { h: 'Drive Folder', detail: true, w: 160 },
    { h: 'Support Needs', detail: true, w: 200 }, { h: 'Maintenance Agreement', detail: true, w: 200 },
    { h: 'Renewal Date', t: 'date', detail: true, w: 115 }, { h: 'Notes', detail: true, w: 260 },
    { h: 'Active', t: 'number', detail: true, w: 65, f: '=IF(OR([Project Status]="Completed",[Project Status]="On Hold",[Project Status]="Delivered"),IF([Monthly Now]>0,1,0),1)' },
    { h: 'Client Share', t: 'number', detail: true, w: 95, f: '=IF([Active]=1,1/COUNTIFS({services.Customer ID},[Customer ID],{services.Active},1),0)' },
    { h: 'Customer ID', detail: true, auto: true, w: 110 }, { h: 'Deal ID', detail: true, auto: true, w: 110 },
    { h: 'Service ID', detail: true, auto: true, w: 110 },
    { h: 'Stripe Subscription ID', detail: true, auto: true, added: true, w: 160 },
    { h: 'Stripe Billing', detail: true, auto: true, added: true, w: 170 },
    { h: 'Next Stripe Charge', t: 'date', detail: true, auto: true, added: true, w: 140 },
    { h: 'Created From', detail: true, auto: true, added: true, w: 110 }] },

  invoices: { tab: 'Invoices', id: 'Invoice Number', need: 'Business', frozen: 2, cols: [
    { h: 'Invoice Number', auto: true, w: 130 }, { h: 'Business', w: 200 }, { h: 'Description', w: 240 },
    { h: 'Invoice Amount', t: 'money', w: 125 }, { h: 'Sent?', t: 'check', w: 65 }, { h: 'Date Sent', t: 'date', w: 110 },
    { h: 'Due Date', t: 'date', w: 110 },
    { h: 'Amount Received', t: 'money', w: 135, f: '=SUMIFS({payments.Amount},{payments.Invoice Number},[Invoice Number],{payments.Type},"Payment")+SUMIFS({payments.Amount},{payments.Invoice Number},[Invoice Number],{payments.Type},"Deposit")' },
    { h: 'Remaining Balance', t: 'money', w: 140, f: '=IF(OR([Invoice Status]="Canceled",[Invoice Status]="Void"),0,MAX(0,ROUND(N([Invoice Amount])-N([Credits])-[Amount Received],2)))' },
    { h: 'Payment Status', tones: PAYMENT_STATUS, w: 160, f: '=IF(OR([Payment Problem]="Disputed",[Payment Problem]="Dispute Lost"),[Payment Problem],IF(AND([Refunds]>0,[Refunds]>=[Amount Received]),"Refunded",IF([Refunds]>0,"Partially Refunded",IF(OR([Invoice Status]="Canceled",[Invoice Status]="Void"),"",IF([Invoice Status]="Uncollectible","Uncollectible",IF(AND([Amount Received]>0,[Remaining Balance]=0),"Paid in Full",IF(AND(N([Credits])>0,[Remaining Balance]=0),"Credited",IF([Payment Problem]<>"",[Payment Problem],IF(AND([Owed Now]>0,N([Due Date])>0,N([Due Date])<TODAY()),"Overdue",IF([Amount Received]>0,IF(SUMIFS({payments.Amount},{payments.Invoice Number},[Invoice Number],{payments.Type},"Payment")=0,"Deposit Received","Partially Paid"),IF([Owed Now]>0,"Unpaid",IF([Invoice Status]="Drafted","Draft","Not Invoiced"))))))))))))' },
    { h: 'Date Paid', t: 'date', w: 110, f: '=IF([Payment Status]="Paid in Full",MAXIFS({payments.Date},{payments.Invoice Number},[Invoice Number]),"")' },
    { h: 'Invoice Link', w: 150 },
    { h: 'Add Payment', t: 'money', detail: true, w: 115, note: 'Quick entry, handy on a phone. Type the amount here, then pick Paid By. The payment is saved and this clears itself.' },
    { h: 'Paid By', list: METHODS, detail: true, w: 115 },
    { h: 'Invoice Status', list: names(INVOICE_STATUS), tones: INVOICE_STATUS, detail: true, w: 135 },
    { h: 'Type', list: ['One-time', 'Deposit', 'Recurring', 'Other'], detail: true, w: 105 }, { h: 'Billing Period', detail: true, w: 115 },
    { h: 'Credits', t: 'money', detail: true, w: 95 },
    { h: 'Refunds', t: 'money', detail: true, w: 95, f: '=SUMIFS({payments.Amount},{payments.Invoice Number},[Invoice Number],{payments.Type},"Refund")' },
    { h: 'Receipt Link', detail: true, w: 140 }, { h: 'Notes', detail: true, w: 240 },
    { h: 'To Send', t: 'number', detail: true, w: 75, f: '=IF(AND(OR([Invoice Status]="Needs Invoice",[Invoice Status]="Drafted",AND([Invoice Status]="Finalized",[Stripe Subscription ID]="")),[Remaining Balance]>0,OR([Due Date]="",N([Due Date])<=TODAY()+7)),1,0)' },
    { h: 'Customer ID', detail: true, auto: true, w: 110 }, { h: 'Service ID', detail: true, auto: true, w: 110 },
    { h: 'Deal ID', detail: true, auto: true, w: 110 }, { h: 'Schedule Key', detail: true, auto: true, w: 120 },
    { h: 'Stripe Customer ID', detail: true, auto: true, w: 140 }, { h: 'Stripe Invoice ID', detail: true, auto: true, w: 140 },
    { h: 'Stripe Subscription ID', detail: true, auto: true, w: 160 },
    { h: 'Owed Now', t: 'money', detail: true, added: true, w: 105, f: '=IF(OR([Invoice Status]="Sent",[Invoice Status]="Finalized",[Invoice Status]="Auto-Charged"),[Remaining Balance],0)' },
    { h: 'Payment Problem', detail: true, auto: true, added: true, w: 135 },
    { h: 'Last Resent', t: 'date', detail: true, auto: true, added: true, w: 110 },
    { h: 'Subtotal', t: 'money', detail: true, auto: true, added: true, w: 105 }, { h: 'Discounts', t: 'money', detail: true, auto: true, added: true, w: 105 },
    { h: 'Tax', t: 'money', detail: true, auto: true, added: true, w: 95 },
    { h: 'Processing Fees', t: 'money', detail: true, added: true, w: 125, f: '=SUMIFS({payments.Processing Fee},{payments.Invoice Number},[Invoice Number])' },
    { h: 'Line Items', detail: true, auto: true, added: true, w: 260 }, { h: 'PDF Link', detail: true, auto: true, added: true, w: 140 }] },

  outreach: { tab: 'Outreach', id: 'Outreach ID', prefix: 'O', need: 'Business Name', frozen: 1, cols: [
    { h: 'Business Name', w: 210 }, { h: 'Contact Name', w: 150 }, { h: 'Email', w: 220 }, { h: 'Phone', w: 130 },
    { h: 'Contact Method', list: CONTACT_METHODS, w: 130 }, { h: 'Date Reached Out', t: 'date', w: 130 },
    { h: 'Last Contact', t: 'date', w: 110 }, { h: 'Next Follow-Up', t: 'date', w: 125 },
    { h: 'Status', list: names(OUTREACH_STATUS), tones: OUTREACH_STATUS, w: 190 }, { h: 'Notes', w: 280 },
    { h: 'Customer ID', detail: true, auto: true, w: 110 }, { h: 'Outreach ID', detail: true, auto: true, w: 110 }] },

  // Helper tabs, hidden from everyday use.
  payments: { tab: 'Payment History', id: 'Payment ID', prefix: 'P', need: 'Invoice Number', hidden: true, locked: true, cols: [
    { h: 'Payment ID', w: 110 }, { h: 'Invoice Number', w: 130 }, { h: 'Business', w: 200 }, { h: 'Date', t: 'date', w: 110 },
    { h: 'Type', w: 90 }, { h: 'Amount', t: 'money', w: 110 }, { h: 'Net Amount', t: 'money', w: 110 }, { h: 'Method', w: 110 },
    { h: 'Notes', w: 220 }, { h: 'Service', w: 180 }, { h: 'Customer ID', w: 110 }, { h: 'Service ID', w: 110 }, { h: 'Deal ID', w: 110 },
    { h: 'External ID', w: 160 }, { h: 'Processing Fee', t: 'money', w: 120 }, { h: 'Recorded', t: 'datetime', w: 160 }, { h: 'Recorded By', w: 180 },
    { h: 'Fee Status', added: true, w: 100 }, { h: 'Available On', t: 'date', added: true, w: 110 }, { h: 'Paid At', t: 'datetime', added: true, w: 170 }, { h: 'Stripe Reference', added: true, w: 180 }] },
  expenses: { tab: 'Expenses', id: 'Expense ID', prefix: 'E', need: 'Vendor', hidden: true, cols: [
    { h: 'Vendor', w: 190 }, { h: 'Description', w: 240 }, { h: 'Category', list: EXPENSE_TYPES, w: 150 },
    { h: 'Bill Received', t: 'date', w: 115 }, { h: 'Amount Owed', t: 'money', w: 115 }, { h: 'Due Date', t: 'date', w: 110 },
    { h: 'Amount Paid', t: 'money', w: 115 }, { h: 'Date Paid', t: 'date', w: 110 },
    { h: 'Status', w: 120, tones: PAYMENT_STATUS, f: '=IF(AND(N([Amount Owed])>0,N([Amount Paid])>=N([Amount Owed])),"Paid in Full",IF(AND(N([Due Date])>0,N([Due Date])<TODAY()),"Overdue",IF(N([Amount Paid])>0,"Partially Paid","Unpaid")))' },
    { h: 'Still Owed', t: 'money', w: 110, f: '=MAX(0,ROUND(N([Amount Owed])-N([Amount Paid]),2))' },
    { h: 'Repeats', list: ['No', 'Monthly', 'Yearly'], w: 95 }, { h: 'Receipt Link', w: 150 }, { h: 'Notes', w: 240 }, { h: 'Repeat Key', auto: true, w: 130 }, { h: 'Expense ID', auto: true, w: 110 }] },
  meetings: { tab: 'Meetings', id: 'Event ID', need: 'Event ID', hidden: true, locked: true, cols: [
    { h: 'Event ID', w: 180 }, { h: 'Business', w: 200 }, { h: 'Title', w: 240 }, { h: 'Meeting Type', w: 160 },
    { h: 'Start', t: 'datetime', w: 170 }, { h: 'End', t: 'datetime', w: 170 }, { h: 'Assigned To', w: 100 }, { h: 'Meeting Link', w: 240 },
    { h: 'Status', w: 110 }, { h: 'Attendees', w: 260 }, { h: 'Customer ID', w: 110 }, { h: 'Deal ID', w: 110 }, { h: 'History', w: 260 }, { h: 'Updated', t: 'datetime', w: 170 }] },
  customers: { tab: 'Customers', id: 'Customer ID', prefix: 'C', need: 'Business', hidden: true, locked: true, cols: [
    { h: 'Customer ID', w: 110 }, { h: 'Business', w: 210 }, { h: 'Main Contact', w: 160 }, { h: 'Emails', w: 260 }, { h: 'Phone', w: 130 },
    { h: 'Do Not Contact', t: 'check', w: 120 }, { h: 'Added', t: 'date', w: 110 }, { h: 'Stripe Customer ID', w: 150 }, { h: 'Source', added: true, w: 110 }] },
  submissions: { tab: 'Submission Links', id: 'Submission Key', need: 'Submission Key', hidden: true, locked: true, cols: [
    { h: 'Submission Key', w: 280 }, { h: 'Received', t: 'datetime', w: 170 }, { h: 'Business', w: 200 }, { h: 'Customer ID', w: 110 }, { h: 'Lead ID', w: 110 }, { h: 'Deal ID', w: 110 }] },
  prices: { tab: 'Service Prices', id: 'Service', need: 'Service', hidden: true, cols: [
    { h: 'Service', w: 230 }, { h: 'Standard Price', t: 'money', w: 130 }, { h: 'Billing', list: ['One-time', 'Monthly', 'Yearly'], w: 110 }] },
  review: { tab: 'Needs Review', id: 'Review ID', need: 'Review ID', hidden: true, cols: [
    { h: 'What to Check', w: 420 }, { h: 'Found', t: 'datetime', w: 170 }, { h: 'Done', t: 'check', w: 70 }, { h: 'Review ID', w: 220 }] },
  // The website's backend writes columns A to D here. The CRM reads them and fills in the rest.
  stripe: { tab: 'Stripe Feed', id: 'Key', need: 'Key', hidden: true, locked: true, added: true, cols: [
    { h: 'Key', w: 230 }, { h: 'Version', t: 'number', w: 80 }, { h: 'Snapshot', w: 320 }, { h: 'Updated', w: 160 }, { h: 'Applied', t: 'number', w: 80 }, { h: 'Result', w: 320 }] },
  log: { tab: 'Activity Log', id: 'Log ID', need: 'Log ID', hidden: true, locked: true, cols: [
    { h: 'When', t: 'datetime', w: 170 }, { h: 'Who', w: 200 }, { h: 'Record', w: 200 }, { h: 'Record ID', w: 130 }, { h: 'Field', w: 150 },
    { h: 'From', w: 200 }, { h: 'To', w: 200 }, { h: 'Log ID', w: 130 }] }
};

var RAW_TAB = 'Questionnaire Leads';       // The website writes here. Keep it first and keep its name.
var DASH_TAB = 'Dashboard';
var DATA_TAB = 'Dashboard Data';
var REPORT_TAB = 'Migration Report';
var VISIBLE = ['leads', 'deals', 'services', 'invoices', 'outreach'];
var MAX_ROWS = 1000;

function columnLetter(n) {
  var s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}
function colIndex(key, header) {
  var cols = SCHEMA[key].cols;
  for (var i = 0; i < cols.length; i++) if (cols[i].h === header) return i + 1;
  throw new Error('No column "' + header + '" on ' + SCHEMA[key].tab);
}
function colRef(key, header) {
  var c = columnLetter(colIndex(key, header));
  return "'" + SCHEMA[key].tab + "'!$" + c + '$2:$' + c;
}
function expand(formula, key, row) {
  return formula
    .replace(/\{(\w+)\.([^}]+)\}/g, function (_, k, h) { return colRef(k, h); })
    .replace(/\[([^\]]+)\]/g, function (_, h) { return '$' + columnLetter(colIndex(key, h)) + row; });
}
