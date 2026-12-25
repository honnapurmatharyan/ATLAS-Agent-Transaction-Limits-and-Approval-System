import re
from datetime import datetime
from enum import StrEnum

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .bank_store import LIMIT_CAP_PAISE
from .banks import BANK_NAMES
from .categories import CATEGORIES, canonical_category


def _known_category(value: str) -> str:
    category = canonical_category(value.strip())
    if not category:
        raise ValueError("Category cannot be blank")
    if category not in CATEGORIES:
        raise ValueError("Unsupported category. Choose one of: " + ", ".join(CATEGORIES))
    return category


DEMO_SELLER = "Atlas Demo Store"


class DecisionStatus(StrEnum):
    PENDING_REVIEW = "pending_review"
    APPROVED = "approved"
    REJECTED = "rejected"
    BLOCKED = "blocked"


class MandateStatus(StrEnum):
    ACTIVE = "active"
    REVOKED = "revoked"
    EXPIRED = "expired"


class MandateCreate(BaseModel):
    bank_account_id: str = Field(max_length=64)
    # The account's own cap, by its type, is checked in service.create_mandate.
    max_total_paise: int = Field(gt=0, le=max(LIMIT_CAP_PAISE.values()))
    max_per_transaction_paise: int = Field(gt=0, le=max(LIMIT_CAP_PAISE.values()))
    duration_days: int = Field(ge=1, le=90)
    approved_sellers: list[str] = Field(default_factory=lambda: ["Atlas Demo Store"], max_length=60)
    # Sellers outside the trusted list may be included only when the user explicitly
    # acknowledges each one. Look-alike/blocked sellers are always rejected.
    acknowledged_unknown_sellers: list[str] = Field(default_factory=list, max_length=60)
    # An active limit on the same account that this one takes the place of, in one step.
    replaces_mandate_id: str | None = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def per_transaction_must_fit_total(self):
        def host(value: str) -> str:
            value = value.strip()
            return value if value == DEMO_SELLER else value.lower().rstrip(".")
        self.approved_sellers = list(dict.fromkeys(host(s) for s in self.approved_sellers if s.strip()))
        self.acknowledged_unknown_sellers = [host(s) for s in self.acknowledged_unknown_sellers if s.strip()]
        if self.max_per_transaction_paise > self.max_total_paise:
            raise ValueError("Per-transaction limit cannot exceed total mandate limit")
        return self


class Mandate(BaseModel):
    mandate_id: str
    bank_account_id: str | None = None
    max_total_paise: int
    max_per_transaction_paise: int
    amount_spent_paise: int
    reserve_remaining_paise: int
    released_paise: int
    approved_sellers: list[str]
    status: MandateStatus
    created_at: datetime
    expires_at: datetime
    revoked_at: datetime | None = None


class PurchaseIntent(BaseModel):
    category: str = Field(min_length=1, max_length=80)
    required_features: list[str] = Field(default_factory=list, max_length=12)
    max_price_paise: int = Field(gt=0, le=100_000_000)

    @model_validator(mode="after")
    def normalize_features(self):
        cleaned = [feature.strip() for feature in self.required_features if feature.strip()]
        self.required_features = list(dict.fromkeys(cleaned))
        self.category = _known_category(self.category)
        return self


class PurchaseRequest(BaseModel):
    mandate_id: str
    request: str = Field(min_length=3, max_length=1000)
    intent: PurchaseIntent
    candidate_id: str | None = None
    # What the user saw and agreed to. It never sets the price: it must equal the one ATLAS holds.
    confirmed_price_paise: int | None = Field(default=None, gt=0, le=100_000_000)
    price_checked_by_user: bool = False
    selected_options: str | None = Field(default=None, max_length=160)
    simulation_checkout: bool = False

    @model_validator(mode="after")
    def live_candidate_requires_price_confirmation(self):
        if self.candidate_id and not self.simulation_checkout and not self.price_checked_by_user:
            raise ValueError("Review and confirm the product details before creating a live-product proposal")
        if self.candidate_id and not self.simulation_checkout and not (self.selected_options and self.selected_options.strip()):
            raise ValueError("Enter the exact color, size, model, or other option you selected on the official page")
        if self.selected_options is not None:
            self.selected_options = self.selected_options.strip() or None
        if not self.candidate_id and self.confirmed_price_paise is not None:
            raise ValueError("A confirmed live price requires a selected search result")
        return self


