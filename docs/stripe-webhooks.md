# How Stripe updates reach the CRM

```
Stripe -> backend: check the signature, save the event -> read the record fresh from Stripe
       -> hidden "Stripe Feed" tab -> the CRM's own script -> Invoices, Payment History, Dashboard
```

An event only says that something changed. The backend then reads the whole record from Stripe and stores its latest version. So the order that events arrive in doesn't matter, and a repeated event changes nothing. The CRM's script is the only thing that writes to the money tabs.

## Events to select

- **Invoices:** `invoice.created`, `invoice.updated`, `invoice.finalized`, `invoice.sent`, `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.voided`, `invoice.marked_uncollectible`, `invoice.deleted`
- **Payments:** `invoice_payment.paid`, `payment_intent.succeeded`, `payment_intent.processing`, `payment_intent.payment_failed`
- **Refunds and credits:** `refund.created`, `refund.updated`, `refund.failed`, `credit_note.created`, `credit_note.updated`, `credit_note.voided`
- **Disputes:** `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`
- **Monthly plans:** `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`

## When something goes wrong

| Problem | What happens |
|---|---|
| A message with a bad or old signature | Refused with 400. Nothing is saved. |
| The backend is down | Stripe keeps trying for up to 3 days |
| A message never arrives | Found by the check every 15 minutes |
| Google or Stripe is unavailable | The update waits in the database and is tried again |
| Anything else drifts | Found by the daily full check |

## What is stored

Names, emails, phone numbers, amounts, dates and links. Never card numbers, bank details or security codes. The payment method is kept as a word, such as "card".

## The Stripe Feed tab

| Column | Written by |
|---|---|
| Key, Version, Snapshot, Updated | Backend |
| Applied, Result | CRM |

Row 2 is the backend's status and row 3 is the CRM's request to it. Don't move them. When Applied equals Version, the CRM is up to date with that record.
