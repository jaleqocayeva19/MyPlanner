import html
from datetime import date, datetime, timedelta, timezone
from typing import Any
from uuid import UUID

import httpx
from fastapi import HTTPException
from supabase import Client

from app.config import Settings


class TelegramIntegrationError(Exception):
    """Raised when an enabled Telegram integration cannot deliver a message."""


def _require_telegram(settings: Settings) -> str:
    if not settings.telegram_enabled:
        raise HTTPException(status_code=503, detail="Telegram inteqrasiyası söndürülüb.")
    token = settings.telegram_bot_token.get_secret_value() if settings.telegram_bot_token else ""
    if not token.strip():
        raise HTTPException(status_code=503, detail="TELEGRAM_BOT_TOKEN konfiqurasiya edilməyib.")
    return token


def _clean(value: Any) -> str:
    return html.escape(str(value or "").strip(), quote=False)


def _send_message(
    settings: Settings,
    chat_id: str,
    text: str,
    client: httpx.Client | None = None,
) -> None:
    token = _require_telegram(settings)
    if not chat_id.strip():
        raise HTTPException(status_code=400, detail="Telegram söhbət ID-si təyin edilməyib.")
    if not text.strip():
        raise ValueError("Telegram mesajı boş ola bilməz.")

    payload = {
        "chat_id": chat_id,
        "text": text[:3900],
        "parse_mode": "HTML",
        "disable_web_page_preview": True,
    }
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    try:
        if client is None:
            with httpx.Client(timeout=httpx.Timeout(10.0, connect=5.0)) as request_client:
                response = request_client.post(url, json=payload)
        else:
            response = client.post(url, json=payload)
        response.raise_for_status()
        result = response.json()
    except httpx.HTTPError as error:
        raise TelegramIntegrationError("Telegram mesajını göndərmək mümkün olmadı.") from error
    except ValueError as error:
        raise TelegramIntegrationError("Telegram cavabının formatı düzgün deyil.") from error

    if not isinstance(result, dict) or result.get("ok") is not True:
        raise TelegramIntegrationError("Telegram mesajı qəbul etmədi.")


def send_test_message(
    settings: Settings,
    chat_id: str,
    client: httpx.Client | None = None,
) -> None:
    text = "<b>MyPlanner bağlantı sınağı</b>\nTelegram bildirişləri işləyir."
    _send_message(settings, chat_id, text, client)


def _user_tasks(supabase: Client, user_id: UUID) -> list[dict[str, Any]]:
    result = (
        supabase.table("tasks")
        .select("title,weight,status,progress,month,week,due_date,metadata")
        .eq("user_id", str(user_id))
        .limit(500)
        .execute()
    )
    return result.data or []


def _is_complete(task: dict[str, Any]) -> bool:
    return task.get("status") == "done" or int(task.get("progress") or 0) >= 100


def _tasks_for_day(tasks: list[dict[str, Any]], today: date) -> list[dict[str, Any]]:
    current_week = today.isocalendar().week
    selected = [
        task for task in tasks
        if task.get("week") in (None, current_week)
        and task.get("month") in (None, today.month)
    ]
    return sorted(
        selected,
        key=lambda task: (
            int((task.get("metadata") or {}).get("priority", 0))
            if isinstance(task.get("metadata"), dict) else 0,
            float(task.get("weight") or 0),
        ),
        reverse=True,
    )


def _upcoming_deadlines(tasks: list[dict[str, Any]], today: date) -> list[dict[str, Any]]:
    deadline_limit = today + timedelta(days=14)
    upcoming = []
    for task in tasks:
        raw_due_date = task.get("due_date")
        if not raw_due_date or _is_complete(task):
            continue
        try:
            due_date = date.fromisoformat(str(raw_due_date)[:10])
        except ValueError:
            continue
        if today <= due_date <= deadline_limit:
            upcoming.append((due_date, task))
    return [
        {"due_date": due_date, "title": task.get("title", "")}
        for due_date, task in sorted(upcoming, key=lambda item: item[0])
    ]


def build_morning_briefing(
    supabase: Client,
    user_id: UUID,
    today: date | None = None,
) -> str:
    briefing_date = today or datetime.now(timezone.utc).date()
    all_tasks = _user_tasks(supabase, user_id)
    tasks = _tasks_for_day(all_tasks, briefing_date)
    open_tasks = [task for task in tasks if not _is_complete(task)]
    priorities = open_tasks[:5]
    total_weight = sum(float(task.get("weight") or 0) for task in open_tasks)
    lines = [
        f"<b>Sabah planı · {briefing_date.strftime('%d.%m.%Y')}</b>",
        "<b>Bu günün prioritetləri</b>",
    ]
    if priorities:
        lines.extend(
            f"{index}. {_clean(task.get('title'))}"
            for index, task in enumerate(priorities, start=1)
        )
    else:
        lines.append("Bu gün üçün açıq prioritet tapılmadı.")
    lines.append(f"<b>Prioritetlərin ümumi çəkisi:</b> {total_weight:g}%")

    deadlines = _upcoming_deadlines(all_tasks, briefing_date)
    lines.append("<b>Yaxın 14 gündəki son tarixlər</b>")
    if deadlines:
        lines.extend(
            f"• {deadline['due_date'].strftime('%d.%m')} — {_clean(deadline['title'])}"
            for deadline in deadlines[:8]
        )
    else:
        lines.append("Yaxın son tarix yoxdur.")
    return "\n".join(lines)


def build_evening_check_in(
    supabase: Client,
    user_id: UUID,
    today: date | None = None,
) -> str:
    check_in_date = today or datetime.now(timezone.utc).date()
    tasks = _tasks_for_day(_user_tasks(supabase, user_id), check_in_date)
    completed = sum(1 for task in tasks if _is_complete(task))
    total = len(tasks)
    completion = round(completed / total * 100) if total else 0
    remaining = total - completed
    settings_rows = (
        supabase.table("user_settings")
        .select("streak_days,monthly_budget_azn")
        .eq("user_id", str(user_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    streak_days = int(settings_rows[0].get("streak_days", 0)) if settings_rows else 0
    return "\n".join(
        [
            f"<b>Axşam yoxlaması · {check_in_date.strftime('%d.%m.%Y')}</b>",
            f"<b>Tamamlanma:</b> {completion}% ({completed}/{total})",
            f"<b>Qalan tapşırıqlar:</b> {remaining}",
            f"<b>Ardıcıllıq:</b> {streak_days} gün",
        ]
    )


def send_morning_briefing(
    settings: Settings,
    supabase: Client,
    user_id: UUID,
    client: httpx.Client | None = None,
) -> bool:
    if not settings.telegram_auto_briefings_enabled:
        return False
    rows = (
        supabase.table("user_settings")
        .select("telegram_chat_id,telegram_briefings_enabled")
        .eq("user_id", str(user_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows or not rows[0].get("telegram_briefings_enabled"):
        return False
    _send_message(settings, str(rows[0].get("telegram_chat_id") or ""), build_morning_briefing(supabase, user_id), client)
    return True


def send_evening_briefing(
    settings: Settings,
    supabase: Client,
    user_id: UUID,
    client: httpx.Client | None = None,
) -> bool:
    if not settings.telegram_auto_briefings_enabled:
        return False
    rows = (
        supabase.table("user_settings")
        .select("telegram_chat_id,telegram_briefings_enabled")
        .eq("user_id", str(user_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows or not rows[0].get("telegram_briefings_enabled"):
        return False
    _send_message(settings, str(rows[0].get("telegram_chat_id") or ""), build_evening_check_in(supabase, user_id), client)
    return True
