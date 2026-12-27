# ATLAS

Automated Transaction Legitimacy and Assurance Structure: a security testbed for user-reviewed, agent-proposed purchases.

The current local web app uses live web search and optional image analysis when configured, a SQLite mandate store, a backend policy gate, and a fake-money ledger. Checkout carries the exact selected listing, its variant and the price ATLAS itself read into the review flow; nobody can type a price. You can open retailer listings, then simulate checkout in ATLAS. ATLAS does not submit retailer orders, connect to UPI, or move real money.

## Run locally

### Easiest: start automatically at sign-in

Run once from the ATLAS folder (Windows PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
```

From then on ATLAS starts hidden whenever you sign in, serving the API and the built interface at http://127.0.0.1:8000/, and starts again within about half a minute if it stops. It is off while the computer sleeps or is shut down. `scripts\stop-atlas.ps1` turns it off until you run `scripts\start-atlas.ps1`, and `scripts\uninstall-autostart.ps1` turns autostart off. Then install the browser extension once; see [extension/README.md](extension/README.md).

For development you can still run the backend and the Vite dev server separately:

### Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn atlas.main:app --reload
```

Optional AI features: copy `backend/.env.example` to `backend/.env` and set `TAVILY_API_KEY` for live search, `GROQ_API_KEY` (free Groq account) for the AI that picks the best results, and `GEMINI_API_KEY` for reference-image analysis (a second Gemini model takes over when the first is busy; see `GEMINI_BACKUP_MODEL`). Keep keys local; do not put them in frontend code or commit them. Git ignores `backend/.env` and everything in `backend/data`, so a copy from GitHub has no keys and no personal data; each person uses their own. Groq uses `GROQ_MODEL` (default `openai/gpt-oss-20b`) and, when its free daily limit is used up, `GROQ_BACKUP_MODEL` (default `openai/gpt-oss-120b`). Search results always appear first with keyword ranking (about 1-2 seconds); the AI picks from them only when you press **Let AI choose**, capped at 15 seconds, and if it is slow or unavailable the keyword ranking stays. Without keys, saved products and the simulated payment remain available, while the corresponding live feature reports that it needs configuration.

### Frontend

```powershell
cd frontend
npm install
npm run dev
```

Frontend: http://localhost:5173

## The Christmas and New Year look

Behind every page is one of three winter pictures: gold 2027 numbers in the snow beside a lantern, a cabin among firs, and glass baubles on a branch. The `sky` files mark where the open sky is, so that the fireworks stay behind the trees. The pictures are drawn from 3D models made for ATLAS, in `frontend/backdrop`, so there are no outside photos or licences. `frontend/src/scene.ts` shows them with live snow, flickering light and fireworks behind the cabin, and moves between them as the home page scrolls (the `Vista` parts in `Clusters.tsx`). Between those openings the picture is dimmed so that products stay easy to read. People who turn on reduced motion get a still picture. The year is fixed in three places: the numbers in `frontend/backdrop/render.ts` (`year`), the countdown in `Island.tsx`, and "Start 2027 with something new" in `Clusters.tsx`.

To make a picture again, run `npm run dev` in `frontend` and open `/backdrop/index.html?shot=lantern&w=1920&h=1080&n=190` (shots: `lantern`, `eve`, `valley`, `baubles`; `eve` is the lantern scene framed higher, for the home page; the phone versions are 900 by 1600, and phones use `eve` in place of `lantern`). Adding `&save=<address>` sends the finished files to a small receiver you run yourself; they belong in `frontend/src/backdrop`. Each takes several minutes and keeps the graphics card busy. The site itself only shows the finished pictures.

The bar at the top (`Header.tsx`) holds the ATLAS name, a delivery place, the category menu, demo money, the account, past orders (`Orders.tsx`, from `GET /api/purchases`) and the cart. The delivery place is the address used last, from the addresses saved on the profile page. The category menu is the glass pill in the middle (`Island.tsx`). It opens into twelve glass dials, each with a saved product from that category. Colours and layout are in `festive.css`; the raised buttons are in `keys.css`.

## About page

Clicking the ATLAS name opens `#/about` (`About.tsx`): what ATLAS is, how mandates work, a small try-it example that never pays, and what is real or simulated. Its facts come from `docs/BACKEND_CONTRACT.md`, so update both together.

## Browse by category

The home page shows products grouped by category and price, and the glass menu at the top opens all 12 categories (phones, laptops, headphones, watches, shoes, backpacks, tablets, speakers, power banks, mice, keyboards, monitors). Opening one shows real products from several trusted Indian stores (Flipkart, Reliance Digital, JioMart, Tata CLiQ, Amazon India, Myntra, AJIO and Noise, depending on the category) with photo and price, without typing a search. Products are in a new random order on every visit, with the stores mixed. The page never ends: after the category's own products it continues with products from the other categories, then starts again in a new order. "Price not known" means ATLAS could not read that product's own price for certain, which is always the case for Amazon. Such a product can be looked at and opened at the store, but not paid for in ATLAS. Products are saved locally, so pages open instantly and do not use up the search limit; scrolling never searches, and products refresh in the background when they are more than 14 days old. **Add to cart** puts a product in the cart, and **Buy now** opens the ATLAS Pay simulation directly. A new copy of ATLAS needs `TAVILY_API_KEY` to load categories the first time.

## Add to cart on a real store (browser extension)

With the ATLAS Cart Capture extension installed, clicking **Add to cart** on a trusted India store (or another shop you turn on in the extension popup) opens a small ATLAS panel instead of the store's cart. It shows the product, the price read from the page and the options you picked; after you confirm, the item appears in ATLAS for review and the normal checkout takes over. Only the ATLAS extension can add captured items, and look-alike or unsafe sites are refused, using the same seller checks as search. No real order is placed.

## Log in

Log in with a name and phone number, then a 6-digit code that arrives in your Telegram. A new number starts a new profile with its own bank accounts, spending limits and payments; the first person to log in keeps the wallet and history from before logins existed, on their first savings account. The first page after that is adding a bank account, and more can be added from the profile page (the initial at the top right).

- **The bank accounts are demo accounts.** You choose a real bank's name from a searchable list, and ATLAS makes up the number. Nothing is linked to the bank, and there is nowhere to type a real account number.
- **Each account has its own demo money and spending limit.** A savings account can spend up to ₹10,000 and a current account up to ₹50,000 in any 30 days. Removing a limit and setting a new one does not start the count again, and an account that paid in the last 30 days cannot be removed. **Pay from** on the profile page and in the cart, or picking a card on the demo money page, chooses the account; the spending limit is set on the profile page too.
- **Codes, payment messages, bills and order updates come to one Telegram chat, free.** Make a bot with @BotFather, open `Connect Telegram.cmd` in the ATLAS folder and paste the bot's token there (it is saved only in `backend/.env`). Press **Start** in the bot once, then press **This is me** on the ATLAS account page. From then on everything goes to that chat, whichever number logs in. If Telegram cannot be used, press **Get a code** and then open `ATLAS login help.cmd` in the ATLAS folder; it shows the code on this laptop only.
- **A delivery address is needed before paying**, and each paid order can be followed until it is delivered. The delivery is simulated and takes 5 minutes; nothing is shipped.
- Profiles, bank accounts, and shopping and payments are kept in three separate databases in `backend/data`: `atlas_profile.sqlite3`, `atlas_bank.sqlite3` and `atlas.sqlite3`.

## Current local security flow

1. Choose a bank account and set its spending limit on the profile page (up to what the account may still spend in its 30 days). ATLAS Pay shows the amounts and the stores it covers before you approve it. In the code and API this is called a mandate. ATLAS reserves fake funds in that account.
2. Find a product by browsing a category or by typing in the chat at the bottom right, for example "black wireless mouse under ₹1,500", then "cheaper" or "in white". The chat looks through the saved products first, which is instant and uses no search or AI. If nothing fits, or you press **Search the web**, it runs one live search. **Let AI choose** asks the AI to pick from those web results; it can only recommend, never propose or pay. The photo button sends an image to Gemini only after you agree. Web sellers are **trusted** (official brand stores and major Indian retailers), **unknown** (shown with a warning), or **blocked** (look-alike or unsafe sites such as `amaz0n-deals.in`, which are dropped).
3. Click a product to see it inside ATLAS, and press **Add to cart** to collect several and pay for them together, or **Buy now** to go straight to the payment step. ATLAS uses the price it saved and says it was not checked today. If the price is not known (about a third of the products, including all from Amazon), ATLAS cannot pay and gives you the store's link. If there is no spending limit yet, or it does not cover the store, you approve one first, just large enough for the purchase unless you change it, and the payment step follows. Web results from unknown sellers go through a short form where you confirm the option and that the store shows the same price.
4. ATLAS checks the price, the limit, the account's last 30 days, available balance, category, required features, purchase budget and seller, and explains anything it blocks. A seller outside your limit has to be added by approving a new limit. You then approve or decline in ATLAS Pay. Approval repeats every check, debits fake reserved funds and credits a local simulated merchant. No order is placed with a retailer.
5. **Demo money** at the top opens a page with your accounts, what is free or held for your limit, and every movement of money. **Orders** shows the bill of each payment. The profile page shows how much of the limit is left, and can remove it to release unused fake funds. Wallets, ledger entries, mandates, proposals, payments, and audit events persist in `backend/data/atlas.sqlite3`.

The simulated rail is a teaching/test model inspired by reserve-based payment flows. It is not connected to UPI, NPCI, a bank, or a payment provider.

Seller trust labels judge host names only; it cannot prove that a product is genuine, that a page has not been compromised, or that a purchase will be fulfilled. ATLAS does not automatically fetch product pages because no official product API or site authorization is configured; users open and verify the live page themselves. Any retailer login happens directly on that retailer's page; ATLAS never receives or saves retailer passwords. The browser may keep the retailer's own session for later visits. The trusted list and look-alike rules are in `backend/atlas/seller_trust.py`.

Names and phone numbers are encrypted with Windows DPAPI for the current Windows user. This reduces exposure from offline database inspection or another Windows account, but does not defend against malware running as the same user. The login is kept in a cookie that page scripts cannot read, and changes are accepted only from ATLAS's own page. The app is local-only; do not expose its API to a network. Profile details are not automatically sent to stores or inserted into retailer forms. Retailer account creation and sign-in remain user-driven on the official retailer site; ATLAS does not store passwords, OTPs, Google tokens, cookies, or payment credentials.

## Planned slices

- Improve image-to-product retrieval and evaluation against a labeled image/request set.
- Attack scenarios and baseline-versus-defence evaluation.
- Optional provider sandbox adapter after provider access and credentials are available.

See [docs/SECURITY_CORE.md](docs/SECURITY_CORE.md) for the implemented security model and its current boundaries.
