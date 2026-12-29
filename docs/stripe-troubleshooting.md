# Fixing Stripe problems

Start with Metivus > Stripe > **Check Stripe Connection**.

| You see | Do this |
|---|---|
| Not connected yet | Finish [stripe-setup.md](stripe-setup.md). Check that `STRIPE_SYNC_ENABLED` is `true` and `STRIPE_DRY_RUN` is `false`. |
| No news from the Stripe server | Check that the backend is running on Render, and that the spreadsheet is still shared with the service account |
| This Stripe key belongs to a different account | The key or `STRIPE_ACCOUNT_ID` is from another business. Nothing was recorded. Use the Metivus one. |
| An invoice came from a different business | The name on the invoice isn't Metivus. Check the account first, then `STRIPE_BUSINESS_NAME`. |
| Updates are stuck | Open the backend's logs on Render and look for "Stripe". The usual cause is a missing read permission on the key. |
| Stripe shows failed deliveries | 400 means the signing secret is wrong. 503 means the settings are missing or the sync is off. Fix it, then resend from Stripe. |
| Differences to look at | Open Needs Review. The usual cause is a payment typed in by hand that Stripe doesn't know about. Mark the invoice as paid in Stripe too. |
| A payment is missing | Choose Reconcile Payments and wait 5 minutes |
| "The columns were moved or renamed" | Put the heading back as it was. Nothing was changed. |
| "Ignored: test record" in the feed | Correct. Test records only reach a spreadsheet whose name starts with TEST. |

An amount or status that jumps back after you type is on purpose: Stripe owns the tinted cells. Change the invoice in Stripe.

If a key may have leaked, delete it in Stripe, make a new one, and replace it on Render.
