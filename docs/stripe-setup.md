# Connecting Stripe

You do this twice: first with Stripe's test data and a test copy of the CRM, then for real. Nothing here lets the CRM charge a card, send an invoice or give a refund. It can only read.

Never paste a key into a chat, an email, the spreadsheet or GitHub. Keys go in one place: the environment settings of the website's backend on Render.

## Part 1: test it

### 1. Make a test copy of the CRM

1. In the CRM, choose File > Make a copy. The name must start with **TEST**. Test payments are refused by any other spreadsheet.
2. Update the copy's script as described in the [README](../README.md), then reload the spreadsheet and choose Metivus > Refresh CRM. Google asks for permission the first time. This adds the Stripe columns and the hidden Stripe Feed tab.
3. Choose Metivus > More > Connect calendar and start automation, so it updates every 5 minutes.
4. Share the copy, as Editor, with the same service account the real CRM is shared with (it ends in `gserviceaccount.com`).
5. Copy the spreadsheet's ID: the long part of its address between `/d/` and `/edit`.

### 2. Open the right Stripe account

1. Sign in at [dashboard.stripe.com](https://dashboard.stripe.com). Check that the account name, top left, is **Metivus**, not another business.
2. Open Settings > Business > Account details and copy the account ID. It starts with `acct_`.
3. From the account menu, open a sandbox. A sandbox has its own account ID, so copy that one for Part 1.

### 3. Make a read-only key

1. In the sandbox, open [API keys](https://dashboard.stripe.com/apikeys) and create a restricted key named `Metivus CRM (read only)`.
2. Set these to **Read** and leave everything else at None:

   | Permission | Why |
   |---|---|
   | Events | Finds updates that were missed |
   | Customers | Name and email, to match the client |
   | Invoices | Amounts, due dates, links |
   | Subscriptions | Monthly plans |
   | Charges and Refunds | Payments, refunds, receipts |
   | PaymentIntents | Processing and failed payments |
   | Disputes | Disputed payments |
   | Balance | Stripe's real fees |

   If Stripe offers read access to the account itself, turn it on too. The CRM then checks the account ID directly. Without it, the CRM checks the business name printed on every invoice.
3. Keep the page open. Stripe shows the key once.

### 4. Tell Stripe where to send updates

1. Open [Webhooks](https://dashboard.stripe.com/webhooks) and create an event destination for **Your account**, with the **Snapshot** payload style.
2. Select the events listed in [stripe-webhooks.md](stripe-webhooks.md).
3. Choose **Webhook endpoint** and enter the backend's address followed by `/api/webhooks/stripe`.
4. Open the new destination and reveal its signing secret. It starts with `whsec_`.

### 5. Enter the settings on Render

Open the backend service on Render, then Environment, and add:

| Name | Value for testing |
|---|---|
| `STRIPE_SECRET_KEY` | The key from step 3 (`rk_test_...`) |
| `STRIPE_WEBHOOK_SECRET` | The secret from step 4 (`whsec_...`) |
| `STRIPE_ACCOUNT_ID` | The sandbox's account ID (`acct_...`) |
| `STRIPE_BUSINESS_NAME` | The business name shown on the sandbox's invoices. Leave it out if that contains "Metivus" |
| `STRIPE_TEST_SHEET_ID` | The TEST spreadsheet's ID |
| `STRIPE_SYNC_ENABLED` | `true` |
| `STRIPE_LIVE_SYNC_ENABLED` | `false` |
| `STRIPE_DRY_RUN` | `false` |

Save, and let the service restart.

### 6. Check it

1. After about 5 minutes, open the TEST copy and choose Metivus > Stripe > Check Stripe Connection. It should say connected, test mode, with the right account.
2. In the sandbox, make a customer and a $2,500 invoice. Pay $1,000, then $1,500, with [Stripe's test cards](https://docs.stripe.com/testing).
3. The invoice should go from Draft to Sent, Partially Paid, then Paid in Full. Collected should be $2,500 with two payments.
4. In Stripe's Webhooks page, resend one of the events. Nothing in the CRM should change.
5. Start a monthly subscription, and refund a payment. Choose Metivus > Stripe > Run Financial Audit. It should say everything matches.

## Part 2: go live

Only after Part 1 works.

1. Update the real CRM's script and choose Metivus > Refresh CRM. Make a backup first (File > Make a copy).
2. Leave the sandbox. Confirm the account is **Metivus** and copy its own account ID.
3. Repeat steps 3 and 4 above in the real account. The live key and signing secret are different from the test ones.
4. On Render, replace `STRIPE_SECRET_KEY` (it must start with `rk_live_`), `STRIPE_WEBHOOK_SECRET` and `STRIPE_ACCOUNT_ID`. Remove `STRIPE_BUSINESS_NAME`. Set `STRIPE_LIVE_SYNC_ENABLED` to `true`.
5. In the real CRM, choose Check Stripe Connection. It should say live, real money.
6. Choose Metivus > Stripe > Import Stripe History to bring in older invoices. It shows every one, and the new total, before anything changes.

## Turn it off

Set `STRIPE_SYNC_ENABLED` to `false` on Render. The CRM keeps everything it has. If it is on again within 30 days, it catches up on what it missed.
