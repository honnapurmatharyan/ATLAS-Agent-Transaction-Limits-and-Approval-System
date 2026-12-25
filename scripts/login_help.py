"""Shows a login code in this window, for when Telegram cannot be used.

Run it with "ATLAS login help.cmd" in the ATLAS folder. It needs this laptop's own Windows account, because
the profiles are encrypted for it. The ATLAS website can neither run it nor show the code.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from pydantic import ValidationError  # noqa: E402

from atlas.database import append_audit_event, database  # noqa: E402
from atlas.profile_store import code_for_owner  # noqa: E402
from atlas.schemas import SignIn  # noqa: E402


def main() -> int:
    print("\nATLAS login help\n")
    print("First open ATLAS, type your name and number, and press Get a code. Leave that page open.\n")
    try:
        phone = SignIn(full_name="Login Help", phone=input("The phone number you typed there: ")).phone
    except ValidationError:
        print("\nThat is not a 10-digit mobile number.")
        return 1
    code = code_for_owner(phone)
    if code is None:
        print("\nNo login is waiting for this number. Press Get a code in ATLAS, then run this again.")
        return 1
    with database() as conn:
        append_audit_event(conn, "login_code_shown_to_owner", None, None, "allowed", {})
    print(f"\nYour login code is {code}. Type it in ATLAS within 5 minutes.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
