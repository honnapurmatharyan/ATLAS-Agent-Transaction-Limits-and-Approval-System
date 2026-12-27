import threading
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path

from dotenv import load_dotenv
from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, Header, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware

from . import cart, messages, telegram, tracking
from .bank_store import add_account, get_account, initialize_bank_store, list_accounts, remove_account
from .banks import BANKS
from .database import append_audit_event, database, initialize_database, json_dump, json_load, verify_audit_chain
from .schemas import ImageAnalysis, LedgerEntry, Mandate, MandateCreate, ProductInspection, ProductSearchRequest, PurchaseRequest, PurchaseResult, ReviewAction, ReviewProposal, WalletSnapshot
from .ranking import rank_candidates
from .payment_rail import open_wallets
from .service import AtlasService
from .web_search import search_products
from .vision import VisionConfigurationError, VisionProviderError, analyze_reference_image
from .seller_trust import assess_url, label_results, seller_host_for_url
from .page_inspection import inspect_product_page
from .profile_store import (RESEND_AFTER, SESSION_LIFETIME, CodeError, CodeWaitError, NameMismatchError, ProfileStoreError,
                            end_session, forget_owner_chat, initialize_profile_store, issue_code, list_addresses, may_unlink_owner_chat, owner_chat,
                            read_profile, remember_linker, remove_address, rename_profile, save_address, session_user, start_login,
                            start_session, use_address, use_code)
from .schemas import (Address, AddressInput, BankAccount, BankAccountCreate, Cart, CartAdd, CartQuantity, CodeEntry, LoginCode,
                      Me, OrderCreate, ProfileName, Purchase, ReviewOrder, SignIn, TelegramConnect, TelegramStatus, UserMessage)
from .india_price import listing_price_paise
from .cart_capture import dismiss_capture, extension_origin, is_extension_request, latest_capture, record_capture
from .categories import canonical_category, is_known_category
from .schemas import (AgentIntentRequest, AgentIntentSuggestion, AgentRerankRequest, AgentRerankResult,
                      AgentSearchResult, BrowseCategory, BrowseChoice,
                      BrowseCover, CartCaptureInput, FindRequest, FindResult)
from .browse import UnknownCategoryError, browse, choose_item, covers, find_saved, refresh_quietly
from .agent import keyword_search, looks_like_listing_page, rerank_with_ai, suggest_intent

FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"


@asynccontextmanager
async def lifespan(_: FastAPI):
    load_dotenv(Path(__file__).resolve().parents[1] / ".env")
    initialize_database()
    initialize_profile_store()
    initialize_bank_store()
    with database() as conn:
        linked = conn.execute("SELECT json_extract(details_json,'$.user_id') FROM audit_events WHERE event_type='telegram_linked' ORDER BY seq DESC LIMIT 1").fetchone()
    if linked and linked[0]:
        remember_linker(linked[0])
    stop = threading.Event()
    for work in (tracking.keep_telling, telegram.keep_answering):
        threading.Thread(target=work, args=(stop,), daemon=True).start()
    yield
    stop.set()


SESSION_COOKIE = "atlas_session"
# Everything else needs a signed-in user, including endpoints added later. The browser extension
# has no session; its capture endpoint checks the extension's own origin instead.
PUBLIC_PATHS = {"/api/health", "/api/auth/code", "/api/auth/login", "/api/auth/logout", "/api/cart/capture", "/api/sellers/assess"}


def require_login(request: Request) -> str:
    """The signed-in user's id, taken only from the session cookie."""
    if request.url.path in PUBLIC_PATHS:
        return ""
    user_id = session_user(request.cookies.get(SESSION_COOKIE))
    if user_id is None:
        raise HTTPException(status_code=401, detail="Log in to continue.")
    return user_id


def user_service(user_id: str = Depends(require_login)) -> AtlasService:
    return AtlasService(user_id)


app = FastAPI(title="ATLAS", description="Agent payment security testbed", version="0.5.0", lifespan=lifespan,
              docs_url=None, redoc_url=None, openapi_url=None,  # nothing about the API is shown without a login
              dependencies=[Depends(require_login)])
ATLAS_PAGES = ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:8000", "http://127.0.0.1:8000"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=[*ATLAS_PAGES, extension_origin()],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["*"],
)


