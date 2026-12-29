# How it works

```
Website questionnaire -> database -> "Questionnaire Leads" tab (hidden, first)
                                          |  every 5 minutes
                                          v
         Submission Links -> Customers -> Leads, Deal Flow
Google Calendar -> Meetings -> Deal Flow
Stripe -> "Stripe Feed" tab (hidden) -> Clients & Services, Invoices, Payment History
Deal Won -> Clients & Services -> Invoices -> Payment History -> Dashboard
```

| File | Purpose |
|---|---|
| `01_Schema.js` | Every tab, column, dropdown, color and formula |
| `02_Rules.js` | Decisions with no Google calls: matching, schedules, payment checks, tasks |
| `03_Store.js` | Reads and writes records by ID |
| `04_Automation.js` | Questionnaires, edits, stages, invoices, payments |
| `05_Calendar.js` | Calendar sync and scheduling |
| `06_Dashboard.js` | Dashboard layout, formulas and charts |
| `07_Menu.js` | Menu, forms, connection check, 5-minute sync |
| `08_Setup.js` | Setup, moving old records, before/after report, undo, upgrades |
| `09_Stripe.js` | Stripe invoices, payments, plans, matching, checks and history |
| `10_StripeRead.js` | Asks Stripe what changed, using a read-only key |

## Rules worth keeping

- **Records are found by ID, never by row**, so sorting and filtering are safe.
- **Customers match by email**, or by a shared company domain (never gmail.com and similar). A matching name alone goes to Needs Review.
- **Only Payment History counts as collected.** Its rows are added, never edited. A mistake is corrected with a refund.
- **Every automatic record has a key**: submissions, calendar events, scheduled invoices, payments and repeating bills. Running a sync again adds nothing.
- **Time passing never moves a deal forward.** A person confirms that a meeting happened.
- **Nothing is sent to a customer** except a calendar invitation, after a preview, when "Yes, send invitations" is chosen.
- Text from customers can't run as a formula.

## Stripe

Every 5 minutes `10_StripeRead.js` reads what changed in Stripe and writes the latest version of each record to the hidden Stripe Feed tab. `09_Stripe.js` turns that into invoices, payments, clients and monthly plans. The read-only key is in the script's own settings, never in a cell or in this repository.

- [Set it up](stripe-setup.md)
- [How updates arrive](stripe-updates.md)
- [How the money adds up](stripe-reconciliation.md)
- [Fix problems](stripe-troubleshooting.md)

New columns go at the end of a tab and are marked `added` in `01_Schema.js`. `upgradeCrm` adds them to a CRM that is already in use, without moving anything.

## What was here before

The old Deal Flow tab lined up with the questionnaire tab by row, so sorting one could mix up customers. Its dashboard also counted a presentation as given once its date had passed. Both are replaced. The original tabs are kept, hidden, as "Original ...".

The sheet's earlier Apps Script must not run beside the new CRM, because it writes to Deal Flow by column position. It is switched off and kept as comments in the live script project.

## Testing in Google Sheets

`tests/in-sheets.gs` runs the main journey inside a real spreadsheet. Make a copy whose name starts with TEST, install and set up the CRM there, paste the file into its script, and run `testInSheets`. `tests/stripe-in-sheets.gs` does the same for the update and Stripe: run `testStripeInSheets`.
