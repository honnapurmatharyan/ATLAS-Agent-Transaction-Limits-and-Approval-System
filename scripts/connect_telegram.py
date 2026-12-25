"""Saves your Telegram bot's token in backend/.env, after checking it with Telegram.

Run it with "Connect Telegram.cmd" in the ATLAS folder. The token is not shown while you paste it.
"""
import sys
from getpass import getpass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from atlas import telegram  # noqa: E402


def save(token: str, path: Path) -> None:
    """Put the token in the file, keeping every other line as it is."""
    lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    kept = [line for line in lines if not line.replace("export ", "").strip().startswith(telegram.TOKEN_NAME)]
    path.write_text("\n".join([*kept, f"{telegram.TOKEN_NAME}={token}", ""]), encoding="utf-8")


def main() -> int:
    print("\nConnect ATLAS to your Telegram bot\n")
    print("Copy the token that @BotFather gave you. Paste it here with a right-click, then press Enter.")
    print("Nothing appears while you paste. That is on purpose.\n")
    token = getpass("Token: ").strip()
    if not telegram.TOKEN_SHAPE.fullmatch(token):
        print("\nThat does not look like a bot token. It has numbers, a colon, then letters. Nothing was saved.")
        return 1
    try:
        name = telegram.call(token, "getMe")["username"]
    except (telegram.TelegramError, KeyError, TypeError):
        print("\nTelegram did not accept this token, or there is no internet. Nothing was saved.")
        return 1
    save(token, telegram.ENV_PATH)
    print(f"\nSaved. Your bot is @{name}.")
    print("Press Start in the bot, then open your account page in ATLAS and confirm that it is you.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