# A web page elsewhere can point its own name at this computer; only these names are answered.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"])  # testserver: the tests

# What the interface may load: its own files, Google's fonts, and product photos from the stores in browse._IMAGE_URL.
CONTENT_POLICY = "; ".join((
    "default-src 'self'", "style-src 'self' https://fonts.googleapis.com", "font-src https://fonts.gstatic.com",
    "img-src 'self' data: https://*.flixcart.com https://m.media-amazon.com https://img.tatacliq.com https://cdn.jiostore.online"
    " https://cdn1.jiomartjcp.com https://assets.ajio.com https://assets-jiocdn.ajio.com https://images.meesho.com https://www.gonoise.com",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"))


def from_atlas(request: Request) -> bool:
    """Whether a change was asked for by ATLAS's own page. SameSite cookies are not enough for this: browsers
    ignore the port, so a page of any other program on this computer would be sent the login cookie too."""
    origin = request.headers.get("origin")
    if origin is None:  # browsers name the origin of every change; programs without one hold no login cookie
        return request.headers.get("sec-fetch-site", "same-origin") in ("same-origin", "none")
    if origin == extension_origin():
        return request.url.path == "/api/cart/capture"
    return origin in ATLAS_PAGES or origin == f"{request.url.scheme}://{request.headers.get('host')}"


@app.middleware("http")
async def protect_browser(request: Request, call_next) -> Response:
    api = request.url.path.startswith("/api/")
    if api and request.method not in ("GET", "HEAD", "OPTIONS") and not from_atlas(request):
        response: Response = JSONResponse(status_code=403, content={"detail": "This request did not come from ATLAS."})
    else:
        response = await call_next(request)
    response.headers["Content-Security-Policy"] = CONTENT_POLICY
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    if api:
        response.headers["Cache-Control"] = "no-store"  # personal data stays out of the browser's cache
    return response


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "payment_mode": "simulation"}


@app.exception_handler(ProfileStoreError)
def profile_store_unavailable(_: Request, exc: ProfileStoreError) -> JSONResponse:
    return JSONResponse(status_code=503, content={"detail": str(exc)})


def _me(user_id: str) -> dict:
    accounts = list_accounts(user_id)
    open_wallets(user_id, accounts)  # also finishes an account whose creation was interrupted
    return {**read_profile(user_id), "bank_accounts": accounts}


def _account_event(event_type: str, user_id: str, decision: str, **details: str) -> None:
    """Audit events hold the user's random id, never their name or phone number."""
    with database() as conn:
        append_audit_event(conn, event_type, None, None, decision, {"user_id": user_id, **details})


@app.post("/api/auth/code", response_model=LoginCode)
def request_login_code(payload: SignIn) -> dict:
    """Step 1 of logging in: a one-time code goes to the owner's Telegram, and nowhere else."""
    try:
        challenge = start_login(payload.full_name, payload.phone)
    except NameMismatchError as exc:
        _account_event("sign_in_denied", exc.user_id, "denied", reason_code="NAME_MISMATCH")
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except CodeWaitError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    answer = {"challenge": challenge, "resend_in": int(RESEND_AFTER.total_seconds())}
    chat = owner_chat()
    if chat is None:
        return {**answer, "step": "connect"}
    try:
        telegram.write_code(chat, issue_code(challenge), payload.phone)
    except telegram.TelegramError:
        return {**answer, "step": "failed"}
    return {**answer, "step": "code"}


@app.post("/api/auth/login", response_model=Me)
def login(payload: CodeEntry, request: Request, response: Response) -> dict:
    """Step 2: the code opens the profile for that phone number, or starts one."""
    try:
        user_id, created = use_code(payload.challenge, payload.code)
    except CodeError as exc:
        with database() as conn:
            append_audit_event(conn, "sign_in_denied", None, None, "denied", {"reason_code": "LOGIN_CODE_REFUSED"})
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except NameMismatchError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    open_wallets(user_id, list_accounts(user_id))
    _account_event("profile_created" if created else "signed_in", user_id, "allowed")
    end_session(request.cookies.get(SESSION_COOKIE))  # this browser's earlier login, if any
    # Browsers accept a Secure cookie without HTTPS only from this computer itself, which is the only place ATLAS runs.
    response.set_cookie(SESSION_COOKIE, start_session(user_id), max_age=int(SESSION_LIFETIME.total_seconds()),
                        httponly=True, samesite="strict", secure=True)
    return _me(user_id)


@app.post("/api/auth/logout")
def logout(request: Request, response: Response) -> dict[str, str]:
    end_session(request.cookies.get(SESSION_COOKIE))
    response.delete_cookie(SESSION_COOKIE, httponly=True, samesite="strict", secure=True)
    return {"status": "signed_out"}


@app.get("/api/me", response_model=Me)
def get_me(user_id: str = Depends(require_login)) -> dict:
    return _me(user_id)


@app.put("/api/me", response_model=Me)
def rename_me(payload: ProfileName, user_id: str = Depends(require_login)) -> dict:
    rename_profile(user_id, payload.full_name)
    return _me(user_id)


@app.get("/api/banks")
def list_banks() -> list[dict[str, str]]:
    """Bank names a demo account can carry."""
    return BANKS


@app.post("/api/bank-accounts", response_model=BankAccount)
def add_bank_account(payload: BankAccountCreate, user_id: str = Depends(require_login)) -> dict:
    """Add a demo bank account with its own demo money. ATLAS makes up its number; none can be sent."""
    try:
        account = add_account(user_id, payload.bank_name, payload.account_type)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    open_wallets(user_id, list_accounts(user_id))
    _account_event("bank_account_added", user_id, "added", account_id=account["account_id"])
    return account


@app.delete("/api/bank-accounts/{account_id}")
def remove_bank_account(account_id: str, background: BackgroundTasks, user_id: str = Depends(require_login)) -> dict[str, str]:
    """Remove an account and its spending limit. Past payments stay in the ledger."""
    if get_account(user_id, account_id) is None:
        raise HTTPException(status_code=404, detail="Bank account not found")
    try:
        AtlasService(user_id).close_bank_account(account_id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    background.add_task(messages.deliver, user_id)
    remove_account(user_id, account_id)
    _account_event("bank_account_removed", user_id, "removed", account_id=account_id)
    return {"status": "removed"}


def _store_candidates(results: list[dict]) -> list[dict]:
    """Persist non-blocked results as short-lived candidates; return them with INR hints and trust labels."""
    created = datetime.now(UTC)
    safe_results = []
    with database() as conn:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("DELETE FROM search_candidates WHERE expires_at<=?", (created.isoformat(),))
        for item in results:
            domain = seller_host_for_url(item["url"])
            if not domain:
                continue
            assessment = assess_url(item["url"])
            item = {**item, "allowlisted_site": assessment.label, "seller_trust": assessment.tier,
                    "seller_trust_reason": assessment.reason, "one_product": not looks_like_listing_page(item["title"], item["url"])}
            expires = created + timedelta(minutes=5)
            conn.execute(
                "INSERT INTO search_candidates(candidate_id,title,url,source_domain,snippet,created_at,expires_at) VALUES (?,?,?,?,?,?,?)",
                (item["candidate_id"], item["title"], item["url"], domain, item["snippet"], created.isoformat(), expires.isoformat()),
            )
            safe_results.append({**item, "indicative_price_paise": listing_price_paise(item["url"], item["snippet"], item["title"]) if item["one_product"] else None})
        conn.commit()
    return safe_results


@app.post("/api/agent/intent", response_model=AgentIntentSuggestion)
def agent_intent(payload: AgentIntentRequest) -> dict:
    """Suggest category, features, and budget from free text. The user must apply them."""
    return suggest_intent(payload.request)


@app.post("/api/agent/search", response_model=AgentSearchResult)
def agent_search(payload: ProductSearchRequest) -> dict:
    """Search the open web and rank results without AI (step 1; /api/agent/rerank is step 2).

    The user's intent in the payload is binding and is not changed. Every candidate is
    stored with a 5-minute expiry, so proposal creation and approval-time rechecks apply.
    """
    try:
        outcome = keyword_search(payload.request, payload.category, payload.required_features,
                                 payload.max_price_paise, search_fn=search_products)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    stored = {item["candidate_id"]: item for item in _store_candidates(outcome["candidates"])}
    picks = [{**stored[p["candidate_id"]], "agent_reason": p["agent_reason"]}
             for p in outcome["picks"] if p["candidate_id"] in stored]
    pick_ids = {p["candidate_id"] for p in picks}
    others = sorted((c for c in stored.values() if c["candidate_id"] not in pick_ids),
                    key=lambda c: (not looks_like_listing_page(c["title"], c["url"]), c["rank_score"], c.get("score") or 0),
                    reverse=True)  # single-product pages first; review and category pages last
    with database() as conn:
        append_audit_event(conn, "agent_search_completed", None, None, outcome["mode"], {
            "queries": outcome["queries"], "candidate_count": len(stored),
            "pick_candidate_ids": [p["candidate_id"] for p in picks],
            "fallback": outcome["fallback_reason"] is not None,
        })
    return {**outcome, "picks": picks, "candidates": picks + others}


@app.get("/api/browse", response_model=list[BrowseCover])
def browse_covers() -> list[dict]:
    """One saved photo per category for the home page. Runs no search."""
    return covers()


@app.post("/api/find", response_model=FindResult)
def find_products(payload: FindRequest) -> dict:
    """The chat's first step: saved products that fit a typed request. Runs no search and no AI."""
    return find_saved(payload.request, payload.previous.model_dump() if payload.previous else None)


@app.get("/api/browse/{category}", response_model=BrowseCategory)
def browse_category(category: str, background: BackgroundTasks, saved_only: bool = False) -> dict:
    """Products for one category, from saved trusted-store results. Only the first visit ever waits on a search."""
    try:
        result, needs_refresh = browse(category, saved_only)
    except UnknownCategoryError as exc:
        raise HTTPException(status_code=404, detail="ATLAS has no such category.") from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if needs_refresh:
        background.add_task(refresh_quietly, category)
    return result


@app.post("/api/browse/{category}/{item_id}/choose", response_model=BrowseChoice)
def choose_browsed_item(category: str, item_id: str) -> dict:
    """Make a browsed product a candidate for manual review. The user still confirms price and options."""
    try:
        return choose_item(category, item_id)
    except UnknownCategoryError as exc:
        raise HTTPException(status_code=404, detail="ATLAS has no such category.") from exc
    except LookupError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.post("/api/agent/rerank", response_model=AgentRerankResult)
def agent_rerank(payload: AgentRerankRequest) -> dict:
    """Ask the AI once to pick from candidates a search already stored. Runs no new search.

    Time-boxed (about 15 s, primary then backup model, no retries). Picks can only name stored, unexpired candidates;
    on any AI problem the result has no picks and the caller keeps its keyword ranking.
    """
    now = datetime.now(UTC).isoformat()
    ids = list(dict.fromkeys(payload.candidate_ids))
    with database() as conn:
        rows = conn.execute(
            f"SELECT candidate_id,title,url,snippet FROM search_candidates WHERE expires_at>? "
            f"AND candidate_id IN ({','.join('?' * len(ids))})", (now, *ids),
        ).fetchall()
    if not rows:
        raise HTTPException(status_code=409, detail="These search results expired. Search again.")
    order = {cid: index for index, cid in enumerate(ids)}
    results = sorted(({"candidate_id": r["candidate_id"], "title": r["title"], "url": r["url"],
                       "snippet": r["snippet"], "score": None} for r in rows), key=lambda r: order[r["candidate_id"]])
    ranked = rank_candidates(label_results(results), payload.category, payload.required_features, request=payload.request)
    candidates = []
    for item in ranked:
        if item["hard_category_conflict"]:
            continue
        assessment = assess_url(item["url"])
        candidates.append({**item, "allowlisted_site": assessment.label, "seller_trust": assessment.tier,
                           "seller_trust_reason": assessment.reason,
                           "indicative_price_paise": listing_price_paise(item["url"], item["snippet"], item["title"])})
    candidates.sort(key=lambda c: order[c["candidate_id"]])
    outcome = rerank_with_ai(payload.request, payload.category, payload.required_features,
                             payload.max_price_paise, candidates)
    with database() as conn:
        append_audit_event(conn, "agent_rerank_completed", None, None, outcome["mode"], {
            "candidate_count": len(candidates),
            "pick_candidate_ids": [p["candidate_id"] for p in outcome["picks"]],
            "fallback": outcome["fallback_reason"] is not None,
        })
    return outcome


@app.post("/api/products/{candidate_id}/inspect", response_model=ProductInspection)
def inspect_candidate(candidate_id: str) -> ProductInspection:
    now = datetime.now(UTC)
    with database() as conn:
        candidate = conn.execute(
            "SELECT * FROM search_candidates WHERE candidate_id=? AND expires_at>?",
            (candidate_id, now.isoformat()),
        ).fetchone()
        if candidate is None:
            raise HTTPException(status_code=404, detail="Search result expired. Search again.")
        if candidate["inspection_json"]:
            return ProductInspection.model_validate(json_load(candidate["inspection_json"]))
        host = seller_host_for_url(candidate["url"])
        if host != candidate["source_domain"]:
            raise HTTPException(status_code=409, detail="Search result host changed; inspection denied.")
        source_url, source_title, source_domain = candidate["url"], candidate["title"], candidate["source_domain"]
        try:
            result = inspect_product_page(candidate_id, source_url, host, source_title)
        except Exception as exc:
            raise HTTPException(status_code=502, detail="Retailer page inspection failed safely. Check the listing manually.") from exc
    checked_at = datetime.now(UTC).isoformat()
    with database() as conn:
        conn.execute("BEGIN IMMEDIATE")
        current = conn.execute(
            "SELECT url,source_domain,expires_at,inspection_json FROM search_candidates WHERE candidate_id=?",
            (candidate_id,),
        ).fetchone()
        if (current is None or current["expires_at"] <= checked_at or current["url"] != source_url
                or current["source_domain"] != source_domain):
            conn.rollback()
            raise HTTPException(status_code=409, detail="Search result changed or expired during inspection.")
        if current["inspection_json"]:
            conn.commit()
            return ProductInspection.model_validate(json_load(current["inspection_json"]))
        conn.execute(
            "UPDATE search_candidates SET inspection_json=?,inspected_at=? WHERE candidate_id=?",
            (json_dump(result.model_dump(mode="json")), checked_at, candidate_id),
        )
        append_audit_event(conn, "product_listing_inspected", None, None, result.status, {
            "candidate_id": candidate_id, "source_domain": candidate["source_domain"],
        })
        conn.commit()
        return result


@app.post("/api/mandates", response_model=Mandate)
def create_mandate(payload: MandateCreate, background: BackgroundTasks, service: AtlasService = Depends(user_service)) -> Mandate:
    background.add_task(messages.deliver, service.user_id)
    try:
        return service.create_mandate(payload)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc.args[0])) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.get("/api/mandates", response_model=list[Mandate])
