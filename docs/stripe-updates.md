# How Stripe updates reach the CRM

```
every 5 minutes: ask Stripe what changed -> read those records fresh from Stripe
              -> hidden "Stripe Feed" tab -> Invoices, Payment History, Dashboard
```

The spreadsheet's own script talks to Stripe. No other server is involved, and there is no webhook to set up.

Stripe's list of events only says that something changed. The script then reads the whole record and stores its latest version, so the order of events doesn't matter and a repeated one changes nothing.

## When something goes wrong

| Problem | What happens |
|---|---|
| Stripe or Google is unavailable | The next run starts from the same place |
| One record can't be read | It is tried again, less and less often. The others carry on |
| Too much for one run | The next run continues where it stopped |
| A payment has no invoice yet | It waits 10 minutes, in case Stripe links it to one |
| A fee, refund or dispute isn't settled | It is read again every 15 minutes |
| Anything else drifts | Found by the daily full check |
| The CRM was off for more than 30 days | The daily full check catches up. Stripe only lists 30 days of events, so sent dates from before that are unknown |

## What is stored

Names, emails, phone numbers, amounts, dates and links. Never card numbers, bank details or security codes. The payment method is kept as a word, such as "card".

## The Stripe Feed tab

| Column | Written by |
|---|---|
| Key, Version, Snapshot, Updated | `10_StripeRead.js` |
| Applied, Result | `09_Stripe.js` |

Row 2 is the last run's report and row 3 is a request from the menu. Don't move them. When Applied equals Version, the CRM is up to date with that record.

Only one thing may write to this tab. The website's backend has an older Stripe sync that can write to it too. Keep that one off (`STRIPE_SYNC_ENABLED` is `false`).
