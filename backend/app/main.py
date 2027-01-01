import json
import logging
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from supabase import Client

from app.ai import (
    AIConfigurationError,
    AIServiceError,
    call_model,
    estimate_cost_azn,
    get_model_name,
    get_provider_client,
    select_model_tier,
)
from app.budget import get_budget_snapshot
from app.config import Settings, get_settings
from app.database import CurrentUser, get_current_user, get_supabase
from app.integrations.gmail_reader import (
    GmailIntegrationError,
    save_reply_draft_for_approval,
)
from app.integrations.telegram_bot import (
    TelegramIntegrationError,
    send_test_message,
)
from app.schemas import (
    ChatRequest,
    GmailReplyDraftRequest,
    MemoryCategory,
    MemoryCreate,
    MemoryStatus,
    MemoryUpdate,
    TelegramTestRequest,
)
from app.services.doc_generator import DocumentPayload, generate_document


def _cors_origins(settings: Settings) -> list[str]:
    origins = {"http://localhost:5173", "http://127.0.0.1:5173"}
    origins.update(
        origin.strip().rstrip("/")
        for origin in settings.frontend_origin.split(",")
        if origin.strip()
    )
    if "*" in origins:
        raise ValueError("FRONTEND_ORIGIN wildcard is not allowed with credentialed CORS.")
    return sorted(origins)