def list_mandates(service: AtlasService = Depends(user_service)) -> list[Mandate]:
    return service.list_mandates()


@app.post("/api/mandates/{mandate_id}/revoke", response_model=Mandate)
def revoke_mandate(mandate_id: str, background: BackgroundTasks, service: AtlasService = Depends(user_service)) -> Mandate:
    background.add_task(messages.deliver, service.user_id)
    try:
        return service.revoke_mandate(mandate_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/proposals", response_model=ReviewProposal)
def create_proposal(payload: PurchaseRequest, service: AtlasService = Depends(user_service)) -> ReviewProposal:
    try:
        return service.create_proposal(payload)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.post("/api/proposals/{proposal_id}/review", response_model=PurchaseResult)
def review_proposal(proposal_id: str, payload: ReviewAction, background: BackgroundTasks, service: AtlasService = Depends(user_service)) -> PurchaseResult:
    background.add_task(messages.deliver, service.user_id)
    try:
        result = service.review(proposal_id, payload.action, payload.address_id)
        if result.status == "approved":
            use_address(service.user_id, payload.address_id)
        return result
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.get("/api/cart", response_model=Cart)
def get_cart(user_id: str = Depends(require_login)) -> dict:
    return cart.view(user_id)


@app.post("/api/cart/items", response_model=Cart)
def add_to_cart(payload: CartAdd, user_id: str = Depends(require_login)) -> dict:
    """Put a saved product in the cart. Nothing is proposed or paid."""
    try:
        cart.add_item(user_id, payload.category, payload.item_id, payload.options)
    except UnknownCategoryError as exc:
        raise HTTPException(status_code=404, detail="ATLAS has no such category.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return cart.view(user_id)


@app.put("/api/cart/items/{cart_item_id}", response_model=Cart)
def change_cart_item(cart_item_id: str, payload: CartQuantity, user_id: str = Depends(require_login)) -> dict:
    """Change how many; zero removes the product."""
    if not cart.set_quantity(user_id, cart_item_id, payload.quantity):
        raise HTTPException(status_code=404, detail="This product is not in your cart.")
    return cart.view(user_id)


@app.post("/api/orders", response_model=ReviewOrder)
def create_order(payload: OrderCreate, service: AtlasService = Depends(user_service)) -> ReviewOrder:
    """Propose the whole cart as one payment, for the user to approve or decline."""
    try:
        return service.create_order(payload.mandate_id, cart.order_lines(service.user_id, payload.mandate_id))
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc.args[0])) from exc
    except (ValueError, LookupError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.post("/api/orders/{order_id}/review", response_model=PurchaseResult)
def review_order(order_id: str, payload: ReviewAction, background: BackgroundTasks, service: AtlasService = Depends(user_service)) -> PurchaseResult:
    background.add_task(messages.deliver, service.user_id)
    try:
        result = service.review_order(order_id, payload.action, payload.address_id)
        if result.status == "approved":
            use_address(service.user_id, payload.address_id)
        return result
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc.args[0])) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.get("/api/purchases", response_model=list[Purchase])
def list_purchases(service: AtlasService = Depends(user_service)) -> list[dict]:
    return service.purchases()


