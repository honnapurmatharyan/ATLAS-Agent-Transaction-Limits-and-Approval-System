from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware

from .database import database, initialize_database, json_dump, json_load
from .schemas import ImageAnalysis, LedgerEntry, Mandate, MandateCreate, ProductInspection, ProductSearchRequest, ProductSearchResult, PurchaseRequest, PurchaseResult, ReviewAction, ReviewProposal, WalletSnapshot
from .ranking import rank_candidates
from .service import service
from .web_search import search_products
from .vision import VisionConfigurationError, VisionProviderError, analyze_reference_image
from .trusted_sites import is_allowlisted_host
from .seller_trust import assess_url, label_results, seller_host_for_url, seller_tier
from .page_inspection import inspect_product_page
from .profile_store import (delete_profile, grant_retailer_consent, initialize_profile_store,
                            list_retailer_consents, read_profile, revoke_retailer_consent,
                            save_profile)
from .schemas import LocalProfileInput, RetailerConsentInput
from .india_price import extract_indicative_inr_paise
from .cart_capture import dismiss_capture, extension_origin, is_extension_request, latest_capture, record_capture
from .categories import canonical_category, is_known_category
from .schemas import (AgentIntentRequest, AgentIntentSuggestion, AgentRerankRequest, AgentRerankResult,
                      AgentSearchResult, CartCaptureInput)
from .agent import looks_like_listing_page, rerank_with_ai, run_shopping_agent, suggest_intent

FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"


@asynccontextmanager
async def lifespan(_: FastAPI):
    load_dotenv(Path(__file__).resolve().parents[1] / ".env")
    initialize_database()
    initialize_profile_store()
    yield


app = FastAPI(title="ATLAS", description="Agent payment security testbed", version="0.3.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:8000",
                   "http://127.0.0.1:8000", extension_origin()],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "payment_mode": "simulation"}


@app.get("/api/local-profile")
def get_local_profile() -> dict:
    try:
        return {"profile": read_profile()}
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.put("/api/local-profile")
def put_local_profile(payload: LocalProfileInput) -> dict[str, str]:
    try:
        updated_at = save_profile(payload.full_name, payload.email, payload.phone)
        return {"status": "saved_encrypted_for_current_windows_user", "updated_at": updated_at}
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.delete("/api/local-profile")
def remove_local_profile() -> dict[str, str]:
    delete_profile()
    return {"status": "deleted"}


@app.get("/api/local-profile/retailer-consents")
def get_retailer_consents() -> list[dict]:
    return list_retailer_consents()


@app.post("/api/local-profile/retailer-consents")
def put_retailer_consent(payload: RetailerConsentInput) -> dict[str, str]:
    host = payload.host.lower().rstrip(".")
    if not is_allowlisted_host(host):
        raise HTTPException(status_code=422, detail="Consent can only be recorded for a supported official store host")
    try:
        if read_profile() is None:
            raise HTTPException(status_code=409, detail="Save a local profile before recording retailer consent")
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    granted_at = grant_retailer_consent(host, payload.fields)
    return {"host": host, "status": "recorded_only_not_shared", "granted_at": granted_at}


@app.delete("/api/local-profile/retailer-consents/{host}")
def delete_retailer_consent(host: str) -> dict[str, str]:
    normalized = host.lower().rstrip(".")
    if not is_allowlisted_host(normalized):
        raise HTTPException(status_code=404, detail="Supported store host not found")
    if not revoke_retailer_consent(normalized):
        raise HTTPException(status_code=404, detail="Active retailer consent not found")
    return {"host": normalized, "status": "revoked"}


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
                    "seller_trust_reason": assessment.reason}
            expires = created + timedelta(minutes=5)
            conn.execute(
                "INSERT INTO search_candidates(candidate_id,title,url,source_domain,snippet,created_at,expires_at) VALUES (?,?,?,?,?,?,?)",
                (item["candidate_id"], item["title"], item["url"], domain, item["snippet"], created.isoformat(), expires.isoformat()),
            )
            safe_results.append({**item, "indicative_price_paise": extract_indicative_inr_paise(item["snippet"])
                                 or extract_indicative_inr_paise(item["title"])})
        conn.commit()
    return safe_results