class ProductSearchRequest(BaseModel):
    request: str = Field(min_length=3, max_length=500)
    max_price_paise: int = Field(gt=0, le=100_000_000)
    category: str = Field(min_length=1, max_length=80)
    required_features: list[str] = Field(default_factory=list, max_length=12)
    # False returns keyword-ranked results at once; the AI can then rerank them via /api/agent/rerank.

    @model_validator(mode="after")
    def normalize_search_intent(self):
        self.category = _known_category(self.category)
        self.required_features = list(dict.fromkeys(
            feature.strip() for feature in self.required_features if feature.strip()
        ))
        if any(len(feature) > 80 for feature in self.required_features):
            raise ValueError("Each required feature must be 80 characters or fewer")
        return self


class ProductSearchResult(BaseModel):
    candidate_id: str
    title: str
    url: str
    snippet: str
    score: float | None = None
    rank_score: int = Field(ge=0, le=100)
    category_match: bool
    matched_features: list[str]
    missing_features: list[str]
    ranking_reasons: list[str]
    price_status: Literal["unverified"] = "unverified"
    indicative_price_paise: int | None = Field(default=None, gt=0)
    allowlisted_site: str  # seller display name (kept for API compatibility)
    seller_trust: Literal["trusted", "unknown"] = "trusted"
    seller_trust_reason: str = ""
    one_product: bool = True  # False for a list, review or search page: nothing on it can be bought


class AgentPick(ProductSearchResult):
    agent_reason: str = Field(max_length=300)


class AgentSearchResult(BaseModel):
    """The shopping agent's recommendations. Advisory only; never an authorization."""
    mode: Literal["llm", "fallback", "keyword"]
    fallback_reason: str | None = None
    queries: list[str]
    summary: str
    picks: list[AgentPick]
    candidates: list[ProductSearchResult]


class BrowseItem(BaseModel):
    """A saved product shown while browsing. Not a candidate: it cannot be proposed until chosen."""
    item_id: str
    name: str
    url: str
    seller: str
    image_url: str | None = None
    indicative_price_paise: int | None = Field(default=None, gt=0)


class BrowseCategory(BaseModel):
    category: str
    items: list[BrowseItem]
    fetched_at: datetime | None = None


class FindPrevious(BaseModel):
    """What the last chat request was read as, so "cheaper" or "in red" can adjust it."""
    category: str = Field(min_length=1, max_length=80)
    brand: str | None = Field(default=None, max_length=60)
    required_features: list[str] = Field(default_factory=list, max_length=6)
    max_price_rupees: int | None = Field(default=None, gt=0, le=1_000_000)
    search_text: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def known_category(self):
        self.category = _known_category(self.category)
        return self


class FindRequest(BaseModel):
    request: str = Field(min_length=2, max_length=500)
    previous: FindPrevious | None = None


class FoundItem(BrowseItem):
    category: str


class FindResult(FindPrevious):
    total: int
    items: list[FoundItem]


class BrowseCover(BaseModel):
    category: str
    item_count: int
    image_url: str | None = None


class BrowseChoice(ProductSearchResult):
    capture_source: Literal["browse"] = "browse"


class AgentRerankRequest(ProductSearchRequest):
    """Ask the AI to pick from candidates a previous search stored (it runs no new search)."""
    candidate_ids: list[str] = Field(min_length=1, max_length=30)


class AgentRerankResult(BaseModel):
    """AI picks among stored candidates. Advisory only; on failure picks is empty."""
    mode: Literal["llm", "fallback"]
    fallback_reason: str | None = None
    summary: str = ""
    picks: list[AgentPick]


class AgentIntentRequest(BaseModel):
    request: str = Field(min_length=3, max_length=500)


class AgentIntentSuggestion(BaseModel):
    """Suggested intent for the user to review, edit, and apply. Not binding by itself."""
    mode: Literal["llm", "fallback"]
    fallback_reason: str | None = None
    category: str
    required_features: list[str] = Field(max_length=6)
    max_price_rupees: int | None = Field(default=None, gt=0, le=1_000_000)
    # The brand the sentence names, spelled properly ("wild craft" -> "Wildcraft"), if any.
    brand: str | None = Field(default=None, max_length=60)
    # The sentence as search words: the price phrase removed and the brand spelled properly.
    search_text: str = Field(default="", max_length=500)
    summary: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def known_category(self):
        self.category = _known_category(self.category)
        return self


class CartCaptureInput(BaseModel):
    """What the extension observed on an official product page. Untrusted page data."""
    url: str = Field(min_length=12, max_length=2000)
    title: str = Field(min_length=1, max_length=240)
    page_price_paise: int | None = Field(default=None, gt=0, le=100_000_000)
    price_text: str = Field(default="", max_length=120)
    price_origin: Literal["json-ld", "meta", "page-text", "user", "none"] = "none"
    selected_options: str = Field(default="", max_length=160)

    @model_validator(mode="after")
    def clean(self):
        self.title = " ".join(self.title.split())
        self.selected_options = " ".join(self.selected_options.split())
        if not self.title:
            raise ValueError("A product title is required")
        return self


