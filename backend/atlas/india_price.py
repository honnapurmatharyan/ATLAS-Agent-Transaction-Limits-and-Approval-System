"""Conservative INR-only price hint extraction for simulation previews."""
import re
from decimal import Decimal, InvalidOperation

_PRICE = re.compile(
    r"(?:₹|\bINR\b|\bRs\.?\s*)\s*"
    r"([0-9]+(?:(?:[,\s][0-9]{2,3})+)?(?:\.[0-9]{1,2})?)",
    re.IGNORECASE,
)


def extract_indicative_inr_paise(text: str) -> int | None:
    """Return the first explicitly INR-marked amount; never infer from a bare number."""
    match = _PRICE.search(text)
    if not match:
        return None
    try:
        rupees = Decimal(match.group(1).replace(",", "").replace(" ", ""))
    except InvalidOperation:
        return None
    if not 0 < rupees <= 1_000_000:
        return None
    return int(rupees * 100)
