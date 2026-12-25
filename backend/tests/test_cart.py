"""The cart, and paying for it as one order that is approved or refused as a whole."""
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch

from atlas import database
from atlas.main import app, require_login
from signed_in import ACCOUNT, HOME, signed_in_client

HOST = "www.flipkart.com"


def product(item_id, name, rupees):
    return {"item_id": item_id, "name": name, "title": name, "url": f"https://{HOST}/{item_id}/p/itm{item_id}", "seller": "Flipkart",
            "snippet": name, "image_url": None, "indicative_price_paise": rupees and rupees * 100}


class CartTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=database.DATA_DIR)
        self.addCleanup(self.temp.cleanup)
        path = patch.object(database, "DB_PATH", Path(self.temp.name) / "atlas.sqlite3")
        path.start()
        self.addCleanup(path.stop)
        database.initialize_database()
        self.client = signed_in_client(self)
        self.save(product("a1", "Logitech M185 Wireless Mouse", 700), product("a2", "HP X200 Wireless Mouse", 900),
                  product("a3", "Dell WM126 Wireless Mouse", None))

    def save(self, *items):
        with database.database() as conn:
            conn.execute("INSERT OR REPLACE INTO browse_cache VALUES ('mouse',?,?)",
                         (database.json_dump(list(items)), datetime.now(UTC).isoformat()))

    def add(self, item_id, **extra):
        return self.client.post("/api/cart/items", json={"category": "mouse", "item_id": item_id, **extra})

    def limit(self, total=5_000, each=None, sellers=(HOST,)):
        response = self.client.post("/api/mandates", json={"bank_account_id": ACCOUNT, "max_total_paise": total * 100,
                                    "max_per_transaction_paise": (each or total) * 100, "duration_days": 30, "approved_sellers": list(sellers)})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["mandate_id"]

    def order(self, mandate_id):
        return self.client.post("/api/orders", json={"mandate_id": mandate_id})

    def review(self, order, action="approve"):
        return self.client.post(f"/api/orders/{order['order_id']}/review", json={"action": action, "address_id": HOME})

    def balance(self):
        return self.client.get("/api/wallet").json()[0]["balance_paise"]

    def test_adding_changing_and_removing(self):
        self.add("a1")
        self.add("a1")
        cart = self.add("a2", options="Black").json()
        self.assertEqual((cart["count"], cart["total_paise"], len(cart["items"])), (3, 230_000, 2))
        first = cart["items"][0]["cart_item_id"]
        self.assertEqual(self.client.put(f"/api/cart/items/{first}", json={"quantity": 5}).json()["count"], 6)
        self.assertEqual(self.add("a1").status_code, 409)
        self.assertEqual(self.client.put(f"/api/cart/items/{first}", json={"quantity": 6}).status_code, 422)
        self.assertEqual(self.client.put(f"/api/cart/items/{first}", json={"quantity": 0}).json()["count"], 1)
        self.assertEqual(self.client.put(f"/api/cart/items/{first}", json={"quantity": 1}).status_code, 404)

    def test_only_a_saved_price_counts_and_a_product_without_one_cannot_be_added(self):
        self.assertEqual(self.add("a1", price_paise=100).json()["total_paise"], 70_000)
        self.assertEqual(self.add("a3").status_code, 409)
        self.assertEqual(self.add("a3", price_paise=60_000).status_code, 409)
        with database.database() as conn:  # left in a cart from when a price could be typed
            conn.execute("""INSERT INTO cart_items(cart_item_id,user_id,category,item_id,name,seller,typed_price_paise,quantity,added_at)
                         VALUES ('old','test-user','mouse','a3','Dell WM126','Flipkart',100,1,'2026-01-01')""")
        old = self.client.get("/api/cart").json()["items"][0]
        self.assertEqual((old["price_paise"], old["available"]), (None, True))
        self.assertIn("no price ATLAS can use", self.order(self.limit()).json()["detail"])

    def test_the_limit_for_one_payment_counts_every_piece(self):
        for _ in range(3):
            self.add("a1")
        order = self.order(self.limit(each=1_000)).json()  # each piece costs 700
        self.assertEqual((order["policy_status"], order["reason_codes"]), ("blocked", ["OVER_PER_TRANSACTION_LIMIT"]))

    def test_a_whole_order_is_paid_once_and_leaves_the_cart_empty(self):
        self.add("a1"), self.add("a1"), self.add("a2")
        before, mandate = self.balance(), self.limit()
        order = self.order(mandate).json()
        self.assertEqual((order["policy_status"], order["total_paise"], [i["quantity"] for i in order["items"]]), ("pending_review", 230_000, [2, 1]))
        self.assertEqual(self.balance(), before)
        refused = self.client.post(f"/api/orders/{order['order_id']}/review", json={"action": "approve"})
        self.assertEqual((refused.status_code, self.balance()), (409, before))  # no address
        self.assertEqual(self.review(order).json()["status"], "approved")
        self.assertEqual(self.balance(), before - 230_000)
        self.assertIn("already", self.review(order).json()["message"])
        self.assertEqual(self.balance(), before - 230_000)
        self.assertEqual(self.client.get("/api/mandates").json()[0]["reserve_remaining_paise"], 270_000)
        self.assertEqual(self.client.get("/api/cart").json()["count"], 0)
        [bought] = self.client.get("/api/purchases").json()
        self.assertEqual((bought["purchase_id"], bought["total_paise"], bought["account_ending"]), (order["order_id"], 230_000, "0001"))
        self.assertEqual([(i["item_id"], i["quantity"], i["price_paise"]) for i in bought["items"]], [("a1", 2, 70_000), ("a2", 1, 90_000)])
        self.assertEqual((bought["address"]["pincode"], bought["tracking"]["status"]), ("411001", "ordered"))
        bill, paid = [m["body"] for m in self.client.get("/api/messages").json()[:2]]
        self.assertIn("Paid now: ₹2,300\nLeft: ", paid)
        self.assertIn("2 × ₹700 = ₹1,400", bill)
        self.assertIn("Total: ₹2,300", bill)
        self.assertNotIn("Option", bill)
        self.assertTrue(self.client.get("/api/audit/verify").json()["valid"])

    def test_items_that_fit_alone_but_not_together_are_blocked(self):
        self.add("a1"), self.add("a2")
        before = self.balance()
        order = self.order(self.limit(total=1_500)).json()
        self.assertEqual(order["policy_status"], "blocked")
        self.assertIn("OVER_REMAINING_MANDATE", order["reason_codes"])
        self.assertEqual({i["policy_status"] for i in order["items"]}, {"blocked"})
        self.assertEqual(self.review(order).json()["status"], "blocked")
        self.assertEqual(self.balance(), before)
        self.assertEqual(self.client.get("/api/cart").json()["count"], 2)

    def test_quantity_counts_towards_the_total_and_one_bad_item_blocks_all(self):
        self.add("a2"), self.add("a2")
        self.assertEqual(self.order(self.limit(total=1_500)).json()["policy_status"], "blocked")
        self.client.post(f"/api/mandates/{self.client.get('/api/mandates').json()[0]['mandate_id']}/revoke")
        self.add("a1")
        order = self.order(self.limit(each=800)).json()
        self.assertEqual([i["reason_codes"] for i in order["items"]], [["OVER_PER_TRANSACTION_LIMIT"], ["ORDER_BLOCKED"]])

    def test_the_order_is_checked_again_when_approved(self):
        self.add("a1"), self.add("a2")
        mandate, before = self.limit(total=2_000), self.balance()
        order, second = self.order(mandate).json(), self.order(mandate).json()
        self.assertEqual(self.review(order).json()["status"], "approved")
        self.assertIn("OVER_REMAINING_MANDATE", self.review(second).json()["message"])
        self.add("a1")
        self.client.post(f"/api/mandates/{mandate}/revoke")
        self.assertEqual(self.order(mandate).status_code, 409)
        mandate = self.limit()
        order = self.order(mandate).json()
        self.client.post(f"/api/mandates/{mandate}/revoke")
        self.assertIn("MANDATE_INACTIVE_OR_EXPIRED", self.review(order).json()["message"])
        self.assertEqual(self.balance(), before - 160_000)

    def test_one_item_of_an_order_cannot_be_approved_alone(self):
        self.add("a1"), self.add("a2")
        before, order = self.balance(), self.order(self.limit()).json()
        proposal = order["items"][0]["proposal_id"]
        self.assertEqual(self.client.post(f"/api/proposals/{proposal}/review", json={"action": "approve"}).status_code, 409)
        self.assertEqual(self.review(order, "reject").json()["status"], "rejected")
        self.assertEqual((self.balance(), self.client.get("/api/cart").json()["count"]), (before, 2))

    def test_a_store_outside_the_limit_and_a_product_that_left_the_shop(self):
        self.add("a1")
        self.assertIn("UNAPPROVED_SELLER", self.order(self.limit(sellers=("www.amazon.in",))).json()["items"][0]["reason_codes"])
        self.save(product("a2", "HP X200 Wireless Mouse", 900))
        cart = self.client.get("/api/cart").json()
        self.assertEqual((cart["items"][0]["price_paise"], cart["total_paise"]), (None, 0))
        self.assertIn("no longer available", self.order(self.client.get("/api/mandates").json()[0]["mandate_id"]).json()["detail"])

    def test_another_user_cannot_see_change_or_pay_for_it(self):
        item = self.add("a1").json()["items"][0]["cart_item_id"]
        mandate = self.limit()
        order = self.order(mandate).json()
        app.dependency_overrides[require_login] = lambda: "someone-else"
        self.assertEqual(self.client.get("/api/cart").json()["items"], [])
        self.assertEqual(self.client.put(f"/api/cart/items/{item}", json={"quantity": 0}).status_code, 404)
        self.assertEqual(self.review(order).status_code, 404)
        self.assertEqual(self.client.get("/api/purchases").json(), [])
        self.assertEqual(self.order(mandate).status_code, 409)  # their own cart is empty


if __name__ == "__main__":
    unittest.main()
