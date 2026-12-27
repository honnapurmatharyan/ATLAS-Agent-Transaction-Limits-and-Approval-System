# ATLAS: Agent Transaction Limits and Approval System

**Mandate-based payments for AI agents.** You give a shopping agent a mandate: your standing permission for how much it may spend, at which stores and until when. ATLAS checks every purchase against that mandate, and nothing is paid until you approve it.

ATLAS is a student research project about giving AI agents safe access to payments, modelled on UPI mandates. The products are real. All the money is simulated.

![ATLAS home page](docs/images/home.jpg)

## Why it exists

AI assistants are starting to shop for people. An assistant can misread a request, pick the wrong product or be fooled by a fake shop, so it should not hold the keys to a bank account. ATLAS puts a mandate between the two: the agent **proposes** a purchase, and fixed rules that no AI can change **decide** whether the mandate allows it.

## What a mandate is

A mandate is a permission you give once, with limits. The agent can work inside it but cannot change it. On the ATLAS website it is called a **spending limit**. They are the same thing.

| A mandate sets | Example |
| --- | --- |
| The bank account it pays from | A demo savings account |
| The most it can spend in total | ₹10,000 |
| The most for one payment | ₹3,000 |
| The stores it covers | Amazon.in and Flipkart |
| The day it ends | 30 days from now |

When you approve a mandate, ATLAS sets that amount of demo money aside in the account. You can cancel the mandate at any time, and the unspent money is released. A cancelled or expired mandate cannot pay for anything.

What to buy comes from each request, not from the mandate. The product type, the features you asked for and your budget are checked together with it.

### Checked twice

```mermaid
flowchart TB
    M[You approve a mandate] --> A[You ask for a product]
    A --> B[Agent proposes a purchase]
    B --> D{Check 1: does the mandate allow it?}
    D -- no --> E[Blocked, with the reason]
    D -- yes --> F[You approve or decline]
    F -- approve --> G{Check 2: does it still allow it?}
    G -- no --> E
    G -- yes --> H[Paid once, in demo money]
```

1. **When the agent proposes a purchase.** The mandate must be active, cover the store, and have enough left for the price. If not, you see why it was blocked and cannot approve it.
2. **When you approve it.** ATLAS runs the checks again, because things can change in between: the mandate may have ended, other purchases may have used it up, or the price may be different.

## What it does

| Approve a payment | Blocked by the rules |
| --- | --- |
| ![Confirming a payment](docs/images/approve.jpg) | ![A purchase over the limit is blocked](docs/images/blocked.jpg) |
| **Your mandate (spending limit)** | **Follow the order** |
| ![Spending limit page](docs/images/limit.jpg) | ![Simulated delivery](docs/images/track.jpg) |

- **Mandates you control.** Set, replace or cancel one at any time. Each bank account has one active mandate.
- **A cap above the mandate.** A demo savings account can spend at most ₹10,000 in any 30 days and a current account ₹50,000, whatever mandates it had.
- **Prices nobody can make up.** ATLAS pays only a price it read itself. A different price is refused.
- **Fake shops are caught.** Look-alike sites such as `amaz0n-deals.in` are dropped, and unknown shops come with a warning.
- **Search in plain words.** Type "black wireless mouse under ₹1,500", or browse 12 categories from Indian stores. You can also search with a photo.
- **A record you can check.** Mandates, blocks and payments go into a hash-chained log, so later edits can be detected.
- **Browser extension.** On supported stores, **Add to cart** can send the product to ATLAS instead.
- **Telegram messages.** Login codes, bills and delivery updates arrive in your own chat.

It works on phones too:

<img src="docs/images/phone.jpg" alt="ATLAS on a phone" width="260">

## Built with

| Part | Tools |
| --- | --- |
| Backend | Python, FastAPI, Pydantic, Uvicorn, SQLite |
| Frontend | React, TypeScript, Vite, CSS |
| Moving 3D backdrop | WebGL 2 with custom shaders. The pictures were modelled and drawn with Three.js |
| Search and AI | Tavily for live search, Groq for picking results, Gemini for photos |
| Messages | Telegram Bot API |
| Extension | Chrome Manifest V3 |
| Security | Windows DPAPI encryption, `HttpOnly` session cookies, content security policy |

## Run it yourself

**You need:** Windows 10 or 11, [Python](https://www.python.org/downloads/) 3.11 or newer, [Node.js](https://nodejs.org/) 22.12 or newer, and [Git](https://git-scm.com/). ATLAS encrypts personal data with a Windows feature, so it does not run on macOS or Linux.

1. Download the project and make your settings file:

   ```powershell
   git clone https://github.com/honnapurmatharyan/ATLAS-Agent-Transaction-Limits-and-Approval-System.git
   cd ATLAS-Agent-Transaction-Limits-and-Approval-System
   Copy-Item backend\.env.example backend\.env
   ```

2. Put your own keys in `backend\.env`. All have free plans, and Git ignores this file.

   | Key | What it is for | Without it |
   | --- | --- | --- |
   | `TAVILY_API_KEY` | Finding products | **The product pages stay empty** |
   | `GROQ_API_KEY` | Letting AI choose from web results | Results are ranked by keywords |
   | `GEMINI_API_KEY` | Searching with a photo | Photo search is off |
   | `TELEGRAM_BOT_TOKEN` | Login codes and bills | Use `ATLAS login help.cmd` for codes |

3. Start ATLAS. The first start installs what it needs and takes a few minutes.

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\start-atlas.ps1
   ```

4. Open http://127.0.0.1:8000 and enter a name and an Indian mobile number. If Telegram is not set up, open `ATLAS login help.cmd` in the project folder to get the login code.

To stop it, run `scripts\stop-atlas.ps1`. The [guide](docs/GUIDE.md) covers Telegram, starting with Windows and running it for development. The [extension](extension/README.md) has its own steps.

### Run the tests

After the first start:

```powershell
cd backend
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m unittest discover -s tests
```

The 189 tests cover the mandate and payment rules, separate user accounts, look-alike shops and reading requests.

## What is real and what is simulated

| Real | Simulated |
| --- | --- |
| Products, photos and stores | All money and bank accounts |
| Prices, as ATLAS last saw them | Payments. ATLAS is not connected to UPI or any bank |
| Web search and AI suggestions | Orders and delivery |
| The mandate rules that allow or block a purchase | The mandate itself is not registered with UPI or a bank |

ATLAS is a prototype for one computer. Do not put it on a public server, and never type real bank details or a UPI PIN into it.

## Read more

- [Guide](docs/GUIDE.md): how each part works
- [Security core](docs/SECURITY_CORE.md): the payment lifecycle and its limits
- [Backend contract](docs/BACKEND_CONTRACT.md): the security rules every change must keep, and the known gaps
