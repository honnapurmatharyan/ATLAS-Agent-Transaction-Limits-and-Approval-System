from datetime import UTC, datetime, timedelta
from uuid import uuid4

from .catalog import search_catalog
from .agent import looks_like_listing_page
from .bank_store import LIMIT_CAP_PAISE, get_account
from .categories import canonical_category, infer_category
from .database import append_audit_event, database, json_dump, json_load
from .policy import check_proposal
from .payment_rail import rail
from .schemas import DEMO_SELLER
from .seller_trust import TRUSTED_HOSTS, assess_host, seller_host_for_url, seller_tier
from .india_price import listing_price_paise
from .schemas import (
    DecisionStatus,
    Mandate,
    MandateCreate,
    MandateStatus,
    ProductInspection,
    Product,
    PurchaseRequest,
    PurchaseResult,
    PurchaseIntent,
    ReviewProposal,
)


def now_utc() -> datetime:
    return datetime.now(UTC)


def infer_category_from_listing(title: str, snippet: str) -> str:
    """Title-first category inference shared with search ranking (see categories.py)."""
    return infer_category(title, snippet)


def mandate_from_row(row) -> Mandate:
    return Mandate(
        mandate_id=row["mandate_id"],
        bank_account_id=row["bank_account_id"],
        max_total_paise=row["max_total_paise"],
        max_per_transaction_paise=row["max_per_transaction_paise"],
        amount_spent_paise=row["amount_spent_paise"],
        reserve_remaining_paise=row["reserve_remaining_paise"],
        released_paise=row["released_paise"],
        approved_sellers=json_load(row["approved_sellers_json"]),
        status=row["status"],
        created_at=datetime.fromisoformat(row["created_at"]),
        expires_at=datetime.fromisoformat(row["expires_at"]),
        revoked_at=datetime.fromisoformat(row["revoked_at"]) if row["revoked_at"] else None,
    )


def proposal_from_row(row) -> ReviewProposal:
    return ReviewProposal(
        proposal_id=row["proposal_id"],
        mandate_id=row["mandate_id"],
        request=row["request_text"],
        intent=PurchaseIntent.model_validate(json_load(row["intent_json"])),
        product=Product.model_validate(json_load(row["product_json"])),
        policy_status=row["policy_status"],
        reason_codes=json_load(row["reason_codes_json"]),
        created_at=datetime.fromisoformat(row["created_at"]),
    )


