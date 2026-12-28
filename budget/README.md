# My Budget

A private budgeting app for one person: links US bank and credit card accounts
through [Plaid](https://plaid.com), tracks spending by category and compares it
with monthly budgets, with a 12-month history, manual cash
expenses and a credit score log (scores are typed in: there is no automatic
feed for a personal app). Works in a phone or computer browser. No third-party
packages; needs Node 22.13 or newer.

## Run it

    cd budget
    cp .env.example .env     # then set APP_PASSWORD and APP_SECRET
    npm start                # http://127.0.0.1:3000

"Try sample data" and CSV import work without a Plaid account.

## Link your banks

1. Create an account at https://dashboard.plaid.com and copy your client ID and
   **sandbox** secret into `.env`. Restart, press "Link a bank or card", and sign
   in with the test login `user_good` / `pass_good`.
2. For real accounts, request production access in the Plaid dashboard, then use
   the production secret and `PLAID_ENV=production`. Check Plaid's current
   pricing and limits first. Some large banks need extra approval steps.

## Use it on your phone

By default only this computer can open the app. To reach it from your phone, run
it somewhere that gives it an HTTPS address (a private network such as
Tailscale, or a host with a persistent disk for `data/`). Then use "Add to Home
Screen". Don't expose it over plain HTTP.

For banks that redirect to their own sign-in page on a phone, set
`PLAID_REDIRECT_URI` to your app's HTTPS address and register the same address in
the Plaid dashboard.

## Your data

- Everything is stored in `data/budget.db` on the machine running the app. Back
  it up. Transactions in it are not encrypted; bank access tokens are.
- Your bank password is typed into Plaid's window and never reaches this app.
- Sign-ins end after 12 hours or when the app restarts.

## Test

    npm test
