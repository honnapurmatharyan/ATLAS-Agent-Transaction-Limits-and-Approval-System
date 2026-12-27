from datetime import UTC, datetime, timedelta
from uuid import uuid4

from .catalog import search_catalog
from .agent import looks_like_listing_page
from .bank_store import LIMIT_CAP_PAISE, get_account
from .browse import display_title, saved_by_url
from .categories import canonical_category, infer_category
from . import tracking
from .database import append_audit_event, database, json_dump, json_load
from .messages import bill_no, record, record_bill, record_payment, rupees
from .policy import check_proposal
from .payment_rail import rail
from .profile_store import get_address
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
    ReviewOrder,
    ReviewProposal,
)


CAP_WINDOW = timedelta(days=30)
NO_PRICE = "ATLAS has no price of its own for this product, so it cannot pay for it. You can buy it at the store."
NO_ADDRESS = "Add a delivery address before you pay."
NO_OPTIONS = "Options not selected; simulation uses listing only"


def _seller_name(product: Product) -> str:
    return product.allowlisted_site or TRUSTED_HOSTS.get(product.seller, product.seller)


def now_utc() -> datetime:
    return datetime.now(UTC)


def infer_category_from_listing(title: str, snippet: str) -> str:
    """Title-first category inference shared with search ranking (see categories.py)."""
    return infer_category(title, snippet)


def held_price(candidate, inspection: ProductInspection | None = None) -> int | None:
    """The price ATLAS itself read for this product, or None. A price somebody typed never counts."""
    if inspection and inspection.status == "inspected":
        return inspection.price_paise
    if candidate["capture_source"] == "browse":
        return candidate["page_price_paise"]
    if candidate["capture_source"] == "extension":
        return None if candidate["page_price_origin"] == "user" else candidate["page_price_paise"]
    return listing_price_paise(candidate["url"], candidate["snippet"], candidate["title"])


def recent_spending(conn, bank_account_id: str | None, now: datetime) -> tuple[int, datetime | None]:
    """What this account paid in the last 30 days, under any mandate, and when the oldest of it stops counting."""
    row = conn.execute("""SELECT COALESCE(SUM(y.amount_paise),0) AS spent,MIN(y.created_at) AS first FROM payments y
        JOIN mandates m ON m.mandate_id=y.mandate_id WHERE m.bank_account_id=? AND y.created_at>?""",
                       (bank_account_id, (now - CAP_WINDOW).isoformat())).fetchone()
    return row["spent"], datetime.fromisoformat(row["first"]) + CAP_WINDOW if row["first"] else None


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
        quantity=row["quantity"],
    )


# A proposal with everything about its mandate that a decision needs, for this user only.
DECISION_SQL = """SELECT p.*,m.status AS mandate_status,m.max_total_paise,m.max_per_transaction_paise,m.amount_spent_paise,
    m.reserve_remaining_paise,m.released_paise,m.approved_sellers_json,m.expires_at,m.bank_account_id
    FROM proposals p JOIN mandates m ON m.mandate_id=p.mandate_id WHERE m.user_id=? AND """
