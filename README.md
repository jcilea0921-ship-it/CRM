# Metivus CRM

The code behind the Metivus CRM: a Google Sheet that collects website questionnaires, tracks deals, projects and invoices, and tells Joe and Jake what to do next.

- [How to use it](docs/guide.md), for Joe and Jake
- [How it works](docs/how-it-works.md), for whoever changes the code
- [Connecting Stripe](docs/stripe-setup.md)

This repository is public. Never commit customer data, the spreadsheet's ID, or keys.

## Test

```bash
npm ci
npm test
```

The tests run the real source files on your computer against a stand-in for Google Sheets and Calendar. Every formula is calculated. No Google account is used.

## Install or update

The script lives inside the spreadsheet.

**By pasting.** Run `npm run build`. In the spreadsheet choose Extensions > Apps Script. Replace the contents of `Code.gs` with `dist/Code.gs`. In Project Settings turn on "Show appsscript.json", then replace that file with `dist/appsscript.json`.

**With clasp.** Copy `.clasp.json.example` to `.clasp.json`, add your script ID, then run `npx @google/clasp push`.

First time only, reload the spreadsheet and choose:

1. Metivus > Set up the new CRM
2. Metivus > More > Connect calendar and start automation

Do both as the person whose calendar the CRM should follow. Try it on a copy of the spreadsheet first.

To update a CRM already in use, replace the code and choose Metivus > Refresh CRM. New columns are added at the end and nothing is moved.

## Undo

Run `undoSetup` in the Apps Script editor. The original tabs come back as they were, and the new tabs are renamed and hidden, not deleted.