@app.get("/api/telegram", response_model=TelegramStatus)
def telegram_status(user_id: str = Depends(require_login)) -> dict:
    """Until a chat is connected, this also lists who wrote to the bot, for the user to point out themselves."""
    linked = owner_chat() is not None
    return {"bot": telegram.bot_name(), "linked": linked, "mine": linked and may_unlink_owner_chat(user_id), "people": [] if linked else telegram.people()}


@app.post("/api/telegram/connect", response_model=TelegramStatus)
def connect_telegram(payload: TelegramConnect, user_id: str = Depends(require_login)) -> dict:
    """The signed-in user says which Telegram account is theirs. Every code and message then goes there."""
    if not telegram.connect(payload.person_id, user_id):
        raise HTTPException(status_code=409, detail="This Telegram account could not be connected. Press Start in the bot again.")
    _account_event("telegram_linked", user_id, "allowed")
    return {"bot": telegram.bot_name(), "linked": True, "mine": True}


@app.delete("/api/telegram")
def disconnect_telegram(user_id: str = Depends(require_login)) -> dict[str, str]:
    if not may_unlink_owner_chat(user_id):
        raise HTTPException(status_code=403, detail="Only the profile that connected Telegram can disconnect it.")
    forget_owner_chat()
    _account_event("telegram_unlinked", user_id, "removed")
    return {"status": "unlinked"}


