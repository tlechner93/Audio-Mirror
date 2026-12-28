# My Budget

A private budgeting app for one person: links US bank and credit card accounts
through [Plaid](https://plaid.com), tracks spending by category and compares it
with monthly budgets, with a 12-month history, manual cash
expenses and a credit score log (scores are typed in: there is no automatic
feed for a personal app). Works in a phone or computer browser. No third-party
packages; needs Node 22.13 or newer.

## Windows program

Double-click `install.bat` once (needs [Node.js](https://nodejs.org) and an
internet connection). It builds "My Budget" and adds desktop and Start menu
shortcuts. Setup happens inside the program, and it keeps its data in
`%APPDATA%\My Budget`. Phone access works while the program is open.
Keep this folder where it is: the shortcuts point into it. To update, close the
program and run `install.bat` again.

## Run it in a browser instead

Install the current LTS version of [Node.js](https://nodejs.org).

**Windows:** double-click `start.bat`. The first time, it asks you to choose a
password; then it opens the app. Keep the black window open while you use it.

**Mac or Linux:**

    npm run setup            # once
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

[Tailscale](https://tailscale.com) makes a private connection between your own
devices. The app stays on your computer and is not put on the public internet.

1. Install Tailscale on the computer and the phone, signed in to the same account.
2. With the app running, on the computer run `tailscale serve --bg 3000`.
   Follow its prompt if it asks you to enable HTTPS.
3. It prints an `https://….ts.net` address. Open it on your phone, sign in, and
   use "Add to Home Screen".

The computer has to be on, awake and running the app. To start it automatically
on Windows, press Win+R, enter `shell:startup`, and put a shortcut to
`start.bat` there.

Some banks send a phone away to their own sign-in page. For those, put your
`https://….ts.net/` address in `PLAID_REDIRECT_URI` in `.env`, add the same
address to the allowed redirect URIs in the Plaid dashboard, and restart. Or
simply link banks on the computer.

## Your data

- Everything is stored in `data/budget.db` on the machine running the app. Back
  it up. Transactions in it are not encrypted; bank access tokens are.
- Your bank password is typed into Plaid's window and never reaches this app.
- Linked banks refresh when the app starts and every 6 hours after.
- Sign-ins end after 12 hours or when the app restarts.

## Test

    npm test
