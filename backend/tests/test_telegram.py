import unittest

import httpx
from fastapi import HTTPException

from app.config import Settings
from app.integrations.telegram_bot import _clean, _send_message


class TelegramTests(unittest.TestCase):
    def test_disabled_integration_never_contacts_telegram(self) -> None:
        settings = Settings(TELEGRAM_ENABLED=False, TELEGRAM_BOT_TOKEN="token")
        client = httpx.Client(transport=httpx.MockTransport(
            lambda _: self.fail("Disabled Telegram integration made a network request")
        ))
        with client, self.assertRaises(HTTPException) as raised:
            _send_message(settings, "chat-id", "test", client)
        self.assertEqual(raised.exception.status_code, 503)

    def test_send_uses_html_and_escapes_untrusted_content(self) -> None:
        settings = Settings(TELEGRAM_ENABLED=True, TELEGRAM_BOT_TOKEN="token")
        observed: dict[str, object] = {}

        def respond(request: httpx.Request) -> httpx.Response:
            observed["url"] = str(request.url)
            observed["json"] = request.read().decode()
            return httpx.Response(200, json={"ok": True})

        client = httpx.Client(transport=httpx.MockTransport(respond))
        with client:
            _send_message(settings, "chat-id", "<b>Plan</b>", client)
        self.assertIn("parse_mode", str(observed["json"]))
        self.assertEqual(_clean("<b>Plan</b>"), "&lt;b&gt;Plan&lt;/b&gt;")
        self.assertIn("/bot", str(observed["url"]))


if __name__ == "__main__":
    unittest.main()