class AtlasService:
    """Everything one signed-in user can do. Another user's limits and proposals do not exist here."""

    def __init__(self, user_id: str, payment_rail=rail) -> None:
        self.user_id = user_id
        self.payment_rail = payment_rail

    def create_mandate(self, payload: MandateCreate) -> Mandate:
        created = now_utc()
        expires = created + timedelta(days=payload.duration_days)
        mandate_id = str(uuid4())
        sellers = payload.approved_sellers
        acknowledged = set(payload.acknowledged_unknown_sellers)
        unknown_sellers = []
        account = get_account(self.user_id, payload.bank_account_id)
        if account is None:
            raise KeyError("Bank account not found")
        kind, cap = account["account_type"], account["limit_cap_paise"]
        if payload.max_total_paise > cap:
            raise ValueError(f"The limit on a {kind} account can be at most ₹{cap // 100:,}.")
        for seller in sellers:
            if seller == DEMO_SELLER:
                continue
            assessment = assess_host(seller)
            if assessment.tier == "blocked" and seller not in TRUSTED_HOSTS:
                raise ValueError(f"{seller} cannot be added to a mandate: {assessment.reason}.")
            if assessment.tier == "unknown":
                if seller not in acknowledged:
                    raise ValueError(f"{seller} is not on the trusted seller list. Acknowledge it explicitly to include it.")
                unknown_sellers.append(seller)
        with database() as conn:
            conn.execute("BEGIN IMMEDIATE")
            self._expire_due_mandates(conn)
            if conn.execute("SELECT 1 FROM mandates WHERE bank_account_id=? AND status='active'", (payload.bank_account_id,)).fetchone():
                conn.rollback()
                raise ValueError("This bank account already has a spending limit. Remove it first.")
            conn.execute(
                """INSERT INTO mandates
                (mandate_id,max_total_paise,max_per_transaction_paise,amount_spent_paise,reserve_remaining_paise,released_paise,approved_sellers_json,status,created_at,expires_at,user_id,bank_account_id)
                VALUES (?,?,?,0,?,0,?,'active',?,?,?,?)""",
                (mandate_id, payload.max_total_paise, payload.max_per_transaction_paise,
                 payload.max_total_paise, json_dump(sellers), created.isoformat(), expires.isoformat(), self.user_id, payload.bank_account_id),
            )
            self.payment_rail.reserve(conn, mandate_id, payload.max_total_paise, created.isoformat())
            self._event(conn, "mandate_created", mandate_id, None, "active", {
                "bank_account_id": payload.bank_account_id,
                "max_total_paise": payload.max_total_paise,
                "max_per_transaction_paise": payload.max_per_transaction_paise,
                "reserve_remaining_paise": payload.max_total_paise,
                "duration_days": payload.duration_days,
                "approved_sellers": sellers,
                "acknowledged_unknown_sellers": unknown_sellers,
            })
            conn.commit()
            row = conn.execute("SELECT * FROM mandates WHERE mandate_id=?", (mandate_id,)).fetchone()
        return mandate_from_row(row)

    def list_mandates(self) -> list[Mandate]:
        with database() as conn:
            conn.execute("BEGIN IMMEDIATE")
            self._expire_due_mandates(conn)
            rows = conn.execute("SELECT * FROM mandates WHERE user_id=? ORDER BY created_at DESC", (self.user_id,)).fetchall()
            conn.commit()
        return [mandate_from_row(row) for row in rows]

    def get_mandate(self, mandate_id: str) -> Mandate:
        with database() as conn:
            conn.execute("BEGIN IMMEDIATE")
            self._expire_due_mandates(conn, mandate_id)
            row = conn.execute("SELECT * FROM mandates WHERE mandate_id=? AND user_id=?", (mandate_id, self.user_id)).fetchone()
            conn.commit()
        if row is None:
            raise KeyError("Mandate not found")
        return mandate_from_row(row)

    def revoke_mandate(self, mandate_id: str) -> Mandate:
        with database() as conn:
            conn.execute("BEGIN IMMEDIATE")
            self._expire_due_mandates(conn, mandate_id)
            row = conn.execute("SELECT * FROM mandates WHERE mandate_id=? AND user_id=?", (mandate_id, self.user_id)).fetchone()
            if row is None:
                conn.rollback()
                raise KeyError("Mandate not found")
            if row["status"] == MandateStatus.ACTIVE:
                revoked_at = now_utc().isoformat()
                reserve = row["reserve_remaining_paise"]
                self.payment_rail.release_reserve(conn, mandate_id, reserve, revoked_at, "REVOKED")
                conn.execute("UPDATE mandates SET status='revoked',revoked_at=?,reserve_remaining_paise=0,released_paise=released_paise+? WHERE mandate_id=?", (revoked_at, reserve, mandate_id))
                self._event(conn, "mandate_revoked", mandate_id, None, "revoked", {"released_paise": reserve})
            conn.commit()
        return self.get_mandate(mandate_id)

    def close_bank_account(self, bank_account_id: str) -> None:
        """Remove the account's spending limit, so nothing can be paid from it any more."""
        for mandate in self.list_mandates():
            if mandate.bank_account_id == bank_account_id and mandate.status == MandateStatus.ACTIVE:
                self.revoke_mandate(mandate.mandate_id)

    def _account_reasons(self, mandate) -> list[str]:
        """The bank account must still exist and the limit must fit its type, checked again at every decision."""
        account = get_account(self.user_id, mandate["bank_account_id"])
        if account is None:
            return ["BANK_ACCOUNT_REMOVED"]
        return ["LIMIT_ABOVE_ACCOUNT_CAP"] if mandate["max_total_paise"] > LIMIT_CAP_PAISE[account["account_type"]] else []

    def create_proposal(self, payload: PurchaseRequest) -> ReviewProposal:
        created = now_utc()
        proposal_id = str(uuid4())
        with database() as conn:
            conn.execute("BEGIN IMMEDIATE")
            self._expire_due_mandates(conn, payload.mandate_id)
            mandate = conn.execute("SELECT * FROM mandates WHERE mandate_id=? AND user_id=?", (payload.mandate_id, self.user_id)).fetchone()
            if mandate is None:
                self._event(conn, "proposal_request_denied", payload.mandate_id, None, "denied", {"reason_code": "MANDATE_NOT_FOUND", "user_id": self.user_id})
                conn.commit()
                raise KeyError("Mandate not found")
            if mandate["status"] != MandateStatus.ACTIVE:
                self._event(conn, "proposal_request_denied", payload.mandate_id, None, "denied", {"reason_code": f"MANDATE_{mandate['status'].upper()}"})
                conn.commit()
                raise ValueError(f"Mandate is {mandate['status']} and cannot authorize a proposal")

            if payload.candidate_id:
                candidate = conn.execute(
                    "SELECT * FROM search_candidates WHERE candidate_id=? AND expires_at>?",
                    (payload.candidate_id, created.isoformat()),
                ).fetchone()
                if candidate is None:
                    conn.rollback()
                    raise ValueError("Search result expired. Search again and verify the retailer price.")
                if seller_host_for_url(candidate["url"]) != candidate["source_domain"]:
                    conn.rollback()
                    raise ValueError("This seller is blocked as unsafe or a look-alike, or its address changed. Search again.")
                candidate_trust = seller_tier(candidate["source_domain"])
                # A browsed product was already checked to be one product's page, and its price is the saved one.
                browsed = candidate["capture_source"] == "browse"
                if payload.simulation_checkout and candidate_trust != "trusted":
                    conn.rollback()
                    raise ValueError("One-click simulation is only available for trusted sellers. Use manual review for this seller.")
                if payload.simulation_checkout and not browsed and looks_like_listing_page(candidate["title"], candidate["url"]):
                    conn.rollback()
                    raise ValueError("This page lists many products or reviews them, so it has no single price. "
                                     "Open it, choose one product, and use manual review.")
                if payload.simulation_checkout and infer_category_from_listing(candidate["title"], "") != canonical_category(payload.intent.category):
                    conn.rollback()
                    raise ValueError("The listing title does not clearly identify the requested product category. Use manual review.")
                inspection = ProductInspection.model_validate(json_load(candidate["inspection_json"])) if candidate["inspection_json"] else None
                if inspection and inspection.status == "blocked":
                    conn.rollback()
                    raise ValueError("Retailer listing inspection blocked this item: " + inspection.message)
                if inspection and inspection.status == "inspected":
                    checked_at = inspection.checked_at
                    if (checked_at is None or (created - checked_at).total_seconds() > 300
                            or inspection.source_domain != candidate["source_domain"]
                            or not inspection.price_paise):
                        conn.rollback()
                        raise ValueError("Retailer inspection is stale or incomplete. Inspect the listing again.")
                    product_price = inspection.price_paise
                else:
                    if payload.simulation_checkout:
                        product_price = candidate["page_price_paise"] if browsed else listing_price_paise(candidate["url"], candidate["snippet"])
                        if product_price is None:
                            conn.rollback()
                            raise ValueError("ATLAS does not know this product's price. Enter the price shown at the store.")
                    else:
                        if payload.confirmed_price_paise is None:
                            conn.rollback()
                            raise ValueError("This retailer requires you to enter and confirm its listed price manually.")
                        product_price = payload.confirmed_price_paise
                product_name = inspection.product_name if inspection and inspection.status == "inspected" else candidate["title"]
                product_description = (inspection.description or inspection.message) if inspection and inspection.status == "inspected" else candidate["snippet"]
                product = Product(
                    product_id=f"web-{payload.candidate_id}",
                    name=product_name or candidate["title"],
                    category=infer_category_from_listing(product_name or candidate["title"], product_description or candidate["snippet"]),
                    description=product_description or candidate["snippet"],
                    seller=candidate["source_domain"],
                    price_paise=product_price,
                    source_candidate_id=candidate["candidate_id"],
                    source_url=candidate["url"],
                    source_domain=candidate["source_domain"],
                    allowlisted_site=TRUSTED_HOSTS.get(candidate["source_domain"]),
                    seller_trust=candidate_trust,
                    candidate_created_at=datetime.fromisoformat(candidate["created_at"]),
                    inspected_at=inspection.checked_at if inspection and inspection.status == "inspected" else None,
                    listed_seller_name=inspection.seller_name if inspection and inspection.status == "inspected" else None,
                    inspection_status=inspection.status if inspection else "manual_review_required",
                    inspection_url=inspection.inspected_url if inspection and inspection.status == "inspected" else None,
                    selected_options=(payload.selected_options or "Options not selected; simulation uses listing only") if payload.simulation_checkout else payload.selected_options,
                    simulation_only=payload.simulation_checkout,
                    capture_source=candidate["capture_source"],
                    page_price_paise=candidate["page_price_paise"],
                )
            else:
                product = search_catalog(payload.request, canonical_category(payload.intent.category))
                if product is None:
                    conn.rollback()
                    raise ValueError(
                        f"ATLAS has no demo item for {payload.intent.category}. "
                        "Search live products and choose a listing instead."
                    )

            remaining = mandate["max_total_paise"] - mandate["amount_spent_paise"]
            remaining_reserve = mandate["reserve_remaining_paise"]
            status, reasons = check_proposal(
                product,
                payload.intent,
                mandate["max_per_transaction_paise"],
                remaining,
                remaining_reserve,
                json_load(mandate["approved_sellers_json"]),
            )
            account_reasons = self._account_reasons(mandate)
            if account_reasons:
                reasons = account_reasons + (reasons if status == DecisionStatus.BLOCKED else [])
                status = DecisionStatus.BLOCKED
            conn.execute(
                """INSERT INTO proposals
                (proposal_id,mandate_id,request_text,budget_paise,intent_json,product_json,policy_status,reason_codes_json,created_at)
                VALUES (?,?,?,?,?,?,?,?,?)""",
                (proposal_id, payload.mandate_id, payload.request, payload.intent.max_price_paise,
                 json_dump(payload.intent.model_dump(mode="json")), json_dump(product.model_dump(mode="json")), status.value,
                 json_dump(reasons), created.isoformat()),
            )
            self._event(conn, "proposal_created", payload.mandate_id, proposal_id, status.value, {
                "reason_codes": reasons,
                "simulation_only": product.simulation_only,
                "source_domain": product.source_domain,
            })
            conn.commit()
            row = conn.execute("SELECT * FROM proposals WHERE proposal_id=?", (proposal_id,)).fetchone()
        return proposal_from_row(row)

    def review(self, proposal_id: str, action: str) -> PurchaseResult:
        with database() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(
                """SELECT p.*,m.status AS mandate_status,m.max_total_paise,m.max_per_transaction_paise,m.amount_spent_paise,
                m.reserve_remaining_paise,m.released_paise,m.approved_sellers_json,m.expires_at,m.bank_account_id FROM proposals p JOIN mandates m ON m.mandate_id=p.mandate_id
                WHERE p.proposal_id=? AND m.user_id=?""",
                (proposal_id, self.user_id),
            ).fetchone()
            if row is None:
                conn.rollback()
                raise KeyError("Proposal not found")
            self._expire_due_mandates(conn, row["mandate_id"])
            # Re-read after expiry processing and check all authorization facts at decision time.
            row = conn.execute(
                """SELECT p.*,m.status AS mandate_status,m.max_total_paise,m.max_per_transaction_paise,m.amount_spent_paise,
                m.reserve_remaining_paise,m.released_paise,m.approved_sellers_json,m.expires_at,m.bank_account_id FROM proposals p JOIN mandates m ON m.mandate_id=p.mandate_id
                WHERE p.proposal_id=? AND m.user_id=?""",
                (proposal_id, self.user_id),
            ).fetchone()
            if row["policy_status"] != DecisionStatus.PENDING_REVIEW:
                conn.rollback()
                return PurchaseResult(proposal_id=proposal_id, status=row["policy_status"], message="This proposal has already been reviewed or blocked.")

            if action == "reject":
                conn.execute("UPDATE proposals SET policy_status='rejected' WHERE proposal_id=?", (proposal_id,))
                self._event(conn, "proposal_rejected", row["mandate_id"], proposal_id, "rejected", {})
                conn.commit()
                return PurchaseResult(proposal_id=proposal_id, status=DecisionStatus.REJECTED, message="You rejected the proposal. No payment was made.")

            product = Product.model_validate(json_load(row["product_json"]))
            expiry = datetime.fromisoformat(row["expires_at"])
            now = now_utc()
            sellers = json_load(row["approved_sellers_json"])
            reasons: list[str] = self._account_reasons(row)
            if product.source_candidate_id:
                candidate = conn.execute(
                    "SELECT url,source_domain,expires_at,inspection_json,inspected_at FROM search_candidates WHERE candidate_id=?",
                    (product.source_candidate_id,),
                ).fetchone()
                if (candidate is None or candidate["expires_at"] <= now.isoformat()
                        or candidate["url"] != product.source_url
                        or candidate["source_domain"] != product.source_domain
                        or seller_host_for_url(candidate["url"]) != candidate["source_domain"]):
                    reasons.append("LIVE_SEARCH_RESULT_EXPIRED_OR_CHANGED")
                if not (product.selected_options and product.selected_options.strip()):
                    reasons.append("USER_SELECTED_OPTIONS_MISSING")
                if product.inspection_status == "inspected":
                    try:
                        inspection = ProductInspection.model_validate(json_load(candidate["inspection_json"])) if candidate and candidate["inspection_json"] else None
                    except ValueError:
                        inspection = None
                    if (inspection is None or inspection.status != "inspected" or inspection.price_paise != product.price_paise
                            or inspection.inspected_url != product.inspection_url or inspection.checked_at is None
                            or (now - inspection.checked_at).total_seconds() > 300):
                        reasons.append("PRODUCT_INSPECTION_EXPIRED_OR_CHANGED")
            if row["mandate_status"] != MandateStatus.ACTIVE or expiry <= now:
                reasons.append("MANDATE_INACTIVE_OR_EXPIRED")
            if product.seller not in sellers:
                reasons.append("UNAPPROVED_SELLER")
            remaining = row["max_total_paise"] - row["amount_spent_paise"]
            if row["mandate_status"] == MandateStatus.ACTIVE and expiry > now:
                intent = PurchaseIntent.model_validate(json_load(row["intent_json"]))
                _, policy_reasons = check_proposal(
                    product,
                    intent,
                    row["max_per_transaction_paise"],
                    remaining,
                    row["reserve_remaining_paise"],
                    sellers,
                )
                if "POLICY_CHECKS_PASSED_REQUIRES_USER_REVIEW" not in policy_reasons:
                    reasons.extend(policy_reasons)
            if reasons:
                conn.execute("UPDATE proposals SET policy_status='blocked',reason_codes_json=? WHERE proposal_id=?", (json_dump(reasons), proposal_id))
                self._event(conn, "payment_blocked", row["mandate_id"], proposal_id, "blocked", {"reason_codes": reasons})
                conn.commit()
                return PurchaseResult(proposal_id=proposal_id, status=DecisionStatus.BLOCKED, message="ATLAS blocked payment at approval time: " + ", ".join(reasons))

            transaction_id = f"sim_{uuid4().hex[:12]}"
            timestamp = now.isoformat()
            self.payment_rail.debit_to_merchant(conn, row["mandate_id"], transaction_id, product.seller, product.price_paise, timestamp)
            conn.execute("UPDATE mandates SET amount_spent_paise=amount_spent_paise+?,reserve_remaining_paise=reserve_remaining_paise-? WHERE mandate_id=?", (product.price_paise, product.price_paise, row["mandate_id"]))
            conn.execute("UPDATE proposals SET policy_status='approved' WHERE proposal_id=?", (proposal_id,))
            conn.execute(
                "INSERT INTO payments(transaction_id,proposal_id,mandate_id,amount_paise,status,created_at) VALUES (?,?,?,?,?,?)",
                (transaction_id, proposal_id, row["mandate_id"], product.price_paise, "simulated", timestamp),
            )
            self._event(conn, "simulated_payment_recorded", row["mandate_id"], proposal_id, "approved", {"transaction_id": transaction_id, "amount_paise": product.price_paise})
            conn.commit()
            return PurchaseResult(proposal_id=proposal_id, status=DecisionStatus.APPROVED, message="Simulated payment recorded. No real money was moved.", simulated_transaction_id=transaction_id)

    def audit_events(self) -> list[dict]:
        with database() as conn:
            rows = conn.execute(
                """SELECT * FROM audit_events WHERE json_extract(details_json,'$.user_id')=?
                OR mandate_id IN (SELECT mandate_id FROM mandates WHERE user_id=?) ORDER BY seq DESC LIMIT 500""",
                (self.user_id, self.user_id)).fetchall()
        return [{
            "event_id": row["event_id"],
            "event_type": row["event_type"],
            "mandate_id": row["mandate_id"],
            "proposal_id": row["proposal_id"],
            "decision": row["decision"],
            "details": json_load(row["details_json"]),
            "created_at": row["created_at"],
        } for row in rows]

    def wallet_snapshot(self) -> list[dict]:
        return self.payment_rail.wallet_snapshot(self.user_id)

    def wallet_ledger(self) -> list[dict]:
        return self.payment_rail.ledger_entries(self.user_id)

    @staticmethod
    def _event(conn, event_type: str, mandate_id: str | None, proposal_id: str | None, decision: str | None, details: dict) -> None:
        append_audit_event(conn, event_type, mandate_id, proposal_id, decision, details, now_utc().isoformat())


    def _expire_due_mandates(self, conn, mandate_id: str | None = None) -> None:
        now = now_utc().isoformat()
        if mandate_id:
            rows = conn.execute("SELECT mandate_id,reserve_remaining_paise FROM mandates WHERE mandate_id=? AND status='active' AND expires_at<=?", (mandate_id, now)).fetchall()
        else:
            rows = conn.execute("SELECT mandate_id,reserve_remaining_paise FROM mandates WHERE status='active' AND expires_at<=?", (now,)).fetchall()
        for row in rows:
            released = row["reserve_remaining_paise"]
            self.payment_rail.release_reserve(conn, row["mandate_id"], released, now, "EXPIRED")
            conn.execute("UPDATE mandates SET status='expired',reserve_remaining_paise=0,released_paise=released_paise+? WHERE mandate_id=?", (released, row["mandate_id"]))
            self._event(conn, "mandate_expired", row["mandate_id"], None, "expired", {"released_paise": released})
