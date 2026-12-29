# Connecting Stripe

The CRM reads Stripe with a read-only key. It can't charge a card, send an invoice or give a refund. Do this first on a test copy, then on the real CRM.

Never paste a key into a chat, an email, a spreadsheet cell or GitHub. It goes in one place: the script's settings.

## Part 1: test it

1. **Copy the CRM.** File > Make a copy, with a name that starts with **TEST**. Update the copy's script as the [README](../README.md) describes. Only a TEST copy accepts test data, and it accepts nothing else.
2. **Make a test key.** At [dashboard.stripe.com](https://dashboard.stripe.com), check that the account, top left, is the one that sends Metivus AI Consulting's invoices, and open its sandbox. Under [API keys](https://dashboard.stripe.com/apikeys), create a restricted key with these set to **Read** and everything else at None:

   | Permission | Why |
   |---|---|
   | Events | What changed |
   | Customers | Name and email, to match the client |
   | Invoices | Amounts, due dates, links |
   | Subscriptions | Monthly plans |
   | Charges and Refunds | Payments, refunds, receipts |
   | PaymentIntents | Processing and failed payments |
   | Disputes | Disputed payments |
   | Balance | Stripe's real fees |
   | Credit notes | Credits given on an invoice |

3. **Save the key.** In the copy, open Extensions > Apps Script > Project Settings > Script Properties. Add `STRIPE_SECRET_KEY` with the key as its value.
4. **Connect.** Reload the spreadsheet and choose Metivus > Stripe > **Connect Stripe**. It shows whose key it is. Press OK only if that is right.
5. **Update by itself.** Choose Metivus > More > Connect calendar and start automation.
6. **Check it.** In the sandbox, send a $2,500 invoice. Pay $1,000, then $1,500, with [Stripe's test cards](https://docs.stripe.com/testing). The invoice should go from Draft to Sent, Partially Paid, then Paid in Full, with $2,500 collected in two payments. Then try a monthly subscription and a refund. Metivus > Stripe > Run Financial Audit should say everything matches.

## Part 2: go live

1. Make a backup of the real CRM (File > Make a copy). Update its script and choose Metivus > Refresh CRM.
2. Make the same key in the real account, outside the sandbox. It starts with `rk_live_`. Save it in the real CRM's script the same way.
3. Choose Metivus > Stripe > **Connect Stripe** and check the name and ID.
4. Choose **Import Stripe History** to bring in older invoices. It shows every one, and the new total, before anything changes.

## Turn it off

Delete `STRIPE_SECRET_KEY` from Script Properties, or delete the key in Stripe. The CRM keeps everything it has.