class ProductInspection(BaseModel):
    candidate_id: str
    status: Literal["inspected", "manual_review_required", "blocked"]
    product_name: str | None = None
    description: str | None = None
    source_url: str
    source_domain: str
    inspected_url: str | None = None
    price_paise: int | None = Field(default=None, gt=0)
    currency: str | None = None
    availability: str | None = None
    seller_name: str | None = None
    checked_at: datetime | None = None
    message: str


class ImageAnalysis(BaseModel):
    category: str
    color: str = Field(max_length=60)
    style: str = Field(max_length=100)
    features: list[str] = Field(max_length=10)
    visual_summary: str = Field(min_length=1, max_length=300)
    confidence: Literal["low", "medium", "high"]

    @model_validator(mode="after")
    def known_category(self):
        self.category = _known_category(self.category)
        return self


class Product(BaseModel):
    product_id: str
    name: str
    category: str
    description: str
    seller: str
    price_paise: int
    image_url: str | None = None
    tags: list[str] = Field(default_factory=list)
    source_candidate_id: str | None = None
    source_url: str | None = None
    source_domain: str | None = None
    allowlisted_site: str | None = None
    candidate_created_at: datetime | None = None
    inspected_at: datetime | None = None
    listed_seller_name: str | None = None
    inspection_status: Literal["inspected", "manual_review_required"] | None = None
    inspection_url: str | None = None
    selected_options: str | None = Field(default=None, max_length=160)
    simulation_only: bool = False
    capture_source: Literal["extension", "browse"] | None = None
    page_price_paise: int | None = None
    seller_trust: Literal["trusted", "unknown", "blocked"] | None = None


class ReviewProposal(BaseModel):
    proposal_id: str
    mandate_id: str
    request: str
    intent: PurchaseIntent
    product: Product
    policy_status: DecisionStatus
    reason_codes: list[str]
    created_at: datetime
    quantity: int = 1


class ReviewOrder(BaseModel):
    """Everything in the cart as one payment. It is approved or refused as a whole."""
    order_id: str
    mandate_id: str
    total_paise: int
    policy_status: DecisionStatus
    reason_codes: list[str]
    items: list[ReviewProposal]


class OrderCreate(BaseModel):
    mandate_id: str = Field(max_length=64)


class CartAdd(BaseModel):
    category: str = Field(min_length=1, max_length=80)
    item_id: str = Field(min_length=1, max_length=64)
    options: str | None = Field(default=None, max_length=160)


class CartQuantity(BaseModel):
    quantity: int = Field(ge=0, le=5)


class CartItem(BaseModel):
    cart_item_id: str
    category: str
    item_id: str
    name: str
    seller: str
    url: str | None
    image_url: str | None
    options: str
    quantity: int
    price_paise: int | None  # null when ATLAS holds no price, so the item cannot be paid for
    available: bool


class Cart(BaseModel):
    items: list[CartItem]
    count: int
    total_paise: int


class PurchasedItem(BaseModel):
    name: str
    seller: str
    quantity: int
    price_paise: int  # of one piece
    category: str
    # Null once the product has left the saved list.
    item_id: str | None
    image_url: str | None


class AddressInput(BaseModel):
    """A delivery address. Nothing is shipped to it."""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    full_name: str = Field(max_length=80)
    phone: str = Field(max_length=20)
    line1: str = Field(max_length=100)
    line2: str = Field(default="", max_length=100)
    landmark: str = Field(default="", max_length=60)
    city: str = Field(max_length=50)
    state: str = Field(max_length=50)
    pincode: str
    label: Literal["Home", "Work", "Other"] = "Home"

    @field_validator("full_name", "line1", "line2", "landmark", "city", "state")
    @classmethod
    def one_line(cls, value: str) -> str:
        return " ".join(value.split())

    @field_validator("full_name")
    @classmethod
    def a_name(cls, value: str) -> str:
        return _person_name(value)

    @field_validator("phone")
    @classmethod
    def a_mobile(cls, value: str) -> str:
        return _indian_mobile(value)

    @field_validator("line1", "city", "state")
    @classmethod
    def not_empty(cls, value: str, info) -> str:
        if len(value) < 2:
            raise ValueError({"line1": "Enter the house and street", "city": "Enter the city", "state": "Enter the state"}[info.field_name])
        return value

    @field_validator("pincode")
    @classmethod
    def six_digits(cls, value: str) -> str:
        pincode = re.sub(r"\s", "", value)
        if not re.fullmatch(r"[1-9][0-9]{5}", pincode):
            raise ValueError("Enter the 6-digit PIN code")
        return pincode


class Address(AddressInput):
    address_id: str