@app.post("/api/products/search", response_model=list[ProductSearchResult])
def product_search(payload: ProductSearchRequest) -> list[ProductSearchResult]:
    try:
        query = f"{payload.request} {payload.category} {' '.join(payload.required_features)}"
        filtered_results = label_results(
            search_products(query, payload.max_price_paise // 100)
        )
        ranked = rank_candidates(
            filtered_results,
            payload.category,
            payload.required_features,
            request=payload.request,
        )
        # A contradictory product type in the title is not rescued by unrelated
        # text in a search snippet (for example, a jacket page mentioning shoes).
        results = [item for item in ranked if not item["hard_category_conflict"]]
        return _store_candidates(results)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/api/agent/intent", response_model=AgentIntentSuggestion)
def agent_intent(payload: AgentIntentRequest) -> dict:
    """Suggest category, features, and budget from free text. The user must apply them."""
    return suggest_intent(payload.request)


@app.post("/api/agent/search", response_model=AgentSearchResult)
def agent_search(payload: ProductSearchRequest) -> dict:
    """Run the shopping agent. It only searches and recommends; it cannot propose or pay.

    The user's intent in the payload is binding and is not changed by the agent. Every
    candidate is stored with the same 5-minute expiry as a manual search, so proposal
    creation and approval-time rechecks apply unchanged.
    """
    try:
        outcome = run_shopping_agent(payload.request, payload.category, payload.required_features,
                                     payload.max_price_paise, search_fn=search_products, use_ai=payload.use_ai)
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
        service._event(conn, "agent_search_completed", None, None, outcome["mode"], {
            "queries": outcome["queries"], "candidate_count": len(stored),
            "pick_candidate_ids": [p["candidate_id"] for p in picks],
            "fallback": outcome["fallback_reason"] is not None,
        })
    return {**outcome, "picks": picks, "candidates": picks + others}


@app.post("/api/agent/rerank", response_model=AgentRerankResult)
def agent_rerank(payload: AgentRerankRequest) -> dict:
    """Ask the AI once to pick from candidates a search already stored. Runs no new search.

    Time-boxed (about 15 s, no retries). Picks can only name stored, unexpired candidates;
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
                           "indicative_price_paise": extract_indicative_inr_paise(item["snippet"])
                           or extract_indicative_inr_paise(item["title"])})
    candidates.sort(key=lambda c: order[c["candidate_id"]])
    outcome = rerank_with_ai(payload.request, payload.category, payload.required_features,
                             payload.max_price_paise, candidates)
    with database() as conn:
        service._event(conn, "agent_rerank_completed", None, None, outcome["mode"], {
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
        service._event(conn, "product_listing_inspected", None, None, result.status, {
            "candidate_id": candidate_id, "source_domain": candidate["source_domain"],
        })
        conn.commit()
        return result


@app.post("/api/mandates", response_model=Mandate)
def create_mandate(payload: MandateCreate) -> Mandate:
    try:
        return service.create_mandate(payload)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.get("/api/mandates", response_model=list[Mandate])
def list_mandates() -> list[Mandate]:
    return service.list_mandates()


@app.post("/api/mandates/{mandate_id}/revoke", response_model=Mandate)
def revoke_mandate(mandate_id: str) -> Mandate:
    try:
        return service.revoke_mandate(mandate_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/proposals", response_model=ReviewProposal)
def create_proposal(payload: PurchaseRequest) -> ReviewProposal:
    try:
        return service.create_proposal(payload)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.post("/api/proposals/{proposal_id}/review", response_model=PurchaseResult)
def review_proposal(proposal_id: str, payload: ReviewAction) -> PurchaseResult:
    try:
        return service.review(proposal_id, payload.action)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/audit")
def audit_events() -> list[dict]:
    return service.audit_events()


@app.get("/api/audit/verify")
def verify_audit() -> dict:
    """Recompute the audit hash chain: valid is false if any past event was edited, removed or reordered."""
    return service.verify_audit_chain()


@app.get("/api/wallet", response_model=list[WalletSnapshot])
def wallet_snapshot() -> list[dict]:
    return service.wallet_snapshot()


@app.get("/api/wallet/ledger", response_model=list[LedgerEntry])
def wallet_ledger() -> list[dict]:
    return service.wallet_ledger()


@app.post("/api/reference-image", deprecated=True)
async def upload_reference_image(file: UploadFile = File(...)) -> dict[str, str | int]:
    if file.content_type not in {"image/jpeg", "image/png", "image/webp"}:
        raise HTTPException(status_code=415, detail="Upload a JPEG, PNG, or WebP image.")
    contents = await file.read(5_000_001)
    if len(contents) > 5_000_000:
        raise HTTPException(status_code=413, detail="Image must be 5 MB or smaller.")
    # Legacy validate-only endpoint from the first slice; the UI now uses
    # /api/reference-image/analyze. Kept for API compatibility. Nothing is stored.
    return {"filename": file.filename or "reference-image", "size_bytes": len(contents), "status": "received_not_stored"}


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
    origin: str | None = Header(default=None),
    x_atlas_extension: str | None = Header(default=None),
) -> dict:
    """Receive an add-to-cart click that the ATLAS extension intercepted. Nothing is paid here."""
    if not is_extension_request(origin, x_atlas_extension):
        raise HTTPException(status_code=403, detail="Only the ATLAS browser extension can add captured items.")
    try:
        return record_capture(payload.url, payload.title, payload.page_price_paise, payload.price_text,
                              payload.selected_options, payload.price_origin)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get("/api/cart/latest")
def latest_cart_capture(category: str = Query(default="other", max_length=80)) -> dict:
    key = canonical_category(category)
    return {"capture": latest_capture(key if is_known_category(key) else "other")}


@app.post("/api/cart/captures/{capture_id}/dismiss")
def dismiss_cart_capture(capture_id: str) -> dict[str, str]:
    if not dismiss_capture(capture_id):
        raise HTTPException(status_code=404, detail="Captured item not found")
    return {"status": "dismissed"}


# Serve the built UI from the backend so one process (started at login) runs all of
# ATLAS at http://127.0.0.1:8000/. `npm run dev` on port 5173 still works for development.
if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")
