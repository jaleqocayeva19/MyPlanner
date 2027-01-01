from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID

from supabase import Client


@dataclass(frozen=True)
class BudgetSnapshot:
    monthly_spend_azn: float
    monthly_limit_azn: float
    input_tokens: int
    output_tokens: int
    warning: bool
    heavy_models_blocked: bool
    message: str | None

    def as_api_dict(self) -> dict[str, Any]:
        return {
            "monthlySpendAzn": self.monthly_spend_azn,
            "monthlyLimitAzn": self.monthly_limit_azn,
            "inputTokens": self.input_tokens,
            "outputTokens": self.output_tokens,
            "totalTokens": self.input_tokens + self.output_tokens,
            "warning": self.warning,
            "heavyModelsBlocked": self.heavy_models_blocked,
            "message": self.message,
        }


def describe_budget(
    monthly_spend_azn: Decimal,
    monthly_limit_azn: Decimal,
    input_tokens: int = 0,
    output_tokens: int = 0,
) -> BudgetSnapshot:
    blocked = monthly_spend_azn >= monthly_limit_azn
    warning = blocked or monthly_spend_azn >= monthly_limit_azn * Decimal("0.8")
    if blocked:
        message = (
            f"Bu ay üçün AI büdcəsi {monthly_limit_azn:.2f} AZN limitinə çatıb. "
            "Güclü model sorğuları dayandırılıb; sürətli model əlçatandır."
        )
    elif warning:
        message = "AI büdcəsinin 80%-i istifadə olunub; sərfəli modelə üstünlük verilir."
    else:
        message = None

    return BudgetSnapshot(
        monthly_spend_azn=float(monthly_spend_azn),
        monthly_limit_azn=float(monthly_limit_azn),
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        warning=warning,
        heavy_models_blocked=blocked,
        message=message,
    )


def _current_month_range(now: datetime | None = None) -> tuple[datetime, datetime]:
    current = now or datetime.now(timezone.utc)
    current = current.astimezone(timezone.utc)
    start = current.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    if start.month == 12:
        end = start.replace(year=start.year + 1, month=1)
    else:
        end = start.replace(month=start.month + 1)
    return start, end


def get_budget_snapshot(
    supabase: Client,
    user_id: UUID,
    now: datetime | None = None,
) -> BudgetSnapshot:
    user_id_value = str(user_id)
    settings_result = (
        supabase.table("user_settings")
        .select("monthly_budget_azn")
        .eq("user_id", user_id_value)
        .limit(1)
        .execute()
    )
    settings_rows = settings_result.data or []
    limit = Decimal(str(settings_rows[0]["monthly_budget_azn"])) if settings_rows else Decimal("10")

    start, end = _current_month_range(now)
    page_size = 1000
    offset = 0
    spend = Decimal("0")
    input_tokens = 0
    output_tokens = 0
    while True:
        usage_result = (
            supabase.table("token_usage")
            .select("cost_azn,input_tokens,output_tokens")
            .eq("user_id", user_id_value)
            .gte("created_at", start.isoformat())
            .lt("created_at", end.isoformat())
            .order("created_at")
            .order("id")
            .range(offset, offset + page_size - 1)
            .execute()
        )
        rows = usage_result.data or []
        spend += sum((Decimal(str(row["cost_azn"])) for row in rows), Decimal("0"))
        input_tokens += sum(int(row.get("input_tokens") or 0) for row in rows)
        output_tokens += sum(int(row.get("output_tokens") or 0) for row in rows)
        if len(rows) < page_size:
            break
        offset += page_size

    return describe_budget(spend, limit, input_tokens, output_tokens)


__all__ = ["BudgetSnapshot", "describe_budget", "get_budget_snapshot"]