class TrackingStep(BaseModel):
    key: Literal["ordered", "packed", "shipped", "out_for_delivery", "delivered"]
    title: str
    detail: str
    at: datetime  # also for steps still to come
    done: bool


class Tracking(BaseModel):
    """A pretend delivery that runs by itself within minutes."""
    status: str  # the key of the latest finished step
    simulated: Literal[True] = True
    expected_at: datetime
    steps: list[TrackingStep]


class Purchase(BaseModel):
    """One approved payment, for one product or a whole cart."""
    purchase_id: str
    paid_at: datetime
    bank_account_id: str | None
    account_ending: str | None  # null when the account was removed
    total_paise: int
    bill_no: str
    mandate_total_paise: int
    mandate_left_paise: int  # right after this payment
    simulated: Literal[True] = True
    items: list[PurchasedItem]
    address: AddressInput | None  # the copy made at payment; null for payments from before addresses existed
    tracking: Tracking


class UserMessage(BaseModel):
    message_id: str
    body: str
    channel: Literal["queued", "screen", "telegram"]
    created_at: datetime


class ReviewAction(BaseModel):
    action: str = Field(pattern="^(approve|reject)$")
    address_id: str | None = Field(default=None, max_length=64)  # needed to approve


def _indian_mobile(value: str) -> str:
    match = re.fullmatch(r"(?:\+91|91|0)?([6-9][0-9]{9})", re.sub(r"[\s-]", "", value))
    if not match:
        raise ValueError("Enter a 10-digit mobile number")
    return match[1]


def _person_name(value: str) -> str:
    name = " ".join(value.split())
    if len(name) < 2 or any(ch.isdigit() for ch in name):
        raise ValueError("Enter your name in letters")
    return name


class ProfileName(BaseModel):
    full_name: str = Field(max_length=80)

    @field_validator("full_name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        return _person_name(value)


class SignIn(ProfileName):
    phone: str = Field(max_length=20)

    @field_validator("phone")
    @classmethod
    def indian_mobile(cls, value: str) -> str:
        return _indian_mobile(value)


class LoginCode(BaseModel):
    """The code itself is never part of an answer.

    code: it was sent to the owner's Telegram. connect: no Telegram is connected yet. failed: Telegram could not be used."""
    step: Literal["code", "connect", "failed"]
    challenge: str
    resend_in: int


class TelegramPerson(BaseModel):
    person_id: str
    name: str
    username: str | None


class TelegramStatus(BaseModel):
    """bot is None when no working token is saved. people wrote to the bot and may be the owner; empty once connected."""
    bot: str | None
    linked: bool
    mine: bool = False  # this profile connected it, so it may disconnect it
    people: list[TelegramPerson] = Field(default_factory=list)


class TelegramConnect(BaseModel):
    person_id: str = Field(max_length=64)


class CodeEntry(BaseModel):
    challenge: str = Field(max_length=100)
    code: str = Field(max_length=20)

    @field_validator("code")
    @classmethod
    def six_digits(cls, value: str) -> str:
        code = re.sub(r"\s", "", value)
        if not re.fullmatch(r"[0-9]{6}", code):
            raise ValueError("Enter the 6-digit code")
        return code


class BankAccountCreate(BaseModel):
    """There is deliberately no account number or IFSC here, and unknown fields are refused:
    ATLAS makes them up, so a real bank account can never be sent."""
    model_config = ConfigDict(extra="forbid")
    bank_name: str
    account_type: Literal["savings", "current"]

    @field_validator("bank_name")
    @classmethod
    def listed_bank_only(cls, value: str) -> str:
        if value not in BANK_NAMES:
            raise ValueError("Choose a bank from the list")
        return value


class BankAccount(BaseModel):
    account_id: str
    bank_name: str
    account_type: Literal["savings", "current"]
    account_number: str
    ifsc: str
    limit_cap_paise: int
    created_at: datetime


class Me(BaseModel):
    full_name: str
    phone: str
    created_at: datetime
    bank_accounts: list[BankAccount]


class PurchaseResult(BaseModel):
    proposal_id: str | None = None
    order_id: str | None = None
    status: DecisionStatus
    message: str
    simulated_transaction_id: str | None = None


class WalletSnapshot(BaseModel):
    account_id: str
    bank_account_id: str
    owner_name: str
    balance_paise: int
    reserved_paise: int
    available_paise: int
    account_type: str
    spent_30_days_paise: int = 0
    limit_left_paise: int = 0  # the largest limit the account can have now


class LedgerEntry(BaseModel):
    entry_id: str
    reference_id: str
    account_id: str
    owner_name: str
    entry_type: str
    amount_paise: int
    balance_delta_paise: int
    reserved_delta_paise: int
    created_at: datetime

