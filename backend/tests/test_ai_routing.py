import unittest

from app.ai import (
    _TOOL_DESCRIPTIONS,
    _TOOL_PARAMETERS,
    _gemini_schema,
    estimate_cost_azn,
    select_model_tier,
)
from app.config import Settings
from google.genai import types


class ModelRoutingTests(unittest.TestCase):
    def test_quick_planner_commands_use_fast_model(self) -> None:
        self.assertEqual(select_model_tier("Bu günü planla"), "fast")
        self.assertEqual(select_model_tier("Bu həftənin xülasəsi"), "fast")

    def test_complex_planning_uses_strong_model(self) -> None:
        self.assertEqual(
            select_model_tier("Məqsədlərimi təhlil et və rüblük prioritetləri bölüşdür."),
            "strong",
        )

    def test_cost_uses_provider_tier_rates_and_currency_conversion(self) -> None:
        settings = Settings(
            OPENAI_FAST_INPUT_USD_PER_MILLION=1,
            OPENAI_FAST_OUTPUT_USD_PER_MILLION=2,
            USD_TO_AZN=2,
        )
        cost = estimate_cost_azn(settings, "openai", "fast", 1_000_000, 500_000)
        self.assertEqual(cost, 4.0)

    def test_gemini_tools_construct_with_period_weight_schema(self) -> None:
        declarations = [
            types.FunctionDeclaration(
                name=name,
                description=_TOOL_DESCRIPTIONS[name],
                parameters=_gemini_schema(schema),
            )
            for name, schema in _TOOL_PARAMETERS.items()
        ]
        self.assertEqual(len(declarations), 3)
        task_schema = declarations[0].parameters
        self.assertIn("period_weights", task_schema.properties)
        self.assertIsNotNone(task_schema.properties["period_weights"].additional_properties)


if __name__ == "__main__":
    unittest.main()
