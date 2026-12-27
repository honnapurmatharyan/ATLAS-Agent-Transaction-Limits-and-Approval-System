# ATLAS: Agent Transaction Limits and Approval System

**An AI shopping agent that can find products but can never spend on its own.** You set a spending limit, fixed rules check every purchase against it, and nothing is paid until you approve.

ATLAS is a student research project about giving AI agents safe access to payments, modelled on UPI mandates. The products are real. All the money is simulated.

![ATLAS home page](docs/images/home.jpg)

## Why it exists

AI assistants are starting to shop for people. An assistant can misread a request, pick the wrong product or be fooled by a fake shop, so it should not hold the keys to a bank account. ATLAS keeps two jobs apart: the agent **proposes** a purchase, and a separate set of rules that no AI can change **decides** whether it may reach you.

```mermaid
flowchart TB
    A[You ask for a product] --> B[Agent finds and suggests]
    B --> C[Proposal, no money moves]
    C --> D{Rules check it}
    D -- fails --> E[Blocked, with the reason]
    D -- passes --> F[You approve or decline]
    F -- approve --> G{Rules check it again}
    G -- fails --> E
    G -- passes --> H[Paid once, in demo money]
```

## What it does

| Approve a payment | Blocked by the rules |
| --- | --- |
| ![Confirming a payment](docs/images/approve.jpg) | ![A purchase over the limit is blocked](docs/images/blocked.jpg) |
| **Your spending limit** | **Follow the order** |
| ![Spending limit page](docs/images/limit.jpg) | ![Simulated delivery](docs/images/track.jpg) |

- **Spending limits (mandates).** Each limit has a total, a maximum for one payment, a list of stores and an end date. You can cancel it at any time.
- **Rules checked twice.** Price, amount, stores, product type, budget and the account's last 30 days are checked when a purchase is proposed, and again when you approve it.
- **Prices nobody can make up.** ATLAS pays only a price it read itself. A different price is refused.
- **Fake shops are caught.** Look-alike sites such as `amaz0n-deals.in` are dropped, and unknown shops come with a warning.
- **Search in plain words.** Type "black wireless mouse under ₹1,500", or browse 12 categories from Indian stores. You can also search with a photo.
- **A record you can check.** Limits, blocks and payments go into a hash-chained log, so later edits can be detected.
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

The 189 tests cover the payment rules, separate user accounts, look-alike shops and reading requests.

## What is real and what is simulated

| Real | Simulated |
| --- | --- |
| Products, photos and stores | All money and bank accounts |
| Prices, as ATLAS last saw them | Payments. ATLAS is not connected to UPI or any bank |
| Web search and AI suggestions | Orders and delivery |
| The rules that allow or block a purchase | |

ATLAS is a prototype for one computer. Do not put it on a public server, and never type real bank details or a UPI PIN into it.

## Read more

- [Guide](docs/GUIDE.md): how each part works
- [Security core](docs/SECURITY_CORE.md): the payment lifecycle and its limits
- [Backend contract](docs/BACKEND_CONTRACT.md): the security rules every change must keep, and the known gaps
