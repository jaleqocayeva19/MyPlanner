import unittest
from decimal import Decimal

from app.budget import describe_budget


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
