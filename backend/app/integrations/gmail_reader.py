import base64
import binascii
import re
from dataclasses import dataclass
from datetime import date
from typing import Any
from uuid import UUID

from fastapi import HTTPException
from google.auth.credentials import Credentials
from google.auth.exceptions import GoogleAuthError
from google_auth_oauthlib.flow import Flow
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from oauthlib.oauth2 import OAuth2Error
from requests import RequestException
from supabase import Client

from app.config import Settings


GMAIL_READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly"
_IMPORTANT_TERMS = (
    "blackboard",
    "assignment",
    "homework",
    "course",
    "university",
    "deadline",
    "due date",
    "son tarix",
    "tapşırıq",
    "universitet",
    "imtahan",
    "müəllim",
)
_ASSIGNMENT_CONTEXT_TERMS = (
    "blackboard",
    "assignment",
    "homework",
    "course",
    "university",
    "tapşırıq",
    "universitet",
    "imtahan",
    "müəllim",
)
_DEADLINE_MARKER = re.compile(
    r"(?:deadline|due(?:\s+date)?|submit\s+by|submission\s+deadline|"
    r"son\s+tarix|təqdim(?:etmə)?\s+tarixi|tapşırığın\s+son\s+tarixi)",
    re.IGNORECASE,
)
_NUMERIC_DATE = re.compile(r"\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2})\b|\b(20\d{2})-(\d{1,2})-(\d{1,2})\b")
_NAMED_MONTHS = {
    "jan": 1, "january": 1, "yanvar": 1,
    "feb": 2, "february": 2, "fevral": 2,
    "mar": 3, "march": 3, "mart": 3,
    "apr": 4, "april": 4, "aprel": 4,
    "may": 5, "mayıs": 5, "mayis": 5,
    "jun": 6, "june": 6, "iyun": 6,
    "jul": 7, "july": 7, "iyul": 7,
    "aug": 8, "august": 8, "avqust": 8,
    "sep": 9, "sept": 9, "september": 9, "sentyabr": 9,
    "oct": 10, "october": 10, "oktyabr": 10,
    "nov": 11, "november": 11, "noyabr": 11,
    "dec": 12, "december": 12, "dekabr": 12,
}
_NAMED_DATE = re.compile(
    r"\b(\d{1,2})\s+([A-Za-zƏəİıĞğÖöŞşÇçÜü]+)\s*,?\s*(20\d{2})\b",
    re.IGNORECASE,
)


class GmailIntegrationError(Exception):
    """Raised when Gmail read-only access or message extraction fails."""


@dataclass(frozen=True)
class EmailSummary:
    message_id: str
    sender: str
    subject: str
    received_at: str
    summary: str
    important: bool
    assignment_deadline: date | None


def _require_gmail_config(settings: Settings) -> tuple[str, str, str]:
    if not settings.gmail_enabled:
        raise HTTPException(status_code=503, detail="Gmail inteqrasiyası söndürülüb.")
    client_id = (settings.gmail_client_id or "").strip()
    client_secret = settings.gmail_client_secret.get_secret_value() if settings.gmail_client_secret else ""
    redirect_uri = (settings.gmail_redirect_uri or "").strip()
    if not client_id or not client_secret or not redirect_uri:
        raise HTTPException(status_code=503, detail="Gmail OAuth konfiqurasiyası tamamlanmayıb.")
    return client_id, client_secret, redirect_uri


def create_oauth_flow(settings: Settings, state: str | None = None) -> Flow:
    client_id, client_secret, redirect_uri = _require_gmail_config(settings)
    return Flow.from_client_config(
        {
            "web": {
                "client_id": client_id,
                "client_secret": client_secret,
                "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                "token_uri": "https://oauth2.googleapis.com/token",
                "redirect_uris": [redirect_uri],
            }
        },
        scopes=[GMAIL_READONLY_SCOPE],
        state=state,
        redirect_uri=redirect_uri,
    )


def build_authorization_url(settings: Settings, state: str) -> str:
    if not state.strip():
        raise ValueError("OAuth state boş ola bilməz.")
    flow = create_oauth_flow(settings, state)
    authorization_url, _ = flow.authorization_url(
        access_type="offline",
        include_granted_scopes="true",
        prompt="consent",
    )
    return authorization_url


def exchange_authorization_code(
    settings: Settings,
    code: str,
    state: str,
) -> Credentials:
    flow = create_oauth_flow(settings, state)
    try:
        flow.fetch_token(code=code)
    except (GoogleAuthError, OAuth2Error, RequestException, ValueError) as error:
        raise GmailIntegrationError("Gmail OAuth kodunu yoxlamaq mümkün olmadı.") from error
    credentials = flow.credentials
    if GMAIL_READONLY_SCOPE not in (credentials.scopes or []):
        raise GmailIntegrationError("Gmail üçün yalnız oxuma icazəsi təsdiqlənməlidir.")
    return credentials


def _decode_body(data: str) -> str:
    try:
        raw = base64.urlsafe_b64decode(data + "=" * (-len(data) % 4))
        return raw.decode("utf-8", errors="replace")
    except (ValueError, binascii.Error):
        return ""


