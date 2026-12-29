# How the money adds up

## What fills itself in

| In Stripe | In the CRM |
|---|---|
| Draft invoice | Drafted, on "Invoices to Send". Not owed yet |
| Finalized, not emailed | Finalized, still to send |
| Emailed | Sent, with the first sent date kept |
| Charged automatically | Auto-Charged. Nobody needs to send it |
| Paid, partly or fully | One row per payment on Payment History |
| Processing or failed | Shown, but not counted as collected |
| Refund, or a refund that fails | A new row. Old rows are never edited away |
| Dispute | The money leaves Collected, and returns if we win |
| Credit, void, uncollectible | No longer owed, and not counted as collected |
| Paid outside Stripe | Counted once, even if it was also typed in by hand |

**Collected** is payments minus refunds and disputes. **Processing Fees** are taken off once, in Collected After Fees and Net Cash Flow. A fee that Stripe hasn't settled says Pending, not $0. Transfers to the bank aren't income.

## One-time and monthly payments

- A monthly plan has one row per period. Future periods say **Scheduled**.
- $2,500 plus $100 for six months is $3,100. After the last payment, $3,100 is collected, nothing is left, and Monthly Recurring drops to $0.
- If the setup fee and first month are on one invoice, the planned setup row is canceled with a note, so it isn't counted twice.
- For a plan with an end, set the end date in Stripe. If the CRM expects six months and Stripe has no end, it goes to Needs Review, because Stripe would keep charging.
- Being paid never changes a project's status, and a draft never wins a deal.
- A subscription's price is shown before any coupon. The invoices themselves always have the real amount.

## Which client is it?

In this order: a Stripe customer already linked, a CRM ID in the Stripe record (`crm_customer_id`, `crm_deal_id`, `crm_service_id`), then one matching email. Never by name alone. If none match, the client is added. If it isn't clear, choose Metivus > Stripe > **Review Unmatched Invoices** and answer once. The CRM remembers.

## Checks

- **Every day**, the backend reads everything again, and the CRM compares each invoice with Stripe, repairs what it can and lists the rest in Needs Review.
- **Reconcile Payments** does that now.
- **Run Financial Audit** compares without changing anything.

## Older invoices

Invoices from before the connection date wait. **Import Stripe History** lists each one on the Stripe Import Report tab, shows the total before and after, and asks before adding anything. Running it again adds nothing twice.