@app.get("/api/addresses", response_model=list[Address])
def get_addresses(user_id: str = Depends(require_login)) -> list[dict]:
    return list_addresses(user_id)


@app.post("/api/addresses", response_model=list[Address])
def add_address(payload: AddressInput, user_id: str = Depends(require_login)) -> list[dict]:
    try:
        save_address(user_id, payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return list_addresses(user_id)


def _own_address(found: bool, user_id: str) -> list[dict]:
    if not found:
        raise HTTPException(status_code=404, detail="This address is no longer saved.")
    return list_addresses(user_id)


@app.put("/api/addresses/{address_id}", response_model=list[Address])
def change_address(address_id: str, payload: AddressInput, user_id: str = Depends(require_login)) -> list[dict]:
    """Orders already paid keep the address they had."""
    return _own_address(save_address(user_id, payload.model_dump(), address_id), user_id)


@app.post("/api/addresses/{address_id}/use", response_model=list[Address])
def choose_address(address_id: str, user_id: str = Depends(require_login)) -> list[dict]:
    return _own_address(use_address(user_id, address_id), user_id)


@app.delete("/api/addresses/{address_id}", response_model=list[Address])
def delete_address(address_id: str, user_id: str = Depends(require_login)) -> list[dict]:
    return _own_address(remove_address(user_id, address_id), user_id)


@app.get("/api/messages", response_model=list[UserMessage])
def list_messages(user_id: str = Depends(require_login)) -> list[dict]:
    """What ATLAS told this user about their limits and payments, newest first."""
    return messages.recent(user_id)


@app.get("/api/audit")
def audit_events(service: AtlasService = Depends(user_service)) -> list[dict]:
    return service.audit_events()


@app.get("/api/audit/verify")
def verify_audit() -> dict:
    """Recompute the audit hash chain: valid is false if any past event was edited, removed or reordered."""
    with database() as conn:
        return verify_audit_chain(conn)


@app.get("/api/wallet", response_model=list[WalletSnapshot])
def wallet_snapshot(service: AtlasService = Depends(user_service)) -> list[dict]:
    return service.wallet_snapshot()


@app.get("/api/wallet/ledger", response_model=list[LedgerEntry])
def wallet_ledger(service: AtlasService = Depends(user_service)) -> list[dict]:
    return service.wallet_ledger()


@app.post("/api/reference-image/analyze", response_model=ImageAnalysis)
async def analyze_uploaded_reference_image(
    file: UploadFile = File(...),
    request: str = Form(default="", max_length=500),
) -> ImageAnalysis:
    allowed = {"image/jpeg": (b"\xff\xd8\xff",), "image/png": (b"\x89PNG\r\n\x1a\n",), "image/webp": (b"RIFF",)}
    if file.content_type not in allowed:
        raise HTTPException(status_code=415, detail="Upload a JPEG, PNG, or WebP image.")
    contents = await file.read(5_000_001)
    if len(contents) > 5_000_000:
        raise HTTPException(status_code=413, detail="Image must be 5 MB or smaller.")
    signature_ok = any(contents.startswith(prefix) for prefix in allowed[file.content_type])
    if file.content_type == "image/webp":
        signature_ok = signature_ok and len(contents) >= 12 and contents[8:12] == b"WEBP"
    if not signature_ok:
        raise HTTPException(status_code=415, detail="The file contents do not match the selected image type.")
    try:
        return analyze_reference_image(contents, file.content_type, request)
    except VisionConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except VisionProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/api/sellers/assess")
def assess_seller(url: str = Query(min_length=8, max_length=2000)) -> dict[str, str]:
    """Seller trust label for a page URL (used by the extension before enabling capture on a site)."""
    assessment = assess_url(url)
    return {"host": assessment.host, "tier": assessment.tier, "label": assessment.label, "reason": assessment.reason}


@app.post("/api/cart/capture")
def capture_cart_item(
    payload: CartCaptureInput,
    request: Request,
    origin: str | None = Header(default=None),
    x_atlas_extension: str | None = Header(default=None),
) -> dict:
    """Receive an add-to-cart click that the ATLAS extension intercepted. Nothing is paid here."""
    if not is_extension_request(origin, x_atlas_extension):
        raise HTTPException(status_code=403, detail="Only the ATLAS browser extension can add captured items.")
    try:
        return record_capture(payload.url, payload.title, payload.page_price_paise, payload.price_text,
                              payload.selected_options, payload.price_origin, session_user(request.cookies.get(SESSION_COOKIE)))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get("/api/cart/latest")
def latest_cart_capture(category: str = Query(default="other", max_length=80), user_id: str = Depends(require_login)) -> dict:
    key = canonical_category(category)
    return {"capture": latest_capture(key if is_known_category(key) else "other", user_id)}


@app.post("/api/cart/captures/{capture_id}/dismiss")
def dismiss_cart_capture(capture_id: str, user_id: str = Depends(require_login)) -> dict[str, str]:
    if not dismiss_capture(capture_id, user_id):
        raise HTTPException(status_code=404, detail="Captured item not found")
    return {"status": "dismissed"}


# Serve the built UI from the backend so one process (started at login) runs all of
# ATLAS at http://127.0.0.1:8000/. `npm run dev` on port 5173 still works for development.
if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")