logger = logging.getLogger(__name__)
settings = get_settings()
app = FastAPI(
    title="MyPlanner Personal AI OS",
    version="1.0.0",
    description="FastAPI backend for the 2027 planner and personal AI assistant.",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins(settings),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


def _rows(result: Any) -> list[dict[str, Any]]:
    return result.data or []


def _insert_one(supabase: Client, table: str, row: dict[str, Any]) -> dict[str, Any]:
    rows = _rows(supabase.table(table).insert(row).select("*").execute())
    if not rows:
        raise HTTPException(status_code=502, detail="Məlumat bazası yazını təsdiqləmədi.")
    return rows[0]


def _get_or_create_conversation(
    supabase: Client,
    user_id: UUID,
    request: ChatRequest,
    initial_message: str,
) -> UUID:
    user_id_value = str(user_id)
    if request.conversation_id is not None:
        rows = _rows(
            supabase.table("conversations")
            .select("id")
            .eq("id", str(request.conversation_id))
            .eq("user_id", user_id_value)
            .limit(1)
            .execute()
        )
        if not rows:
            raise HTTPException(status_code=404, detail="Söhbət tapılmadı.")
        return UUID(str(rows[0]["id"]))

    conversation = _insert_one(
        supabase,
        "conversations",
        {"user_id": user_id_value, "title": initial_message[:120]},
    )
    return UUID(str(conversation["id"]))


def _create_approval_proposal(
    supabase: Client,
    user_id: UUID,
    action_type: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    user_id_value = str(user_id)
    if action_type == "update_task":
        task_rows = _rows(
            supabase.table("tasks")
            .select("id")
            .eq("id", payload["task_id"])
            .eq("user_id", user_id_value)
            .limit(1)
            .execute()
        )
        if not task_rows:
            raise HTTPException(status_code=422, detail="AI təklifi istifadəçiyə aid tapşırığı göstərmir.")

    pillar_id = payload.get("pillar_id")
    if pillar_id is not None:
        pillar_rows = _rows(
            supabase.table("pillars")
            .select("id")
            .eq("id", str(pillar_id))
            .eq("user_id", user_id_value)
            .limit(1)
            .execute()
        )
        if not pillar_rows:
            raise HTTPException(status_code=422, detail="AI təklifi istifadəçiyə aid istiqaməti göstərmir.")

    action = _insert_one(
        supabase,
        "agent_actions",
        {
            "user_id": str(user_id),
            "action_type": action_type,
            "payload": payload,
            "approval_status": "pending",
        },
    )
    summaries = {
        "create_task": f"Tapşırıq yarat: {payload.get('title', '')}",
        "update_task": "Mövcud tapşırığı yenilə",
        "propose_memory": "Yaddaşa yeni qeyd təklif et",
    }
    return {
        "summary": summaries[action_type],
        "preview": json.dumps(payload, ensure_ascii=False, indent=2),
        "risk": "medium" if action_type == "update_task" else "low",
        "actionType": "external",
        "actionKind": action_type,
        "actionId": str(action["id"]),
    }


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/budget")
def read_budget(
    current_user: CurrentUser = Depends(get_current_user),
    supabase: Client = Depends(get_supabase),
) -> dict[str, Any]:
    snapshot = get_budget_snapshot(supabase, current_user.user_id)
    return snapshot.as_api_dict()


@app.post("/api/notifications/test-telegram")
def test_telegram_notification(
    request: TelegramTestRequest,
    current_user: CurrentUser = Depends(get_current_user),
    supabase: Client = Depends(get_supabase),
    app_settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    if not request.confirm_send:
        raise HTTPException(status_code=400, detail="Telegram sınaq mesajı üçün göndərişi təsdiqləyin.")
    settings_rows = _rows(
        supabase.table("user_settings")
        .select("telegram_chat_id")
        .eq("user_id", str(current_user.user_id))
        .limit(1)
        .execute()
    )
    if not settings_rows or not settings_rows[0].get("telegram_chat_id"):
        raise HTTPException(status_code=400, detail="Əvvəlcə hesab ayarlarında Telegram söhbət ID-si təyin edin.")
    try:
        send_test_message(app_settings, str(settings_rows[0]["telegram_chat_id"]))
    except TelegramIntegrationError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error
    return {"status": "sent", "message": "Telegram sınaq mesajı göndərildi."}


@app.post("/api/integrations/gmail/reply-drafts", status_code=201)
def propose_gmail_reply_draft(
    request: GmailReplyDraftRequest,
    current_user: CurrentUser = Depends(get_current_user),
    supabase: Client = Depends(get_supabase),
    app_settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    if not app_settings.gmail_enabled:
        raise HTTPException(status_code=503, detail="Gmail inteqrasiyası söndürülüb.")
    try:
        return save_reply_draft_for_approval(
            supabase,
            current_user.user_id,
            request.message_id,
            request.recipient,
            request.subject,
            request.draft_body,
        )
    except GmailIntegrationError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error


@app.get("/api/actions/pending")
def list_pending_actions(
    current_user: CurrentUser = Depends(get_current_user),
    supabase: Client = Depends(get_supabase),
) -> list[dict[str, Any]]:
    return _rows(
        supabase.table("agent_actions")
        .select("id,action_type,payload,approval_status,created_at")
        .eq("user_id", str(current_user.user_id))
        .eq("approval_status", "pending")
        .order("created_at", desc=True)
        .limit(100)
        .execute()
    )


@app.post("/api/files/generate")
def create_document(
    request: DocumentPayload,
    app_settings: Settings = Depends(get_settings),
    current_user: CurrentUser = Depends(get_current_user),
) -> StreamingResponse:
    del current_user
    if not app_settings.document_generation_enabled:
        raise HTTPException(status_code=503, detail="Sənəd yaratma xidməti söndürülüb.")
    generated = generate_document(request)
    return StreamingResponse(
        iter([generated.content]),
        media_type=generated.media_type,
        headers={"Content-Disposition": f'attachment; filename="{generated.filename}"'},
    )


@app.post("/api/chat")
@app.post("/api/ai/chat", include_in_schema=False)
def chat(
    request: ChatRequest,
    current_user: CurrentUser = Depends(get_current_user),
    supabase: Client = Depends(get_supabase),
    app_settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    last_message = request.messages[-1]
    if last_message.role != "user":
        raise HTTPException(status_code=422, detail="Söhbətin son mesajı istifadəçidən olmalıdır.")

    try:
        provider, provider_client = get_provider_client(app_settings)
    except AIConfigurationError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error

    budget = get_budget_snapshot(supabase, current_user.user_id)
    requested_tier = select_model_tier(last_message.content)
    client_blocks_strong = (
        not request.allow_heavy_models
        or request.planner_context.get("heavyModelsBlocked") is True
    )
    tier = (
        "strong"
        if requested_tier == "strong" and not budget.warning and not client_blocks_strong
        else "fast"
    )
    model_name = get_model_name(app_settings, provider, tier)
    conversation_id = _get_or_create_conversation(
        supabase,
        current_user.user_id,
        request,
        last_message.content.strip(),
    )
    user_id_value = str(current_user.user_id)
    supabase.table("messages").insert(
        {
            "user_id": user_id_value,
            "conversation_id": str(conversation_id),
            "role": "user",
            "content": last_message.content.strip(),
        }
    ).execute()

    provider_messages = [
        {"role": message.role, "content": message.content}
        for message in request.messages
    ]
    memory_rows = _rows(
        supabase.table("memories")
        .select("category,content")
        .eq("user_id", user_id_value)
        .eq("status", "active")
        .order("created_at", desc=True)
        .limit(40)
        .execute()
    )
    memories = [
        {"category": str(row["category"]), "content": str(row["content"])}
        for row in memory_rows
    ]
    context = dict(request.planner_context)
    context["pillars"] = _rows(
        supabase.table("pillars")
        .select("id,name,weight")
        .eq("user_id", user_id_value)
        .order("created_at")
        .execute()
    )
    context["availableTasks"] = _rows(
        supabase.table("tasks")
        .select("id,title,status,progress,quarter,month,week")
        .eq("user_id", user_id_value)
        .in_("metadata->>kind", ["daily_task", "goal"])
        .order("updated_at", desc=True)
        .limit(30)
        .execute()
    )

    try:
        result = call_model(
            provider,
            provider_client,
            model_name,
            provider_messages,
            context,
            memories,
        )
    except AIServiceError as error:
        logger.exception("AI service request failed: %s", error)
        raise HTTPException(status_code=502, detail=str(error)) from error

    cost_azn = estimate_cost_azn(
        app_settings,
        provider,
        tier,
        result.input_tokens,
        result.output_tokens,
    )
    supabase.table("token_usage").insert(
        {
            "user_id": user_id_value,
            "model_name": model_name,
            "input_tokens": result.input_tokens,
            "output_tokens": result.output_tokens,
            "cost_azn": cost_azn,
        }
    ).execute()

    reply = result.reply
    if result.action_type is not None and result.action_payload is not None:
        if not reply:
            reply = "Təsdiq edə biləcəyin bir təklif hazırladım."
        approval_proposal = _create_approval_proposal(
            supabase,
            current_user.user_id,
            result.action_type,
            result.action_payload,
        )
    else:
        approval_proposal = None
        if not reply:
            raise HTTPException(status_code=502, detail="AI xidməti boş cavab qaytardı.")

    if budget.message:
        reply = f"{reply}\n\n{budget.message}"
    supabase.table("messages").insert(
        {
            "user_id": user_id_value,
            "conversation_id": str(conversation_id),
            "role": "assistant",
            "content": reply,
        }
    ).execute()
    supabase.table("conversations").update(
        {"updated_at": datetime.now(timezone.utc).isoformat()}
    ).eq("id", str(conversation_id)).eq("user_id", user_id_value).execute()

    response: dict[str, Any] = {
        "reply": reply,
        "mode": "api",
        "costAzn": cost_azn,
        "conversationId": str(conversation_id),
        "budget": budget.as_api_dict(),
    }
    if approval_proposal is not None:
        response["approvalProposal"] = approval_proposal
    return response


@app.get("/api/memories")
def list_memories(
    category: MemoryCategory | None = Query(default=None),
    status: MemoryStatus | None = Query(default=None),
    current_user: CurrentUser = Depends(get_current_user),
    supabase: Client = Depends(get_supabase),
) -> list[dict[str, Any]]:
    query = (
        supabase.table("memories")
        .select("*")
        .eq("user_id", str(current_user.user_id))
        .order("created_at", desc=True)
    )
    if category is not None:
        query = query.eq("category", category)
    if status is not None:
        query = query.eq("status", status)
    return _rows(query.execute())


@app.post("/api/memories", status_code=201)
def create_memory(
    request: MemoryCreate,
    current_user: CurrentUser = Depends(get_current_user),
    supabase: Client = Depends(get_supabase),
) -> dict[str, Any]:
    row = request.model_dump()
    row["user_id"] = str(current_user.user_id)
    return _insert_one(supabase, "memories", row)


@app.patch("/api/memories/{memory_id}")
def update_memory(
    memory_id: UUID,
    request: MemoryUpdate,
    current_user: CurrentUser = Depends(get_current_user),
    supabase: Client = Depends(get_supabase),
) -> dict[str, Any]:
    updates = request.model_dump(exclude_unset=True)
    updates["updated_at"] = datetime.now(timezone.utc).isoformat()
    rows = _rows(
        supabase.table("memories")
        .update(updates)
        .eq("id", str(memory_id))
        .eq("user_id", str(current_user.user_id))
        .select("*")
        .execute()
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Yaddaş qeydi tapılmadı.")
    return rows[0]


@app.delete("/api/memories/{memory_id}")
def delete_memory(
    memory_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
    supabase: Client = Depends(get_supabase),
) -> dict[str, bool]:
    rows = _rows(
        supabase.table("memories")
        .delete()
        .eq("id", str(memory_id))
        .eq("user_id", str(current_user.user_id))
        .select("id")
        .execute()
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Yaddaş qeydi tapılmadı.")
    return {"deleted": True}


def _resolve_agent_action(
    action_id: UUID,
    decision: str,
    current_user: CurrentUser,
    supabase: Client,
) -> dict[str, Any]:
    result = supabase.rpc(
        "resolve_agent_action",
        {
            "p_action_id": str(action_id),
            "p_user_id": str(current_user.user_id),
            "p_decision": decision,
        },
    ).execute()
    data = result.data
    if isinstance(data, list):
        data = data[0] if data else None
    if not isinstance(data, dict):
        raise HTTPException(status_code=502, detail="Əməliyyat nəticəsi oxuna bilmədi.")

    errors = {
        "not_found": (404, "Təsdiq təklifi tapılmadı."),
        "task_not_found": (404, "Yenilənəcək tapşırıq tapılmadı."),
        "not_pending": (409, "Bu təklif artıq həll edilib."),
        "invalid_decision": (422, "Təsdiq qərarı yanlışdır."),
        "unsupported_action": (409, "Bu əməliyyat növü dəstəklənmir."),
    }
    error = data.get("error")
    if error in errors:
        status_code, detail = errors[error]
        raise HTTPException(status_code=status_code, detail=detail)
    return data


@app.post("/api/actions/{action_id}/approve")
def approve_action(
    action_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
    supabase: Client = Depends(get_supabase),
) -> dict[str, Any]:
    return _resolve_agent_action(action_id, "approved", current_user, supabase)


@app.post("/api/actions/{action_id}/reject")
def reject_action(
    action_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
    supabase: Client = Depends(get_supabase),
) -> dict[str, Any]:
    return _resolve_agent_action(action_id, "rejected", current_user, supabase)
