"""Signing in, separate profiles, pretend bank accounts, and one user trying to reach another's data."""
import os
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from atlas import bank_store, database, profile_store
from atlas.banks import BANK_NAMES
from atlas.main import PUBLIC_PATHS, app

ASHA = {"full_name": "Asha Rao", "phone": "9000000001"}
RAVI = {"full_name": "Ravi Nair", "phone": "9000000002"}
LIMIT = {"max_total_paise": 500_000, "max_per_transaction_paise": 300_000, "duration_days": 30}
ACCOUNT = {"bank_name": "HDFC Bank", "account_type": "savings"}
DEMO_PURCHASE = {"request": "Find a black backpack with laptop compartment",
                 "intent": {"category": "backpack", "required_features": [], "max_price_paise": 300_000}}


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
        self.folder = folder
        database.initialize_database()
        profile_store.initialize_profile_store()
        bank_store.initialize_bank_store()

    def login(self, who):
        client = TestClient(app)
        response = client.post("/api/auth/login", json=who)
        self.assertEqual(response.status_code, 200, response.text)
        return client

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
        cookie = TestClient(app).post("/api/auth/login", json=ASHA).headers["set-cookie"].lower()
        self.assertIn("httponly", cookie)
        self.assertIn("samesite=strict", cookie)

    def test_same_phone_opens_the_same_profile_and_another_name_is_refused(self):
        self.login(ASHA).post("/api/bank-accounts", json=ACCOUNT)
        again = self.login({"full_name": " asha  RAO ", "phone": "+91 90000 00001"}).get("/api/me").json()
        self.assertEqual((again["full_name"], again["phone"], len(again["bank_accounts"])), ("Asha Rao", "9000000001", 1))
        refused = TestClient(app).post("/api/auth/login", json={**ASHA, "full_name": "Someone Else"})
        self.assertEqual(refused.status_code, 403)
        self.assertNotIn("atlas_session", refused.cookies)

    def test_renaming_changes_the_name_used_to_sign_in(self):
        self.assertEqual(self.login(ASHA).put("/api/me", json={"full_name": "Asha R"}).json()["full_name"], "Asha R")
        self.assertEqual(TestClient(app).post("/api/auth/login", json=ASHA).status_code, 403)
        self.login({**ASHA, "full_name": "Asha R"})

    def test_bad_names_and_phone_numbers_are_refused(self):
        for change in ({"phone": "12345"}, {"phone": "1234567890"}, {"phone": "90000000011"}, {"full_name": " "}, {"full_name": "4111 1111"}):
            with self.subTest(change=change):
                self.assertEqual(TestClient(app).post("/api/auth/login", json={**ASHA, **change}).status_code, 422)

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
