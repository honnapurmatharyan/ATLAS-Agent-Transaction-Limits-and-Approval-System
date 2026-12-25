"""Signing in, separate profiles, pretend bank accounts, and one user trying to reach another's data."""
import os
import tempfile
import traceback
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from atlas import bank_store, database, messages, profile_store, telegram
from atlas.banks import BANK_NAMES
from atlas.main import PUBLIC_PATHS, app

ASHA = {"full_name": "Asha Rao", "phone": "9000000001"}
RAVI = {"full_name": "Ravi Nair", "phone": "9000000002"}
LIMIT = {"max_total_paise": 500_000, "max_per_transaction_paise": 300_000, "duration_days": 30}
ACCOUNT = {"bank_name": "HDFC Bank", "account_type": "savings"}
DEMO_PURCHASE = {"request": "Find a black backpack with laptop compartment",
                 "intent": {"category": "backpack", "required_features": [], "max_price_paise": 300_000}}

REAL_CALL = telegram.call


@unittest.skipUnless(os.name == "nt", "DPAPI is Windows-specific")
class AccountTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=database.DATA_DIR)
        folder = Path(self.temp.name)
        for module, name, file in ((database, "DB_PATH", "atlas.sqlite3"), (profile_store, "PROFILE_DB_PATH", "profile.sqlite3"),
                                   (bank_store, "BANK_DB_PATH", "bank.sqlite3")):
            patcher = patch.object(module, name, folder / file)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.addCleanup(self.temp.cleanup)
        env = patch.object(telegram, "ENV_PATH", folder / "test.env")  # never the real bot
        env.start()
        self.addCleanup(env.stop)
        self.folder = folder
        self.pretend_telegram()
        database.initialize_database()
        profile_store.initialize_profile_store()
        bank_store.initialize_bank_store()

    def login(self, who):
        client = TestClient(app)
        response = self.enter(client, self.code(client, who))
        self.assertEqual(response.status_code, 200, response.text)
        return client

    def pretend_telegram(self):
        """self.sent holds (chat, text) for every message; self.receive() puts one from a person in the bot's queue."""
        self.sent, self.waiting, self.telegram_error = [], [], None

        def call(token, method, **data):
            if method == "getMe":
                return {"username": "atlas_test_bot"}
            if method == "getUpdates":
                return [u for u in self.waiting if u["update_id"] >= data["offset"]]
            if self.telegram_error:
                raise self.telegram_error
            self.sent.append((data["chat_id"], data["text"]))
        telegram.ENV_PATH.write_text("OTHER=1\nTELEGRAM_BOT_TOKEN=123456789:" + "x" * 35)
        for patcher in (patch.object(telegram, "call", call), patch.object(telegram, "_next_update", 0), patch.dict(telegram._names, clear=True)):
            patcher.start()
            self.addCleanup(patcher.stop)

    def receive(self, sender, kind="private", **message):
        chat = sender if kind == "private" else -5
        self.waiting.append({"update_id": len(self.waiting) + 1,
                             "message": {"from": {"id": sender}, "chat": {"id": chat, "type": kind}, **message}})

    def share(self, client, sent, who):
        """The person behind this number shares it with the bot. Their Telegram id is the number itself."""
        self.receive(int(who["phone"]), contact={"phone_number": "91" + who["phone"], "user_id": int(who["phone"])})
        return self.status(client, sent)

    def status(self, client, sent):
        return client.post("/api/auth/code/status", json={"challenge": sent["challenge"]}).json()["step"]

    def last_code(self):
        return self.sent[-1][1].split()[1]

    def code(self, client, who=ASHA):
        """Ask for a code, sharing the number when needed. The code is read from the person's own chat."""
        response = client.post("/api/auth/code", json=who)
        self.assertEqual(response.status_code, 200, response.text)
        sent = response.json()
        if sent["step"] == "connect":
            self.assertEqual(self.share(client, sent, who), "code")
        self.assertEqual(self.sent[-1][0], int(who["phone"].replace(" ", "")[-10:]))
        self.assertNotIn(self.last_code(), response.text)
        return {**sent, "code": self.last_code()}

    def enter(self, client, sent, code=None):
        return client.post("/api/auth/login", json={"challenge": sent["challenge"], "code": code or sent["code"]})

    def later(self, **time):
        """Pretend every code was asked for this long ago."""
        with profile_store._connect() as conn:
            for row in conn.execute("SELECT challenge_hash,created_at,expires_at FROM login_codes").fetchall():
                moved = [(datetime.fromisoformat(row[c]) - timedelta(**time)).isoformat() for c in ("created_at", "expires_at")]
                conn.execute("UPDATE login_codes SET created_at=?,expires_at=? WHERE challenge_hash=?", (*moved, row["challenge_hash"]))

    def account(self, client, kind="savings"):
        response = client.post("/api/bank-accounts", json={**ACCOUNT, "account_type": kind})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["account_id"]

    def limit(self, client, account_id, rupees):
        return client.post("/api/mandates", json={"bank_account_id": account_id, "max_total_paise": rupees * 100,
                                                  "max_per_transaction_paise": rupees * 100, "duration_days": 30})

    def balances(self, client):
        return {w["bank_account_id"]: w["balance_paise"] for w in client.get("/api/wallet").json()}

    def test_every_other_endpoint_needs_a_login(self):
        client, checked = TestClient(app), 0
        for path, methods in app.openapi()["paths"].items():
            if path in PUBLIC_PATHS:
                continue
            for method in methods:
                with self.subTest(path=path, method=method):
                    response = client.request(method, path.replace("{", "").replace("}", ""), json={})
                    self.assertEqual(response.status_code, 401)
                    checked += 1
        self.assertGreater(checked, 20)

    def test_made_up_or_expired_or_ended_sessions_are_refused(self):
        client = TestClient(app, cookies={"atlas_session": "made-up"})
        self.assertEqual(client.get("/api/me").status_code, 401)
        client = self.login(ASHA)
        token = client.cookies["atlas_session"]
        with profile_store._connect() as conn:
            conn.execute("UPDATE sessions SET expires_at=?", ((datetime.now(UTC) - timedelta(seconds=1)).isoformat(),))
        self.assertEqual(client.get("/api/me").status_code, 401)
        client = self.login(ASHA)
        token = client.cookies["atlas_session"]
        client.post("/api/auth/logout")
        self.assertEqual(TestClient(app, cookies={"atlas_session": token}).get("/api/me").status_code, 401)

    def test_session_cookie_is_hidden_from_page_scripts(self):
        client = TestClient(app)
        cookie = self.enter(client, self.code(client)).headers["set-cookie"].lower()
        self.assertIn("httponly", cookie)
        self.assertIn("samesite=strict", cookie)

    def test_same_phone_opens_the_same_profile_and_another_name_is_refused(self):
        self.login(ASHA).post("/api/bank-accounts", json=ACCOUNT)
        again = self.login({"full_name": " asha  RAO ", "phone": "+91 90000 00001"}).get("/api/me").json()
        self.assertEqual((again["full_name"], again["phone"], len(again["bank_accounts"])), ("Asha Rao", "9000000001", 1))
        refused = TestClient(app).post("/api/auth/code", json={**ASHA, "full_name": "Someone Else"})
        self.assertEqual(refused.status_code, 403)
        self.assertNotIn("atlas_session", refused.cookies)

    def test_renaming_changes_the_name_used_to_sign_in(self):
        self.assertEqual(self.login(ASHA).put("/api/me", json={"full_name": "Asha R"}).json()["full_name"], "Asha R")
        self.assertEqual(TestClient(app).post("/api/auth/code", json=ASHA).status_code, 403)
        self.login({**ASHA, "full_name": "Asha R"})

    def test_bad_names_and_phone_numbers_are_refused(self):
        for change in ({"phone": "12345"}, {"phone": "1234567890"}, {"phone": "90000000011"}, {"full_name": " "}, {"full_name": "4111 1111"}):
            with self.subTest(change=change):
                self.assertEqual(TestClient(app).post("/api/auth/code", json={**ASHA, **change}).status_code, 422)

    def test_a_code_works_once_and_only_for_the_browser_that_asked(self):
        client = TestClient(app)
        sent = self.code(client)
        self.assertEqual(self.enter(client, {**sent, "challenge": "made-up"}).status_code, 403)
        self.assertEqual(client.get("/api/me").status_code, 401)
        self.assertEqual(self.enter(client, sent).status_code, 200)
        self.assertEqual(self.enter(TestClient(app), sent).status_code, 403)

    def test_a_code_ends_after_five_wrong_tries_five_minutes_or_a_newer_code(self):
        client = TestClient(app)
        sent = self.code(client)
        wrong = "000000" if "000000" != sent["code"] else "111111"
        answers = [self.enter(client, sent, wrong) for _ in range(5)]
        self.assertEqual({a.status_code for a in answers}, {403})
        self.assertIn("4 tries left", answers[0].json()["detail"])
        self.assertEqual(self.enter(client, sent).status_code, 403)
        self.later(minutes=1)
        old = self.code(client)
        self.later(minutes=1)
        new = self.code(client)
        self.assertEqual(self.enter(client, old).status_code, 403)
        self.later(minutes=6)
        self.assertEqual(self.enter(client, new).status_code, 403)
        with profile_store._connect() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM profiles").fetchone()[0], 0)

    def test_codes_cannot_be_asked_for_too_often(self):
        client = TestClient(app)
        self.code(client)
        self.assertEqual(client.post("/api/auth/code", json=ASHA).status_code, 429)
        self.code(client, RAVI)
        for _ in range(4):
            self.later(seconds=31)
            self.code(client)
        self.later(seconds=31)
        self.assertEqual(client.post("/api/auth/code", json=ASHA).status_code, 429)
        self.later(minutes=15)
        self.code(client)

    def test_a_code_goes_only_to_the_telegram_account_of_the_typed_number(self):
        client = TestClient(app)
        sent = client.post("/api/auth/code", json=ASHA).json()
        self.assertEqual((sent["step"], sent["url"]), ("connect", "https://t.me/atlas_test_bot?start=login"))
        self.assertTrue(sent["qr"].startswith("data:image/svg+xml"))
        asha, other = int(ASHA["phone"]), 77
        own = {"phone_number": "+91" + ASHA["phone"], "user_id": asha}
        self.receive(other, text="/start login")
        self.receive(other, contact=own)  # Asha's contact, forwarded by someone else
        self.receive(other, contact={"phone_number": own["phone_number"]})  # typed into an address book
        self.receive(other, contact={"phone_number": "91" + RAVI["phone"], "user_id": other})  # not the number typed
        self.receive(other, contact={"phone_number": "1" + ASHA["phone"], "user_id": other})  # another country
        self.receive(asha, "group", contact=own)
        self.assertEqual(self.status(client, sent), "connect")
        self.assertEqual({chat for chat, _ in self.sent}, {other})
        self.assertFalse(any("login code. It works" in text for _, text in self.sent))
        self.assertEqual(self.enter(client, sent, "000000").status_code, 403)

        self.assertEqual(self.share(client, sent, ASHA), "code")
        self.assertEqual(self.sent[-1][0], asha)
        self.assertEqual(self.enter(client, sent, self.last_code()).status_code, 200)
        self.later(minutes=1)
        self.assertEqual(client.post("/api/auth/code", json=ASHA).json()["step"], "code")  # no sharing the second time

    def test_nothing_shows_the_code_when_telegram_fails(self):
        self.login(ASHA)
        self.later(minutes=1)
        self.telegram_error = telegram.TelegramError("down", unsent=True)
        client = TestClient(app)
        answer = client.post("/api/auth/code", json=ASHA)
        self.assertEqual(answer.json()["step"], "failed")
        code = profile_store.code_for_owner(ASHA["phone"])  # the script on this laptop still works
        self.assertNotIn(code, answer.text)
        self.assertEqual(self.enter(client, answer.json(), code).status_code, 200)
        self.assertIsNone(profile_store.code_for_owner(ASHA["phone"]))

        telegram.ENV_PATH.write_text("")
        self.assertEqual(TestClient(app).post("/api/auth/code", json=RAVI).json()["step"], "failed")

    def test_blocking_the_bot_means_sharing_the_number_again(self):
        self.login(ASHA)
        self.later(minutes=1)
        self.telegram_error = telegram.TelegramError("blocked", refused=True)
        client = TestClient(app)
        sent = client.post("/api/auth/code", json=ASHA).json()
        self.assertEqual(sent["step"], "connect")
        self.telegram_error = None
        self.assertEqual(self.share(client, sent, ASHA), "code")
        self.assertEqual(self.enter(client, sent, self.last_code()).status_code, 200)

    def test_connecting_and_disconnecting_on_the_profile_page(self):
        client = self.login(ASHA)
        self.assertTrue(client.get("/api/telegram").json()["linked"])
        client.delete("/api/telegram")
        self.assertFalse(client.get("/api/telegram").json()["linked"])
        self.limit(client, self.account(client), 1_000)
        self.assertEqual([m["channel"] for m in client.get("/api/messages").json()], ["screen"])
        own = {"phone_number": "91" + ASHA["phone"], "user_id": int(ASHA["phone"])}
        client.post("/api/telegram/link")
        self.receive(5, contact={"phone_number": "91" + RAVI["phone"], "user_id": 5})
        self.assertFalse(client.get("/api/telegram").json()["linked"])
        self.receive(own["user_id"], contact=own)
        self.assertTrue(client.get("/api/telegram").json()["linked"])

    def test_the_bot_token_is_never_in_an_error(self):
        token = "123456789:" + "s" * 35
        with patch.object(telegram, "urlopen", side_effect=OSError(token)), self.assertRaises(telegram.TelegramError) as caught:
            REAL_CALL(token, "getMe")
        self.assertNotIn(token, "".join(traceback.format_exception(caught.exception)).split("TelegramError:")[-1])

    def test_a_payment_sends_what_is_left_and_then_a_bill(self):
        client, other = self.login(ASHA), self.login(RAVI)
        mandate = self.limit(client, self.account(client), 10_000).json()["mandate_id"]
        price = 0
        for _ in range(2):
            proposal = client.post("/api/proposals", json={**DEMO_PURCHASE, "mandate_id": mandate}).json()
            client.post(f"/api/proposals/{proposal['proposal_id']}/review", json={"action": "approve"})
            price = proposal["product"]["price_paise"]
        one, two, left = (messages.rupees(p) for p in (price, 2 * price, 1_000_000 - 2 * price))
        self.assertEqual({chat for chat, _ in self.sent[-5:]}, {int(ASHA["phone"])})
        paid, bill = [text for _, text in self.sent[-2:]]
        self.assertTrue(paid.startswith("<b>ATLAS demo: payment done</b>\n"))
        for line in ("Mandate: ₹10,000", f"Spent before: {one}", f"Paid now: {one}", f"Left: {left}", "Not real money."):
            self.assertIn(line, paid.split("\n"))
        bought = client.get("/api/purchases").json()
        self.assertEqual([(p["mandate_total_paise"], p["mandate_left_paise"]) for p in bought], [(1_000_000, 1_000_000 - 2 * price), (1_000_000, 1_000_000 - price)])
        for line in ("<b>ATLAS DEMO BILL</b>", f"Bill no. {bought[0]['bill_no']}", f"1. {proposal['product']['name']}", f"Seller: {bought[0]['items'][0]['seller']}",
                     f"1 × {one} = {one}", f"Total: {one}"):
            self.assertIn(line, bill.split("\n"))
        self.assertIn("not an invoice from the seller", bill)
        told = client.get("/api/messages").json()
        self.assertTrue(told[0]["body"].startswith(messages.BILL_TITLE))
        self.assertEqual({m["channel"] for m in told}, {"telegram"})
        self.assertFalse(any("HDFC" in m["body"] for m in told))
        self.assertEqual(other.get("/api/messages").json(), [])

    def test_the_largest_bill_fits_in_one_message_and_names_cannot_add_markup(self):
        items = [("<b>Bag & more</b> " * 20, "Seller" * 20, "Red" * 50, 5, 9_999_999)] * 20
        with database.database() as conn:
            messages.record_bill(conn, "someone", number="ATL-1", paid_at=datetime.now(UTC), items=items, account="account ending 0001")
            body = conn.execute("SELECT body FROM messages").fetchone()[0]
        self.assertLess(len(body), 4096)
        telegram.write(5, body)
        self.assertNotIn("<b>Bag", self.sent[-1][1])

    def test_only_a_message_that_never_left_is_sent_again(self):
        for error, tries in ((telegram.TelegramError("x", unsent=True), 3), (telegram.TelegramError("x"), 1)):
            with patch.object(telegram, "call", side_effect=error) as call, self.assertRaises(telegram.TelegramError):
                telegram.write(5, "hello", tries=3)
            self.assertEqual(call.call_count, tries)

    def test_a_user_can_add_several_bank_accounts_up_to_the_cap(self):
        client = self.login(ASHA)
        added = [client.post("/api/bank-accounts", json=ACCOUNT).json() for _ in range(bank_store.MAX_ACCOUNTS)]
        self.assertEqual(len({a["account_number"] for a in added}), bank_store.MAX_ACCOUNTS)
        self.assertTrue(all(a["account_number"].startswith("0000") and a["ifsc"].startswith("DEMO0") for a in added))
        self.assertEqual(client.post("/api/bank-accounts", json=ACCOUNT).status_code, 409)
        self.assertEqual(client.delete(f"/api/bank-accounts/{added[0]['account_id']}").status_code, 200)
        self.assertEqual(len(client.get("/api/me").json()["bank_accounts"]), bank_store.MAX_ACCOUNTS - 1)

    def test_real_bank_details_cannot_be_sent(self):
        client = self.login(ASHA)
        for extra in ({"account_number": "123456789012"}, {"ifsc": "ABCD0123456"}, {"pin": "1234"},
                      {"bank_name": "Made Up Bank"}):
            with self.subTest(extra=extra):
                self.assertEqual(client.post("/api/bank-accounts", json={**ACCOUNT, **extra}).status_code, 422)
        self.assertEqual(client.get("/api/me").json()["bank_accounts"], [])

    def test_one_user_cannot_see_or_use_anything_of_another(self):
        asha, ravi = self.login(ASHA), self.login(RAVI)
        account, own = self.account(asha), self.account(ravi)
        limit = asha.post("/api/mandates", json={**LIMIT, "bank_account_id": account}).json()["mandate_id"]
        proposal = asha.post("/api/proposals", json={**DEMO_PURCHASE, "mandate_id": limit}).json()
        self.assertEqual(proposal["policy_status"], "pending_review")

        self.assertEqual([a["account_id"] for a in ravi.get("/api/me").json()["bank_accounts"]], [own])
        self.assertEqual(self.limit(ravi, account, 100).status_code, 404)
        self.assertEqual(ravi.get("/api/mandates").json(), [])
        self.assertEqual(ravi.delete(f"/api/bank-accounts/{account}").status_code, 404)
        self.assertEqual(ravi.post(f"/api/mandates/{limit}/revoke").status_code, 404)
        self.assertEqual(ravi.post("/api/proposals", json={**DEMO_PURCHASE, "mandate_id": limit}).status_code, 404)
        for action in ("approve", "reject"):
            self.assertEqual(ravi.post(f"/api/proposals/{proposal['proposal_id']}/review", json={"action": action}).status_code, 404)
        self.assertNotIn("mandate_created", {e["event_type"] for e in ravi.get("/api/audit").json()})

        # Asha's payment still works, and only her own money moves.
        paid = asha.post(f"/api/proposals/{proposal['proposal_id']}/review", json={"action": "approve"}).json()
        self.assertEqual(paid["status"], "approved")
        price = proposal["product"]["price_paise"]
        self.assertEqual([w["balance_paise"] for w in asha.get("/api/wallet").json()], [2_000_000 - price])
        self.assertEqual([(w["balance_paise"], w["reserved_paise"]) for w in ravi.get("/api/wallet").json()], [(2_000_000, 0)])
        self.assertEqual([e["entry_type"] for e in ravi.get("/api/wallet/ledger").json()], ["SIMULATED_INITIAL_CREDIT"])

    def test_the_limit_cap_depends_on_the_account_type(self):
        client = self.login(ASHA)
        savings, current = self.account(client), self.account(client, "current")
        refused = self.limit(client, savings, 10_001)
        self.assertEqual((refused.status_code, refused.json()["detail"]), (409, "The limit on a savings account can be at most ₹10,000."))
        self.assertEqual(self.limit(client, savings, 10_000).status_code, 200)
        self.assertEqual(self.limit(client, savings, 1).status_code, 409)  # not a second one on top
        self.assertEqual(self.limit(client, current, 50_001).status_code, 422)
        self.assertEqual(self.limit(client, current, 50_000).status_code, 200)

    def test_a_payment_only_debits_the_account_its_limit_is_on(self):
        client = self.login(ASHA)
        savings, current = self.account(client), self.account(client, "current")
        before = self.balances(client)
        self.limit(client, savings, 5_000)
        mandate = self.limit(client, current, 5_000).json()["mandate_id"]
        proposal = client.post("/api/proposals", json={**DEMO_PURCHASE, "mandate_id": mandate}).json()
        client.post(f"/api/proposals/{proposal['proposal_id']}/review", json={"action": "approve"})
        after = self.balances(client)
        self.assertEqual(after[savings], before[savings])
        self.assertEqual(after[current], before[current] - proposal["product"]["price_paise"])

    def test_nothing_is_paid_from_a_removed_account_or_a_limit_over_the_cap(self):
        client = self.login(ASHA)
        for change, reason in (("remove", "BANK_ACCOUNT_REMOVED"), ("shrink", "LIMIT_ABOVE_ACCOUNT_CAP")):
            with self.subTest(change=change):
                account = self.account(client, "current")
                mandate = self.limit(client, account, 20_000).json()["mandate_id"]
                proposal = client.post("/api/proposals", json={**DEMO_PURCHASE, "mandate_id": mandate}).json()
                self.assertEqual(proposal["policy_status"], "pending_review")
                before = self.balances(client)
                with bank_store._connect() as conn:  # behind the app's back, so only the check at approval can stop it
                    conn.execute("DELETE FROM bank_accounts WHERE account_id=?" if change == "remove"
                                 else "UPDATE bank_accounts SET account_type='savings' WHERE account_id=?", (account,))
                result = client.post(f"/api/proposals/{proposal['proposal_id']}/review", json={"action": "approve"}).json()
                self.assertEqual(result["status"], "blocked")
                self.assertIn(reason, result["message"])
                self.assertEqual({**before, **self.balances(client)}, before)

    def test_removing_an_account_ends_its_limit(self):
        client = self.login(ASHA)
        account = self.account(client)
        self.limit(client, account, 1_000)
        self.assertEqual(client.delete(f"/api/bank-accounts/{account}").status_code, 200)
        self.assertEqual([m["status"] for m in client.get("/api/mandates").json()], ["revoked"])
        self.assertEqual(client.get("/api/wallet").json(), [])

    def test_bank_list_has_the_well_known_names_and_old_invented_ones_are_renamed(self):
        client = self.login(ASHA)
        names = [b["name"] for b in client.get("/api/banks").json()]
        self.assertEqual(len(names), len(set(names)))
        self.assertGreater(len(names), 100)
        self.assertLessEqual({"State Bank of India", "HDFC Bank", "ICICI Bank", "Citibank"}, BANK_NAMES)
        self.account(client)
        with bank_store._connect() as conn:
            conn.execute("UPDATE bank_accounts SET bank_name='Banyan Demo Bank'")
        bank_store.initialize_bank_store()
        self.assertEqual(client.get("/api/me").json()["bank_accounts"][0]["bank_name"], "State Bank of India")

    def test_first_user_keeps_the_wallet_from_before_logins(self):
        with database.database() as conn:  # a limit made by the version without logins
            conn.execute("""INSERT INTO mandates(mandate_id,max_total_paise,max_per_transaction_paise,reserve_remaining_paise,
                approved_sellers_json,status,created_at,expires_at) VALUES ('old',50000,50000,50000,'[]','active',?,?)""",
                         (datetime.now(UTC).isoformat(), (datetime.now(UTC) + timedelta(days=5)).isoformat()))
            conn.execute("UPDATE wallet_accounts SET balance_paise=1284600,reserved_paise=50000 WHERE account_id='demo-customer'")
        asha, ravi = self.login(ASHA), self.login(RAVI)
        self.assertEqual(asha.get("/api/wallet").json(), [])
        self.account(ravi), self.account(asha, "current")
        self.account(asha)
        old = asha.get("/api/me").json()["bank_accounts"][1]["account_id"]  # the first savings account
        self.assertEqual([m["mandate_id"] for m in asha.get("/api/mandates").json()], ["old"])
        self.assertEqual(sorted(self.balances(asha).values()), [1_284_600, 10_000_000])
        self.assertEqual(self.balances(asha)[old], 1_284_600)
        self.assertEqual(ravi.get("/api/mandates").json(), [])
        self.assertEqual(ravi.get("/api/wallet").json()[0]["balance_paise"], 2_000_000)
        self.assertEqual(asha.post("/api/mandates/old/revoke").json()["status"], "revoked")
        database.initialize_database()  # a restart changes nothing
        self.login(ASHA)
        self.assertEqual([w["available_paise"] for w in asha.get("/api/wallet").json() if w["bank_account_id"] == old], [1_284_600])

    def test_names_and_phones_are_only_in_the_profile_database_and_not_readable_there(self):
        client = self.login(ASHA)
        self.limit(client, self.account(client), 1_000)
        token = client.cookies["atlas_session"]
        for file in self.folder.iterdir():
            content = file.read_bytes()
            for secret in ("Asha", ASHA["phone"], token):
                self.assertNotIn(secret.encode(), content, f"{secret} in {file.name}")
        with database.database() as conn:
            self.assertTrue(database.verify_audit_chain(conn)["valid"])
            names = {r[0] for r in conn.execute("SELECT name FROM sqlite_master")}
        self.assertFalse(names & {"profiles", "sessions", "bank_accounts"})


if __name__ == "__main__":
    unittest.main()
