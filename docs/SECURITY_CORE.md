# ATLAS security core (local prototype)

## Implemented transaction lifecycle

```text
Create simulated mandate and reserve fake wallet funds
  -> create purchase proposal under that mandate
  -> check mandate active, the price ATLAS holds, category, required product features, item budget, limit for one payment, reserve balance, total mandate value, the account's 30-day cap, approved seller
  -> show pending proposal to the user
  -> on approval, recheck authorization in a write-locked SQLite transaction
  -> debit reserved fake funds, credit the demo merchant, update mandate, and append ledger/audit entries
  -> on mandate revocation or expiry, release unused fake reserve
```

The agent/catalog layer cannot write directly to the simulated payment ledger. The review endpoint is the only path that creates a simulated debit. Rejected and blocked proposals do not create payment rows. Creating a mandate reserves funds from the demo money of one of the user's bank accounts; it does not contact UPI or any bank.

## Local records

- `atlas_profile.sqlite3`: encrypted names and phone numbers, and login sessions. `atlas_bank.sqlite3`: demo bank accounts with real bank names and made-up numbers. The tables below are in `atlas.sqlite3`, where each mandate and customer wallet belongs to one bank account of one user id. A savings account can pay ₹10,000 and a current account ₹50,000 in any 30 days, whichever mandates it had.
- `wallet_accounts`: one fake balance per bank account, and demo merchant balances, with total and reserved balances.
- `mandates`: total limit, per-transaction limit, amount spent, remaining reserve, released reserve, seller allowlist, lifecycle status, creation/expiry/revocation timestamps.
- `proposals`: mandate reference, user request, structured intent snapshot (category, required features, maximum price), selected product, policy result, and reasons.
- `orders`: the products of a cart paid together. Each is a proposal; the order is approved, blocked or refused as a whole.
- `cart_items` and `messages`: a user's cart and the texts ATLAS sent about limits and payments. Neither can authorize anything.
- `payments`: one simulated payment per proposal, protected by a unique proposal constraint.
- `ledger_entries`: reserve/release, customer debit, merchant credit, and simulated initial-credit postings.
- `audit_events`: mandate creation/revocation/expiry, proposal outcomes, blocks, and simulated payments.

Money is represented as integer paise. SQLite foreign keys and a unique constraint prevent orphaned records and duplicate payment rows. Payment approval uses `BEGIN IMMEDIATE` and repeats mandate, expiry, category, required-feature, seller, reserve, and amount checks at decision time. The transaction atomically updates both fake customer and merchant balances and the ledger.

## Current boundaries

- This is a local research prototype. Users log in with a name, a phone number and a one-time code sent to the owner's Telegram chat. This shows access to that chat, not ownership of the typed number.
- Payments use a local UPI-like simulation and fake funds seeded in the database. It does not reproduce NPCI infrastructure or process a UPI transaction. No UPI credentials, PINs, provider tokens, or real funds are handled.
- Product selection uses either the deterministic demo catalog or a short-lived live search result from the open web (Tavily, backend only), with each seller labeled trusted, unknown, or blocked. An optional, user-consented reference image can be analysed by Gemini; its output is only a suggestion the user must apply or edit, and the image is not stored.
- Intent checks compare the user-chosen category and features with the listing. Categories come from one shared vocabulary (`backend/atlas/categories.py`: backpack, headphones, shoes, watch, phone, laptop, tablet, mouse, keyboard, monitor, speaker, power bank, other) used by ranking, proposal-time inference, the policy gate, and the vision schema. Inference is title-first; accessory titles (for example a laptop backpack or a phone case) never satisfy a device category, and ambiguous titles fail closed to `other`. Feature matching is keyword-based, not semantic.
- Seller verification is a prototype allowlist check, not merchant identity validation.
- Seller trust labels judge host names only (official brand stores and major Indian retailers are trusted; look-alike and unsafe hosts are dropped). They do not prove product authenticity or site integrity. Automatic retailer-page fetching is disabled until an official product API or explicit authorization is available; ATLAS pays only a price it read itself from the search preview, the saved list or the extension, and a product without one cannot be paid for.
- SQLite audit events are hash-chained (`GET /api/audit/verify` detects an edited or deleted event), but anyone who can write the database file could rebuild the whole chain, so they are not tamper-proof regulatory logs.
- Old prototype mandates without a wallet reserve are closed during migration and must be recreated in the new simulation.

See [BACKEND_CONTRACT.md](BACKEND_CONTRACT.md) for the invariants and future-change review checklist.