def _plain_text(payload: dict[str, Any]) -> str:
    mime_type = str(payload.get("mimeType") or "")
    body = payload.get("body")
    if mime_type == "text/plain" and isinstance(body, dict) and isinstance(body.get("data"), str):
        return _decode_body(body["data"])
    parts = payload.get("parts")
    if isinstance(parts, list):
        plain_parts = [
            _plain_text(part)
            for part in parts
            if isinstance(part, dict) and (part.get("mimeType") == "text/plain" or part.get("parts"))
        ]
        return "\n".join(part for part in plain_parts if part)
    return ""


def _header(message: dict[str, Any], name: str) -> str:
    payload = message.get("payload")
    headers = payload.get("headers", []) if isinstance(payload, dict) else []
    if not isinstance(headers, list):
        return ""
    for item in headers:
        if isinstance(item, dict) and str(item.get("name", "")).casefold() == name.casefold():
            return str(item.get("value") or "")[:500]
    return ""


def _parse_date(value: str) -> date | None:
    for match in _NUMERIC_DATE.finditer(value):
        groups = match.groups()
        try:
            if groups[0] is not None:
                return date(int(groups[2]), int(groups[1]), int(groups[0]))
            return date(int(groups[3]), int(groups[4]), int(groups[5]))
        except ValueError:
            continue
    for match in _NAMED_DATE.finditer(value):
        month = _NAMED_MONTHS.get(match.group(2).casefold())
        if month is None:
            continue
        try:
            return date(int(match.group(3)), month, int(match.group(1)))
        except ValueError:
            continue
    return None


def detect_assignment_deadline(subject: str, body: str) -> date | None:
    combined = f"{subject}\n{body[:12000]}"
    normalized = combined.casefold()
    is_assignment = any(term in normalized for term in _ASSIGNMENT_CONTEXT_TERMS)
    if not is_assignment:
        return None

    for marker in _DEADLINE_MARKER.finditer(combined):
        nearby = combined[marker.end():marker.end() + 140]
        found = _parse_date(nearby)
        if found is not None:
            return found
    return None


def _summarize(subject: str, snippet: str, body: str) -> str:
    source = snippet or body
    source = re.sub(r"\s+", " ", source).strip()
    if not source:
        return subject[:240] or "Məktubda qısa mətn yoxdur."
    sentence = re.split(r"(?<=[.!?])\s+", source, maxsplit=2)[0]
    summary = sentence[:300]
    return f"{subject[:120]} — {summary}" if subject else summary


def summarize_message(message: dict[str, Any]) -> EmailSummary:
    subject = _header(message, "subject")
    sender = _header(message, "from")
    received_at = _header(message, "date")
    payload = message.get("payload")
    body = _plain_text(payload) if isinstance(payload, dict) else ""
    snippet = str(message.get("snippet") or "")[:1000]
    content = f"{subject}\n{snippet}\n{body}".casefold()
    important = any(term in content for term in _IMPORTANT_TERMS)
    return EmailSummary(
        message_id=str(message.get("id") or ""),
        sender=sender,
        subject=subject,
        received_at=received_at,
        summary=_summarize(subject, snippet, body),
        important=important,
        assignment_deadline=detect_assignment_deadline(subject, body or snippet),
    )


def read_recent_emails(
    credentials: Credentials,
    max_results: int = 20,
) -> list[EmailSummary]:
    scopes = credentials.scopes or []
    if GMAIL_READONLY_SCOPE not in scopes:
        raise HTTPException(status_code=403, detail="Gmail üçün yalnız oxuma icazəsi tələb olunur.")
    if any(scope.startswith("https://www.googleapis.com/auth/gmail.") and scope != GMAIL_READONLY_SCOPE
           for scope in scopes) or "https://mail.google.com/" in scopes:
        raise HTTPException(status_code=403, detail="Gmail oxuyucusu yazma icazəli token qəbul etmir.")
    bounded_limit = min(50, max(1, max_results))
    try:
        service = build("gmail", "v1", credentials=credentials, cache_discovery=False)
        listing = service.users().messages().list(userId="me", maxResults=bounded_limit).execute()
        summaries = []
        for item in listing.get("messages", []):
            message_id = item.get("id")
            if not message_id:
                continue
            message = service.users().messages().get(
                userId="me",
                id=message_id,
                format="full",
            ).execute()
            summaries.append(summarize_message(message))
        return summaries
    except HttpError as error:
        raise GmailIntegrationError("Gmail məktublarını oxumaq mümkün olmadı.") from error


def save_reply_draft_for_approval(
    supabase: Client,
    user_id: UUID,
    message_id: str,
    recipient: str,
    subject: str,
    draft_body: str,
) -> dict[str, Any]:
    values = (message_id.strip(), recipient.strip(), subject.strip(), draft_body.strip())
    if not all(values) or len(draft_body) > 12000:
        raise ValueError("Cavab qaralaması üçün bütün sahələr doldurulmalı və mətn 12 000 simvoldan qısa olmalıdır.")

    result = (
        supabase.table("agent_actions")
        .insert(
            {
                "user_id": str(user_id),
                "action_type": "gmail_reply_draft",
                "payload": {
                    "message_id": values[0],
                    "recipient": values[1],
                    "subject": values[2],
                    "draft_body": values[3],
                    "send_policy": "never_send_automatically",
                },
                "approval_status": "pending",
            }
        )
        .select("id,approval_status,created_at")
        .single()
        .execute()
    )
    if result.data is None:
        raise GmailIntegrationError("Cavab qaralamasını təsdiq siyahısına yazmaq mümkün olmadı.")
    return result.data
