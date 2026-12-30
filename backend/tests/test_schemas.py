import unittest

from pydantic import ValidationError

from app.schemas import ChatRequest, UpdateTaskProposal


class RequestSchemaTests(unittest.TestCase):
    def test_chat_accepts_current_frontend_camel_case_contract(self) -> None:
        request = ChatRequest.model_validate(
            {
                "messages": [{"role": "user", "content": "  Bu günü planla  "}],
                "plannerContext": {"activeWeek": 12, "heavyModelsBlocked": False},
                "allowHeavyModels": True,
            }
        )
        self.assertEqual(request.messages[0].content, "Bu günü planla")
        self.assertEqual(request.planner_context["activeWeek"], 12)
        self.assertTrue(request.allow_heavy_models)

    def test_update_proposal_requires_a_change_other_than_task_id(self) -> None:
        with self.assertRaises(ValidationError):
            UpdateTaskProposal.model_validate(
                {"task_id": "574c0d69-4bf9-4cd0-9910-458c92d172d8"}
            )


if __name__ == "__main__":
    unittest.main()
