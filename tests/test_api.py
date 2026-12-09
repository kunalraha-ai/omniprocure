import json
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from uuid import uuid4

import httpx

from backend.config import Settings
from backend.main import create_app
from backend.workspace import WORKSPACE_COOKIE


class ApiTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.config = Settings("http://testserver", Path(directory) / "workspaces.sqlite3",
                               "oem", "anthropic", "chat-test", "bom-test")
        self.requests = []
        self.tool_round = 0
        self.app = create_app(self.config, httpx.MockTransport(self.upstream))
        await self.enterAsyncContext(self.app.router.lifespan_context(self.app))
        self.client = await self.enterAsyncContext(self.browser())

    def browser(self, app=None):
        return httpx.AsyncClient(transport=httpx.ASGITransport(app=app or self.app),
                                 base_url="http://testserver")

    def upstream(self, request):
        self.requests.append(request)
        path = request.url.path
        if path == "/partsearch":
            mpn = request.url.params["searchTerm"]
            if mpn == "ERROR-1":
                return httpx.Response(503)
            if mpn == "MISSING":
                return httpx.Response(404)
            if mpn in ("TIER-1", "MOQ-1"):
                def offer(name, number, stock, moq, prices):
                    return {"part_number": number, "quantity_in_stock": stock, "moq": moq,
                            "prices": {"USD": prices}, "distributor": {"distributor_name": name}}

                cheap = [{"unit_break": 1, "unit_price": "0.01"}]
                offers = [offer("Bulk", mpn, 100, 20, cheap)]
                if mpn == "TIER-1":
                    tiers = [{"unit_break": 100, "unit_price": "0.20"},
                             {"unit_break": 10, "unit_price": "0.30"},
                             {"unit_break": 1, "unit_price": "0.45"}]
                    offers.extend([offer("Enough stock", mpn, 100, 1, tiers),
                                   offer("Variant", mpn + "TR", 100, 1, cheap),
                                   offer("Low stock", mpn, 5, 1, cheap)])
                return httpx.Response(200, json={"stock": offers})
            return httpx.Response(200, json={"stock": [{
                "part_number": mpn,
                "distributor": {"distributor_name": "Distributor"},
                "quantity_in_stock": 100,
                "prices": {"USD": [{"unit_price": "0.45"}]},
            }]})
        if path == "/v1/messages":
            self.tool_round += 1
            if self.tool_round == 1:
                return httpx.Response(200, json={"content": [
                    {"type": "tool_use", "id": "tool1", "name": "add_to_watchlist", "input": {"mpn": "X123"}},
                    {"type": "tool_use", "id": "tool2", "name": "create_alert", "input": {
                        "mpn": "X123", "urgency": "medium", "summary": "Stock running low.",
                    }},
                ]})
            return httpx.Response(200, json={"content": [{"type": "text", "text": "Part saved."}]})
        raise AssertionError(f"Unexpected upstream request {request.method} {path}")

    def events(self, response):
        self.assertEqual(response.status_code, 200)
        self.assertIn("text/event-stream", response.headers["content-type"])
        return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]

    async def test_public_bom_merges_rows_and_distinguishes_lookup_failure(self):
        response = await self.client.post("/api/bom", json={
            "raw": "\ufeffMPN,Description,Qty\nx123,\"module, small\",2\nX123,,3\nERROR-1,,1\nMISSING,,1",
        })
        events = self.events(response)
        self.assertEqual(events[0]["type"], "started")
        self.assertEqual(events[1]["count"], 3)
        items = {event["item"]["mpn"]: event["item"] for event in events if event["type"] == "line_item_result"}
        self.assertEqual(items["X123"]["qty"], 5)
        self.assertEqual(items["X123"]["part_name"], "module, small")
        self.assertEqual(items["ERROR-1"]["stock_status"], "Lookup Failed")
        self.assertEqual(items["MISSING"]["stock_status"], "Not Found")
        self.assertEqual(events[-1], {
            "type": "complete", "saved": False, "totalItems": 3, "sourced": 1, "partial": 0,
            "unfound": 1, "failed": 1, "unchecked": 0, "estimatedCost": 2.25,
        })
        self.assertEqual(len(self.requests), 3)
        self.assertNotIn(WORKSPACE_COOKIE, self.client.cookies)

    async def test_bom_prices_only_exact_parts_with_enough_stock_and_eligible_tiers(self):
        response = await self.client.post("/api/bom", json={"raw": "MPN,Qty\nTIER-1,10\nMOQ-1,10"})
        events = self.events(response)
        items = {event["item"]["mpn"]: event["item"] for event in events if event["type"] == "line_item_result"}
        self.assertEqual(items["TIER-1"]["best_supplier"], "Enough stock")
        self.assertEqual(items["TIER-1"]["price"], 0.30)
        self.assertEqual(items["MOQ-1"]["stock_status"], "Below Minimum Order")
        self.assertIsNone(items["MOQ-1"]["price"])
        self.assertEqual(events[-1]["estimatedCost"], 3)

    async def test_oversized_chunked_body_is_rejected_before_supplier_requests(self):
        async def body():
            for _ in range(3):
                yield b"a" * (512 * 1024)

        response = await self.client.post("/api/bom", content=body())
        self.assertEqual(response.status_code, 413)
        self.assertEqual(self.requests, [])

    async def test_provider_budgets_are_shared_across_guest_workspaces(self):
        config = replace(self.config, anthropic_requests_per_minute=1, oem_requests_per_minute=1)
        app = create_app(config, httpx.MockTransport(self.upstream))
        self.tool_round = 1
        async with app.router.lifespan_context(app), self.browser(app) as first, self.browser(app) as second:
            self.assertEqual((await first.post("/api/chat", json={"message": "Hello"})).status_code, 200)
            response = await second.post("/api/chat", json={"message": "Hello"})
            self.assertEqual(response.status_code, 429)
            self.assertGreater(int(response.headers["retry-after"]), 0)
            self.assertEqual(self.events(await first.post("/api/bom", json={"raw": "X123"}))[-1]["sourced"], 1)
            self.assertEqual(self.events(await second.post("/api/bom", json={"raw": "X123"}))[-1]["failed"], 1)
            self.assertEqual(len(self.requests), 2)

    async def test_guest_bom_creates_cookie_and_saves_once_across_retries(self):
        payload = {"raw": "X123", "filename": "parts.txt", "save": True,
                   "uploadId": str(uuid4()), "sessionId": "session-test"}
        first = await self.client.post("/api/bom", json=payload)
        self.assertTrue(self.events(first)[-1]["saved"])
        self.assertIn("httponly", first.headers["set-cookie"].lower())
        self.assertIn(WORKSPACE_COOKIE, self.client.cookies)
        self.assertTrue(self.events(await self.client.post("/api/bom", json=payload))[-1]["saved"])
        parts = (await self.client.get("/api/parts")).json()
        self.assertEqual([part["mpn"] for part in parts], ["X123"])
        history = (await self.client.get("/api/chat", params={"sessionId": "session-test"})).json()["messages"]
        self.assertEqual([row["role"] for row in history], ["user", "assistant"])
        self.assertIn("BOM saved", history[-1]["content"])
        audit = (await self.client.get("/api/audit", params={"action": "bom_upload"})).json()
        self.assertEqual(audit["total"], 1)
        dashboard = (await self.client.get("/api/dashboard")).json()
        self.assertEqual(dashboard["stats"], {"tracked": 1, "activeAlerts": 0, "apiCalls": 1})

    async def test_structured_bom_saves_without_provider_keys(self):
        app = create_app(replace(self.config, oem_key="", anthropic_key=""), httpx.MockTransport(self.upstream))
        async with app.router.lifespan_context(app), self.browser(app) as browser:
            response = await browser.post("/api/bom", json={
                "raw": "MPN,Qty\nX123,4", "save": True, "sessionId": "local",
            })
            events = self.events(response)
            self.assertEqual(events[-2]["item"]["stock_status"], "Not Checked")
            self.assertEqual(events[-1]["unchecked"], 1)
            self.assertTrue(events[-1]["saved"])
            self.assertEqual((await browser.get("/api/parts")).json()[0]["quantity"], 4)
            self.assertEqual(self.requests, [])

    async def test_invalid_bom_reports_error_without_supplier_requests(self):
        events = self.events(await self.client.post("/api/bom", json={"raw": "MPN,Qty\nX123,0"}))
        self.assertEqual(events[-1]["type"], "error")
        self.assertIn("CSV line 2", events[-1]["message"])
        self.assertEqual(self.requests, [])

    async def test_separate_browsers_cannot_read_or_delete_each_others_data(self):
        self.assertEqual((await self.client.get("/api/workspace")).status_code, 204)
        self.assertEqual((await self.client.post("/api/parts", json={"mpn": "X123"})).status_code, 204)
        first = (await self.client.get("/api/parts")).json()[0]
        self.assertNotIn("workspace_id", first)
        async with self.browser() as other:
            self.assertEqual((await other.get("/api/parts")).json(), [])
            self.assertNotEqual(self.client.cookies[WORKSPACE_COOKIE], other.cookies[WORKSPACE_COOKIE])
            self.assertEqual((await other.delete(f'/api/parts/{first["id"]}')).status_code, 204)
            self.assertEqual((await self.client.get("/api/parts")).json(), [first])
        self.assertEqual((await self.client.delete("/api/parts", headers={"Origin": "https://other.test"})).status_code, 403)
        self.assertEqual((await self.client.post("/api/monitor")).status_code, 404)
        self.assertEqual((await self.client.get("/api/auth/login")).status_code, 404)

    async def test_chat_tools_and_alert_mutations_use_guest_workspace(self):
        response = await self.client.post("/api/chat", json={"message": "Save X123"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["reply"], "Part saved.")
        parts = (await self.client.get("/api/parts")).json()
        self.assertEqual([part["mpn"] for part in parts], ["X123"])
        alerts = (await self.client.get("/api/alerts", params={"unread": True})).json()
        self.assertEqual(len(alerts), 1)
        async with self.browser() as other:
            self.assertEqual((await other.get("/api/alerts")).json(), [])
            self.assertEqual((await other.get("/api/chat", params={"sessionId": response.json()["sessionId"]})).json(),
                             {"messages": []})
        self.assertEqual((await self.client.patch(f'/api/alerts/{alerts[0]["id"]}', json={"is_read": True})).status_code, 204)
        self.assertEqual((await self.client.get("/api/alerts", params={"unread": True})).json(), [])

    async def test_same_cookie_reopens_workspace_after_backend_restart(self):
        self.assertEqual((await self.client.post("/api/parts", json={"mpn": "PERSIST1"})).status_code, 204)
        restarted = create_app(self.config)
        async with restarted.router.lifespan_context(restarted), self.browser(restarted) as browser:
            browser.cookies.set(WORKSPACE_COOKIE, self.client.cookies[WORKSPACE_COOKIE])
            parts = (await browser.get("/api/parts")).json()
            self.assertEqual([part["mpn"] for part in parts], ["PERSIST1"])