PASSED = "POLICY_CHECKS_PASSED_REQUIRES_USER_REVIEW"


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
            raise ValueError(f"A mandate on a {kind} account can be at most ₹{cap // 100:,}.")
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
            # Anything raised below drops this transaction, so a mandate that cannot be replaced stays as it was.
            old = conn.execute("SELECT * FROM mandates WHERE bank_account_id=? AND user_id=? AND status='active'",
                               (payload.bank_account_id, self.user_id)).fetchone()
            if old and old["mandate_id"] != payload.replaces_mandate_id:
                raise ValueError("This bank account already has a mandate. Remove it first.")
            spent, frees_at = recent_spending(conn, payload.bank_account_id, created)
            if payload.max_total_paise > cap - spent:
                left = max(0, cap - spent)
                raise ValueError(f"This {kind} account has spent {rupees(spent)} of its {rupees(cap)} for 30 days. "
                                 + (f"Its mandate can be at most {rupees(left)} now." if left else f"It can spend again from {frees_at.astimezone():%d %B}."))
            if old:
                self._end_mandate(conn, old)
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
            record(conn, self.user_id, f"Mandate of {rupees(payload.max_total_paise)} set on {self._account_name(payload.bank_account_id)}, for {payload.duration_days} days.")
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
                self._end_mandate(conn, row)
            conn.commit()
        return self.get_mandate(mandate_id)

    def _end_mandate(self, conn, row) -> None:
        revoked_at, reserve, mandate_id = now_utc().isoformat(), row["reserve_remaining_paise"], row["mandate_id"]
        self.payment_rail.release_reserve(conn, mandate_id, reserve, revoked_at, "REVOKED")
        conn.execute("UPDATE mandates SET status='revoked',revoked_at=?,reserve_remaining_paise=0,released_paise=released_paise+? WHERE mandate_id=?", (revoked_at, reserve, mandate_id))
        self._event(conn, "mandate_revoked", mandate_id, None, "revoked", {"released_paise": reserve})
        record(conn, self.user_id, f"Mandate of {rupees(row['max_total_paise'])} on {self._account_name(row['bank_account_id'])} ended. {rupees(reserve)} unspent.")

    def close_bank_account(self, bank_account_id: str) -> None:
        """Remove the account's mandate, so nothing can be paid from it any more. An account that paid in
        the last 30 days stays, or adding it again would start its 30 days afresh."""
        with database() as conn:
            spent, frees_at = recent_spending(conn, bank_account_id, now_utc())
        if spent:
            raise ValueError(f"This account paid {rupees(spent)} in the last 30 days, so it can be removed from {frees_at.astimezone():%d %B}.")
        for mandate in self.list_mandates():
            if mandate.bank_account_id == bank_account_id and mandate.status == MandateStatus.ACTIVE:
                self.revoke_mandate(mandate.mandate_id)

    def _account_reasons(self, conn, mandate, cost: int) -> list[str]:
        """The bank account must still exist, the mandate must fit its type, and the account's last 30 days
        with this cost must stay within its cap. Checked again at every decision."""
        account = get_account(self.user_id, mandate["bank_account_id"])
        if account is None:
            return ["BANK_ACCOUNT_REMOVED"]
        cap = LIMIT_CAP_PAISE[account["account_type"]]
        reasons = ["LIMIT_ABOVE_ACCOUNT_CAP"] if mandate["max_total_paise"] > cap else []
        if recent_spending(conn, mandate["bank_account_id"], now_utc())[0] + cost > cap:
            reasons.append("OVER_ACCOUNT_30_DAY_CAP")
        return reasons

    def _account_name(self, bank_account_id: str | None) -> str:
        """For messages: the account's last digits, never the bank's name."""
        account = get_account(self.user_id, bank_account_id) if bank_account_id else None
        return f"account ending {account['account_number'][-4:]}" if account else "your account"

    def _delivery_address(self, address_id: str | None) -> dict:
        """One of this user's own addresses. Without one nothing is decided, and the payment can be approved later."""
        address = get_address(self.user_id, address_id)
        if address is None:
            raise ValueError(NO_ADDRESS)
        return address

    def _active_mandate(self, conn, mandate_id: str):
        self._expire_due_mandates(conn, mandate_id)
        mandate = conn.execute("SELECT * FROM mandates WHERE mandate_id=? AND user_id=?", (mandate_id, self.user_id)).fetchone()
        if mandate is None:
            self._event(conn, "proposal_request_denied", mandate_id, None, "denied", {"reason_code": "MANDATE_NOT_FOUND", "user_id": self.user_id})
            conn.commit()
            raise KeyError("Mandate not found")
        if mandate["status"] != MandateStatus.ACTIVE:
            self._event(conn, "proposal_request_denied", mandate_id, None, "denied", {"reason_code": f"MANDATE_{mandate['status'].upper()}"})
            conn.commit()
            raise ValueError(f"Mandate is {mandate['status']} and cannot authorize a proposal")
        return mandate

    @staticmethod
    def _product_for(conn, payload: PurchaseRequest, created: datetime) -> Product:
        """The product with the price ATLAS will use. Raises ValueError if it cannot be proposed;
        the caller's transaction is then dropped with its connection."""
        if payload.candidate_id:
            candidate = conn.execute(
                "SELECT * FROM search_candidates WHERE candidate_id=? AND expires_at>?",
                (payload.candidate_id, created.isoformat()),
            ).fetchone()
            if candidate is None:
                raise ValueError("Search result expired. Search again and verify the retailer price.")
            if seller_host_for_url(candidate["url"]) != candidate["source_domain"]:
                raise ValueError("This seller is blocked as unsafe or a look-alike, or its address changed. Search again.")
            candidate_trust = seller_tier(candidate["source_domain"])
            if payload.simulation_checkout and candidate_trust != "trusted":
                raise ValueError("One-click simulation is only available for trusted sellers. Use manual review for this seller.")
            if candidate["capture_source"] is None and looks_like_listing_page(candidate["title"], candidate["url"]):
                raise ValueError("This page lists many products or reviews them, so it has no single price. "
                                 "Choose one product's own page instead.")
            if payload.simulation_checkout and infer_category_from_listing(candidate["title"], "") != canonical_category(payload.intent.category):
                raise ValueError("The listing title does not clearly identify the requested product category. Use manual review.")
            inspection = ProductInspection.model_validate(json_load(candidate["inspection_json"])) if candidate["inspection_json"] else None
            if inspection and inspection.status == "blocked":
                raise ValueError("Retailer listing inspection blocked this item: " + inspection.message)
            if inspection and inspection.status == "inspected":
                checked_at = inspection.checked_at
                if (checked_at is None or (created - checked_at).total_seconds() > 300
                        or inspection.source_domain != candidate["source_domain"]
                        or not inspection.price_paise):
                    raise ValueError("Retailer inspection is stale or incomplete. Inspect the listing again.")
            product_price = held_price(candidate, inspection)
            if product_price is None:
                raise ValueError(NO_PRICE)
            if payload.confirmed_price_paise not in (None, product_price):
                raise ValueError(f"ATLAS holds a price of {rupees(product_price)} for this product and cannot pay a different one.")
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
                selected_options=(payload.selected_options or NO_OPTIONS) if payload.simulation_checkout else payload.selected_options,
                simulation_only=payload.simulation_checkout,
                capture_source=candidate["capture_source"],
                page_price_paise=candidate["page_price_paise"],
            )
        else:
            product = search_catalog(payload.request, canonical_category(payload.intent.category))
            if product is None:
                raise ValueError(
                    f"ATLAS has no demo item for {payload.intent.category}. "
                    "Search live products and choose a listing instead."
                )
        return product

    def _policy_reasons(self, mandate, product: Product, intent: PurchaseIntent) -> list[str]:
        """Why the mandate does not allow this product, or nothing."""
        status, reasons = check_proposal(
            product, intent, mandate["max_per_transaction_paise"], mandate["max_total_paise"] - mandate["amount_spent_paise"],
            mandate["reserve_remaining_paise"], json_load(mandate["approved_sellers_json"]))
        return reasons if status == DecisionStatus.BLOCKED else []

    def _save_proposal(self, conn, payload: PurchaseRequest, product: Product, reasons: list[str], created: datetime,
                       order_id: str | None = None, quantity: int = 1) -> str:
        proposal_id = str(uuid4())
        status = DecisionStatus.BLOCKED if reasons else DecisionStatus.PENDING_REVIEW
        conn.execute(
            """INSERT INTO proposals
            (proposal_id,mandate_id,request_text,budget_paise,intent_json,product_json,policy_status,reason_codes_json,created_at,order_id,quantity)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            (proposal_id, payload.mandate_id, payload.request, payload.intent.max_price_paise,
             json_dump(payload.intent.model_dump(mode="json")), json_dump(product.model_dump(mode="json")), status.value,
             json_dump(reasons or [PASSED]), created.isoformat(), order_id, quantity),
        )
        self._event(conn, "proposal_created", payload.mandate_id, proposal_id, status.value, {
            "reason_codes": reasons or [PASSED],
            "simulation_only": product.simulation_only,
            "source_domain": product.source_domain,
            **({"order_id": order_id, "quantity": quantity} if order_id else {}),
        })
        return proposal_id

    def create_proposal(self, payload: PurchaseRequest) -> ReviewProposal:
        created = now_utc()
        with database() as conn:
            conn.execute("BEGIN IMMEDIATE")
            mandate = self._active_mandate(conn, payload.mandate_id)
            product = self._product_for(conn, payload, created)
            reasons = self._account_reasons(conn, mandate, product.price_paise) + self._policy_reasons(mandate, product, payload.intent)
            proposal_id = self._save_proposal(conn, payload, product, reasons, created)
            conn.commit()
            row = conn.execute("SELECT * FROM proposals WHERE proposal_id=?", (proposal_id,)).fetchone()
        return proposal_from_row(row)

    def create_order(self, mandate_id: str, lines: list[tuple[str, PurchaseRequest, int]]) -> ReviewOrder:
        """Propose the whole cart as one payment. One item that is not allowed, or a total above what is
        left or above the limit for one payment, blocks all of it."""
        created, order_id = now_utc(), str(uuid4())
        with database() as conn:
            conn.execute("BEGIN IMMEDIATE")
            mandate = self._active_mandate(conn, mandate_id)
            checked = []
            for _, payload, quantity in lines:
                product = self._product_for(conn, payload, created)
                checked.append((payload, product, quantity, self._policy_reasons(mandate, product, payload.intent)))
            total = sum(product.price_paise * quantity for _, product, quantity, _ in checked)
            reasons = self._account_reasons(conn, mandate, total) + self._total_reasons(mandate, total)
            blocked = bool(reasons) or any(own for *_, own in checked)
            conn.execute("INSERT INTO orders(order_id,mandate_id,total_paise,status,cart_item_ids_json,created_at) VALUES (?,?,?,?,?,?)",
                         (order_id, mandate_id, total, (DecisionStatus.BLOCKED if blocked else DecisionStatus.PENDING_REVIEW).value,
                          json_dump([line[0] for line in lines]), created.isoformat()))
            for payload, product, quantity, own in checked:
                self._save_proposal(conn, payload, product, own or (["ORDER_BLOCKED"] if blocked else []), created, order_id, quantity)
            self._event(conn, "order_created", mandate_id, None, "blocked" if blocked else "pending_review",
                        {"order_id": order_id, "total_paise": total, "item_count": len(lines), "reason_codes": reasons})
            conn.commit()
            rows = conn.execute("SELECT * FROM proposals WHERE order_id=? ORDER BY rowid", (order_id,)).fetchall()
        return ReviewOrder(order_id=order_id, mandate_id=mandate_id, total_paise=total, reason_codes=reasons,
                           policy_status=DecisionStatus.BLOCKED if blocked else DecisionStatus.PENDING_REVIEW,
                           items=[proposal_from_row(row) for row in rows])

    @staticmethod
    def _total_reasons(mandate, total: int) -> list[str]:
        reasons = []
        if total > mandate["max_per_transaction_paise"]:
            reasons.append("OVER_PER_TRANSACTION_LIMIT")
        if total > mandate["max_total_paise"] - mandate["amount_spent_paise"]:
            reasons.append("OVER_REMAINING_MANDATE")
        if total > mandate["reserve_remaining_paise"]:
            reasons.append("OVER_REMAINING_RESERVE")
        return reasons

    def _approval_reasons(self, conn, row, now: datetime) -> tuple[Product, list[str]]:
        """Check one proposal again at the moment of approval, from stored facts only."""
        product = Product.model_validate(json_load(row["product_json"]))
        expiry = datetime.fromisoformat(row["expires_at"])
        sellers = json_load(row["approved_sellers_json"])
        reasons: list[str] = self._account_reasons(conn, row, product.price_paise * row["quantity"])
        if product.source_candidate_id:
            candidate = conn.execute(
                "SELECT * FROM search_candidates WHERE candidate_id=?",
                (product.source_candidate_id,),
            ).fetchone()
            if (candidate is None or candidate["expires_at"] <= now.isoformat()
                    or candidate["url"] != product.source_url
                    or candidate["source_domain"] != product.source_domain
                    or seller_host_for_url(candidate["url"]) != candidate["source_domain"]):
                reasons.append("LIVE_SEARCH_RESULT_EXPIRED_OR_CHANGED")
            elif product.inspection_status != "inspected" and held_price(candidate) != product.price_paise:
                reasons.append("PRICE_CHANGED")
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
        return product, reasons

    def _settle(self, conn, row, product: Product, now: datetime) -> str:
        """Record the payment of one approved proposal. Called only by review and review_order."""
        transaction_id, timestamp = f"sim_{uuid4().hex[:12]}", now.isoformat()
        amount = product.price_paise * row["quantity"]
        self.payment_rail.debit_to_merchant(conn, row["mandate_id"], transaction_id, product.seller, amount, timestamp)
        conn.execute("UPDATE mandates SET amount_spent_paise=amount_spent_paise+?,reserve_remaining_paise=reserve_remaining_paise-? WHERE mandate_id=?", (amount, amount, row["mandate_id"]))
        conn.execute("UPDATE proposals SET policy_status='approved' WHERE proposal_id=?", (row["proposal_id"],))
        conn.execute(
            "INSERT INTO payments(transaction_id,proposal_id,mandate_id,amount_paise,status,created_at) VALUES (?,?,?,?,?,?)",
            (transaction_id, row["proposal_id"], row["mandate_id"], amount, "simulated", timestamp),
        )
        self._event(conn, "simulated_payment_recorded", row["mandate_id"], row["proposal_id"], "approved", {"transaction_id": transaction_id, "amount_paise": amount})
        return transaction_id

    def _tell_paid(self, conn, mandate_id: str, purchase_id: str, paid_at: datetime, items: list[tuple[Product, int]], address: dict) -> None:
        """One message with what is left of the mandate, then the bill. The pretend delivery starts too."""
        row = conn.execute("SELECT * FROM mandates WHERE mandate_id=?", (mandate_id,)).fetchone()
        paid, account = sum(product.price_paise * quantity for product, quantity in items), self._account_name(row["bank_account_id"])
        record_payment(conn, self.user_id, mandate=row["max_total_paise"], spent_before=row["amount_spent_paise"] - paid, paid=paid, account=account)
        number = bill_no(purchase_id, paid_at)
        tracking.start(conn, self.user_id, purchase_id, number, paid_at, address)
        record_bill(conn, self.user_id, number=number, paid_at=paid_at, account=account, address=address,
                    items=[(display_title(product.name), _seller_name(product), None if product.selected_options == NO_OPTIONS else product.selected_options, quantity, product.price_paise) for product, quantity in items])

    def review(self, proposal_id: str, action: str, address_id: str | None = None) -> PurchaseResult:
        with database() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(DECISION_SQL + "p.proposal_id=?", (self.user_id, proposal_id)).fetchone()
            if row is None:
                raise KeyError("Proposal not found")
            if row["order_id"]:
                raise ValueError("This product is part of an order. Approve or decline the whole order.")
            self._expire_due_mandates(conn, row["mandate_id"])
            # Re-read after expiry processing and check all authorization facts at decision time.
            row = conn.execute(DECISION_SQL + "p.proposal_id=?", (self.user_id, proposal_id)).fetchone()
            if row["policy_status"] != DecisionStatus.PENDING_REVIEW:
                return PurchaseResult(proposal_id=proposal_id, status=row["policy_status"], message="This proposal has already been reviewed or blocked.")
            if action == "reject":
                conn.execute("UPDATE proposals SET policy_status='rejected' WHERE proposal_id=?", (proposal_id,))
                self._event(conn, "proposal_rejected", row["mandate_id"], proposal_id, "rejected", {})
                conn.commit()
                return PurchaseResult(proposal_id=proposal_id, status=DecisionStatus.REJECTED, message="You rejected the proposal. No payment was made.")
            address = self._delivery_address(address_id)
            now = now_utc()
            product, reasons = self._approval_reasons(conn, row, now)
            if reasons:
                conn.execute("UPDATE proposals SET policy_status='blocked',reason_codes_json=? WHERE proposal_id=?", (json_dump(reasons), proposal_id))
                self._event(conn, "payment_blocked", row["mandate_id"], proposal_id, "blocked", {"reason_codes": reasons})
                conn.commit()
                return PurchaseResult(proposal_id=proposal_id, status=DecisionStatus.BLOCKED, message="ATLAS blocked payment at approval time: " + ", ".join(reasons))
            transaction_id = self._settle(conn, row, product, now)
            self._tell_paid(conn, row["mandate_id"], proposal_id, now, [(product, row["quantity"])], address)
            conn.commit()
            return PurchaseResult(proposal_id=proposal_id, status=DecisionStatus.APPROVED, message="Simulated payment recorded. No real money was moved.", simulated_transaction_id=transaction_id)

    def review_order(self, order_id: str, action: str, address_id: str | None = None) -> PurchaseResult:
        """Approve or decline a whole order. All of it is paid in one transaction, or none of it."""
        def close(conn, status: DecisionStatus, message: str) -> PurchaseResult:
            conn.execute("UPDATE orders SET status=? WHERE order_id=?", (status.value, order_id))
            conn.commit()
            return PurchaseResult(order_id=order_id, status=status, message=message)

        with database() as conn:
            conn.execute("BEGIN IMMEDIATE")
            order = conn.execute("SELECT o.* FROM orders o JOIN mandates m USING(mandate_id) WHERE o.order_id=? AND m.user_id=?",
                                 (order_id, self.user_id)).fetchone()
            if order is None:
                raise KeyError("Order not found")
            if order["status"] != DecisionStatus.PENDING_REVIEW:
                return PurchaseResult(order_id=order_id, status=order["status"], message="This order has already been reviewed or blocked.")
            mandate_id = order["mandate_id"]
            self._expire_due_mandates(conn, mandate_id)
            rows = conn.execute(DECISION_SQL + "p.order_id=? ORDER BY p.rowid", (self.user_id, order_id)).fetchall()
            if action == "reject":
                conn.execute("UPDATE proposals SET policy_status='rejected' WHERE order_id=?", (order_id,))
                self._event(conn, "order_rejected", mandate_id, None, "rejected", {"order_id": order_id})
                return close(conn, DecisionStatus.REJECTED, "You declined the order. No payment was made.")
            address = self._delivery_address(address_id)
            now = now_utc()
            checked = [(row, *self._approval_reasons(conn, row, now)) for row in rows]
            total = sum(product.price_paise * row["quantity"] for row, product, _ in checked)
            reasons = self._account_reasons(conn, rows[0], total) + self._total_reasons(rows[0], total)
            for row, _, own in checked:
                reasons += [reason for reason in own if reason not in reasons]
            if total != order["total_paise"]:
                reasons.append("ORDER_CHANGED")
            if reasons:
                for row, _, own in checked:
                    conn.execute("UPDATE proposals SET policy_status='blocked',reason_codes_json=? WHERE proposal_id=?",
                                 (json_dump(own or ["ORDER_BLOCKED"]), row["proposal_id"]))
                self._event(conn, "payment_blocked", mandate_id, None, "blocked", {"order_id": order_id, "reason_codes": reasons})
                return close(conn, DecisionStatus.BLOCKED, "ATLAS blocked payment at approval time: " + ", ".join(reasons))
            for row, product, _ in checked:
                self._settle(conn, row, product, now)
            paid_for = json_load(order["cart_item_ids_json"])
            conn.execute(f"DELETE FROM cart_items WHERE user_id=? AND cart_item_id IN ({','.join('?' * len(paid_for))})", (self.user_id, *paid_for))
            self._event(conn, "order_paid", mandate_id, None, "approved", {"order_id": order_id, "total_paise": total})
            self._tell_paid(conn, mandate_id, order_id, now, [(product, row["quantity"]) for row, product, _ in checked], address)
            result = close(conn, DecisionStatus.APPROVED, "Simulated payment recorded. No real money was moved.")
            return result.model_copy(update={"simulated_transaction_id": f"order_{order_id[:8]}"})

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

    def purchases(self) -> list[dict]:
        """Approved payments, newest first. The products of one order are one purchase."""
        with database() as conn:
            rows = conn.execute(
                """SELECT p.order_id,p.proposal_id,p.quantity,p.product_json,y.amount_paise,y.created_at,m.bank_account_id,m.max_total_paise,
                (SELECT SUM(e.amount_paise) FROM payments e WHERE e.mandate_id=y.mandate_id AND e.created_at<=y.created_at) AS spent_paise
                FROM payments y JOIN proposals p USING(proposal_id) JOIN mandates m ON m.mandate_id=y.mandate_id
                WHERE m.user_id=? ORDER BY y.created_at DESC,p.rowid LIMIT 500""", (self.user_id,)).fetchall()
        products = [Product.model_validate(json_load(row["product_json"])) for row in rows]
        saved = saved_by_url({product.category for product in products})
        delivered_to = tracking.addresses(self.user_id)
        purchases: dict[str, dict] = {}
        for row, product in zip(rows, products):
            key = row["order_id"] or row["proposal_id"]
            if key not in purchases:
                account = get_account(self.user_id, row["bank_account_id"]) if row["bank_account_id"] else None
                purchases[key] = {"purchase_id": key, "paid_at": row["created_at"], "bank_account_id": row["bank_account_id"],
                                  "account_ending": account["account_number"][-4:] if account else None, "total_paise": 0,
                                  "bill_no": bill_no(key, datetime.fromisoformat(row["created_at"])),
                                  "address": delivered_to.get(key), "tracking": tracking.timeline(datetime.fromisoformat(row["created_at"])),
                                  "mandate_total_paise": row["max_total_paise"], "mandate_left_paise": row["max_total_paise"] - row["spent_paise"], "items": []}
            item = saved.get(product.source_url or "", {})
            purchases[key]["total_paise"] += row["amount_paise"]
            purchases[key]["items"].append({
                "name": display_title(product.name), "seller": _seller_name(product), "quantity": row["quantity"],
                "price_paise": product.price_paise, "category": item.get("category", product.category),
                "item_id": item.get("item_id"), "image_url": item.get("image_url")})
        return list(purchases.values())

    def wallet_snapshot(self) -> list[dict]:
        """The demo money in each of the user's bank accounts, and how much of its 30-day cap is used."""
        output = []
        with database() as conn:
            for wallet in self.payment_rail.wallet_snapshot(self.user_id):
                account = get_account(self.user_id, wallet["bank_account_id"])
                if account:
                    spent, _ = recent_spending(conn, account["account_id"], now_utc())
                    output.append({**wallet, "spent_30_days_paise": spent, "limit_left_paise": max(0, account["limit_cap_paise"] - spent)})
        return output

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
