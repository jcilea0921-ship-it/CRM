# Fixing Stripe problems

Start with Metivus > Stripe > **Check Stripe Connection**.

| You see | Do this |
|---|---|
| Not connected yet | Choose Metivus > Stripe > Connect Stripe |
| No update since ... | The 5-minute update stopped. Choose Metivus > More > Connect calendar and start automation |
| There is no Stripe key yet | Add it as [stripe-setup.md](stripe-setup.md) describes |
| Stripe didn't accept the key | It was deleted or replaced. Make a new one and save it in Script Properties |
| The key isn't allowed to read something | Edit the key in Stripe and set that permission to Read |
| This key belongs to a different account | Nothing was recorded. Use a key from the account that sends Metivus AI Consulting's invoices |
| An invoice came from a different business | Same as above |
| Updates are stuck | One record can't be read. The CRM keeps trying. If it lasts a day, look for that invoice in Stripe |
| Differences to look at | Open Needs Review. The usual cause is a payment typed in by hand that Stripe doesn't know about. Mark the invoice as paid in Stripe too |
| A payment is missing | Choose Reconcile Payments |
| "The columns were moved or renamed" | Put the heading back as it was. Nothing was changed |
| "Ignored: test record" in the feed | Correct. Test records only reach a spreadsheet whose name starts with TEST |

An amount or status that jumps back after you type is on purpose: Stripe owns the tinted cells. Change the invoice in Stripe.

If a key may have leaked, delete it in Stripe, make a new one, and replace it in Script Properties.
