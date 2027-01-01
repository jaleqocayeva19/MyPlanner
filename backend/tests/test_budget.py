import unittest
from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock
from uuid import UUID

from app.budget import describe_budget, get_budget_snapshot


class BudgetThresholdTests(unittest.TestCase):
    def test_spend_below_eighty_percent_has_no_warning(self) -> None:
        snapshot = describe_budget(Decimal("7.99"), Decimal("10"))
        self.assertFalse(snapshot.warning)
        self.assertFalse(snapshot.heavy_models_blocked)
        self.assertIsNone(snapshot.message)

    def test_eighty_percent_warns_without_blocking_strong_models(self) -> None:
        snapshot = describe_budget(Decimal("8"), Decimal("10"))
        self.assertTrue(snapshot.warning)
        self.assertFalse(snapshot.heavy_models_blocked)
        self.assertIn("80%", snapshot.message or "")

    def test_limit_blocks_strong_models_with_azerbaijani_message(self) -> None:
        snapshot = describe_budget(Decimal("10"), Decimal("10"))
        self.assertTrue(snapshot.warning)
        self.assertTrue(snapshot.heavy_models_blocked)
        self.assertIn("büdcəsi", snapshot.message or "")

    def test_api_dict_includes_monthly_token_totals(self) -> None:
        snapshot = describe_budget(Decimal("1.25"), Decimal("10"), 120, 30)

        self.assertEqual(snapshot.as_api_dict()["inputTokens"], 120)
        self.assertEqual(snapshot.as_api_dict()["outputTokens"], 30)
        self.assertEqual(snapshot.as_api_dict()["totalTokens"], 150)

    def test_budget_snapshot_sums_saved_monthly_token_usage(self) -> None:
        query = MagicMock()
        for method in ("select", "eq", "limit", "gte", "lt", "order", "range"):
            getattr(query, method).return_value = query
        query.execute.side_effect = [
            SimpleNamespace(data=[{"monthly_budget_azn": "10"}]),
            SimpleNamespace(data=[
                {"cost_azn": "0.15", "input_tokens": 120, "output_tokens": 30},
                {"cost_azn": "0.25", "input_tokens": 80, "output_tokens": 20},
            ]),
        ]
        supabase = MagicMock()
        supabase.table.return_value = query

        snapshot = get_budget_snapshot(
            supabase,
            UUID("2b3f093f-3748-4a7f-bddd-7eb2fc83d24d"),
            datetime(2027, 1, 1, tzinfo=timezone.utc),
        )

        self.assertEqual(snapshot.input_tokens, 200)
        self.assertEqual(snapshot.output_tokens, 50)
        self.assertEqual(snapshot.as_api_dict()["totalTokens"], 250)
