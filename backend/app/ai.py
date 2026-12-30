import json
from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from google import genai
from google.genai import types
from google.genai.errors import APIError as GeminiAPIError
from openai import OpenAI, OpenAIError
from pydantic import ValidationError

from app.config import Settings
from app.schemas import CreateTaskProposal, ProposeMemory, UpdateTaskProposal


class AIConfigurationError(Exception):
    """Raised when no configured model provider can serve a request."""


class AIServiceError(Exception):
    """Raised when a provider call or tool proposal cannot be processed."""


@dataclass(frozen=True)
class ModelResult:
    reply: str
    input_tokens: int
    output_tokens: int
    action_type: str | None = None
    action_payload: dict[str, Any] | None = None


_SYSTEM_PROMPT = (
    "Sən şəxsi planlayıcı üçün Azərbaycan dilində cavab verən AI köməkçisisən. "
    "Qısa, praktik və dəstəkləyici ol. İstifadəçinin planına əsaslan, məlumat uydurma. "
    "Tapşırıq yaratmaq, yeniləmək və yaddaşa əlavə etmək üçün uyğun alətdən istifadə et; "
    "bir cavabda ən çox bir əməliyyat təklif et. Bu alətlər yalnız təsdiq gözləyən "
    "təklif yaradır və heç bir dəyişikliyi özün tətbiq etmir."
)

_TOOL_PARAMETERS: dict[str, dict[str, Any]] = {
    "create_task": {
        "type": "object",
        "properties": {
            "title": {"type": "string", "description": "Qısa tapşırıq adı"},
            "description": {"type": "string"},
            "pillar_id": {"type": "string", "format": "uuid"},
            "quarter": {"type": "integer", "minimum": 1, "maximum": 4},
            "month": {"type": "integer", "minimum": 1, "maximum": 12},
            "week": {"type": "integer", "minimum": 1, "maximum": 52},
            "weight": {"type": "number", "minimum": 0},
            "status": {"type": "string", "enum": ["todo", "in_progress", "done"]},
            "progress": {"type": "integer", "minimum": 0, "maximum": 100},
            "period_weights": {
                "type": "object",
                "additionalProperties": {"type": "number"},
            },
        },
        "required": ["title"],
        "additionalProperties": False,
    },
    "update_task": {
        "type": "object",
        "properties": {
            "task_id": {"type": "string", "format": "uuid"},
            "title": {"type": "string"},
            "description": {"type": "string"},
            "pillar_id": {"type": ["string", "null"], "format": "uuid"},
            "quarter": {"type": ["integer", "null"], "minimum": 1, "maximum": 4},
            "month": {"type": ["integer", "null"], "minimum": 1, "maximum": 12},
            "week": {"type": ["integer", "null"], "minimum": 1, "maximum": 52},
            "weight": {"type": "number", "minimum": 0},
            "status": {"type": "string", "enum": ["todo", "in_progress", "done"]},
            "progress": {"type": "integer", "minimum": 0, "maximum": 100},
            "period_weights": {
                "type": "object",
                "additionalProperties": {"type": "number"},
            },
        },
        "required": ["task_id"],
        "additionalProperties": False,
    },
    "propose_memory": {
        "type": "object",
        "properties": {
            "category": {
                "type": "string",
                "enum": ["goals", "projects", "decisions", "ideas", "preferences"],
            },
            "content": {"type": "string"},
        },
        "required": ["category", "content"],
        "additionalProperties": False,
    },
}

_TOOL_DESCRIPTIONS = {
    "create_task": "Yeni tapşırıq üçün istifadəçi təsdiqinə göndərilən təklif yarat.",
    "update_task": "Mövcud tapşırığın dəyişdirilməsi üçün təsdiq təklifi yarat.",
    "propose_memory": "Yaddaş qeydi üçün istifadəçi təsdiqinə göndərilən təklif yarat.",
}


def select_model_tier(message: str) -> str:
    normalized = message.casefold().strip()
    quick_commands = {
        "salam",
        "bu günü planla",
        "bu həftənin xülasəsi",
        "həftənin xülasəsi",
    }
    if normalized in quick_commands and len(normalized) < 100:
        return "fast"

    complex_terms = (
        "strategiya",
        "təhlil",
        "analiz",
        "rüblük",
        "aylıq",
        "prioritetləşdir",
        "bölüşdür",
        "məqsədlər",
        "məqsəd planı",
        "uzunmüddətli",
    )
    if len(normalized) >= 180 or any(term in normalized for term in complex_terms):
        return "strong"
    return "fast"


def get_provider_client(settings: Settings) -> tuple[str, Any]:
    provider = settings.ai_provider
    openai_key = settings.openai_api_key.get_secret_value() if settings.openai_api_key else None
    gemini_key = settings.gemini_api_key.get_secret_value() if settings.gemini_api_key else None

    if provider == "openai":
        if not openai_key:
            raise AIConfigurationError("OPENAI_API_KEY təyin edilməyib.")
        return "openai", OpenAI(api_key=openai_key)
    if provider == "gemini":
        if not gemini_key:
            raise AIConfigurationError("GEMINI_API_KEY təyin edilməyib.")
        return "gemini", genai.Client(api_key=gemini_key)
    if openai_key:
        return "openai", OpenAI(api_key=openai_key)
    if gemini_key:
        return "gemini", genai.Client(api_key=gemini_key)
    raise AIConfigurationError("GEMINI_API_KEY və ya OPENAI_API_KEY təyin edilməlidir.")


def get_model_name(settings: Settings, provider: str, tier: str) -> str:
    if provider == "openai":
        return settings.openai_strong_model if tier == "strong" else settings.openai_fast_model
    return settings.gemini_strong_model if tier == "strong" else settings.gemini_fast_model


def _system_prompt(planner_context: dict[str, object], memories: list[dict[str, str]]) -> str:
    context_json = json.dumps(planner_context, ensure_ascii=False, default=str)
    memory_json = json.dumps(memories, ensure_ascii=False, default=str)
    return (
        f"{_SYSTEM_PROMPT}\n\nPlanner konteksti (JSON): {context_json}"
        f"\n\nAktiv yaddaş qeydləri (JSON): {memory_json}"
    )


def _validate_tool_proposal(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    proposal_models = {
        "create_task": CreateTaskProposal,
        "update_task": UpdateTaskProposal,
        "propose_memory": ProposeMemory,
    }
    model = proposal_models.get(name)
    if model is None:
        raise AIServiceError("AI xidməti tanınmayan əməliyyat təklif etdi.")
    try:
        parsed = model.model_validate(arguments)
    except ValidationError as error:
        raise AIServiceError("AI xidməti etibarsız əməliyyat təklifi qaytardı.") from error
    return parsed.model_dump(mode="json", exclude_unset=name == "update_task")


def _openai_call(
    client: OpenAI,
    model: str,
    messages: list[dict[str, str]],
    system_prompt: str,
) -> ModelResult:
    provider_messages = [{"role": "system", "content": system_prompt}, *messages]
    tools = [
        {
            "type": "function",
            "function": {
                "name": name,
                "description": _TOOL_DESCRIPTIONS[name],
                "parameters": parameters,
            },
        }
        for name, parameters in _TOOL_PARAMETERS.items()
    ]
    try:
        response = client.chat.completions.create(
            model=model,
            messages=provider_messages,
            tools=tools,
            tool_choice="auto",
        )
    except OpenAIError as error:
        raise AIServiceError("OpenAI xidməti ilə əlaqə qurmaq mümkün olmadı.") from error

    if not response.choices:
        raise AIServiceError("OpenAI xidməti boş cavab qaytardı.")
    choice = response.choices[0]
    message = choice.message
    calls = message.tool_calls or []
    if len(calls) > 1:
        raise AIServiceError("Bir cavabda yalnız bir əməliyyat təklifi qəbul edilir.")
    action_type = None
    action_payload = None
    if calls:
        call = calls[0]
        try:
            raw_arguments = json.loads(call.function.arguments)
        except json.JSONDecodeError as error:
            raise AIServiceError("AI xidməti əməliyyat təklifini oxunaqlı formatda qaytarmadı.") from error
        if not isinstance(raw_arguments, dict):
            raise AIServiceError("AI xidməti əməliyyat təklifinin formatı yanlışdır.")
        action_type = call.function.name
        action_payload = _validate_tool_proposal(action_type, raw_arguments)

    usage = response.usage
    return ModelResult(
        reply=(message.content or "").strip(),
        input_tokens=usage.prompt_tokens if usage else 0,
        output_tokens=usage.completion_tokens if usage else 0,
        action_type=action_type,
        action_payload=action_payload,
    )


def _gemini_schema(schema: dict[str, Any]) -> types.Schema:
    type_map = {
        "string": types.Type.STRING,
        "integer": types.Type.INTEGER,
        "number": types.Type.NUMBER,
        "boolean": types.Type.BOOLEAN,
        "object": types.Type.OBJECT,
    }
    raw_type = schema.get("type", "object")
    nullable = isinstance(raw_type, list) and "null" in raw_type
    if isinstance(raw_type, list):
        raw_type = next((item for item in raw_type if item != "null"), "string")
    properties = {
        name: _gemini_schema(value)
        for name, value in schema.get("properties", {}).items()
    }
    additional_properties = schema.get("additionalProperties")
    if isinstance(additional_properties, dict):
        additional_properties = _gemini_schema(additional_properties)
    return types.Schema(
        type=type_map[raw_type],
        properties=properties or None,
        required=schema.get("required"),
        description=schema.get("description"),
        enum=schema.get("enum"),
        nullable=nullable or None,
        additional_properties=additional_properties,
    )


def _gemini_call(
    client: genai.Client,
    model: str,
    messages: list[dict[str, str]],
    system_prompt: str,
) -> ModelResult:
    contents = [
        types.Content(
            role="user" if message["role"] == "user" else "model",
            parts=[types.Part.from_text(text=message["content"])],
        )
        for message in messages
    ]
    declarations = [
        types.FunctionDeclaration(
            name=name,
            description=_TOOL_DESCRIPTIONS[name],
            parameters=_gemini_schema(parameters),
        )
        for name, parameters in _TOOL_PARAMETERS.items()
    ]
    try:
        response = client.models.generate_content(
            model=model,
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=system_prompt,
                tools=[types.Tool(function_declarations=declarations)],
                automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
            ),
        )
    except GeminiAPIError as error:
        raise AIServiceError("Gemini xidməti ilə əlaqə qurmaq mümkün olmadı.") from error

    candidates = response.candidates or []
    parts = candidates[0].content.parts if candidates and candidates[0].content else []
    text_parts = [part.text for part in parts if part.text]
    function_calls = [part.function_call for part in parts if part.function_call]
    if len(function_calls) > 1:
        raise AIServiceError("Bir cavabda yalnız bir əməliyyat təklifi qəbul edilir.")
    action_type = None
    action_payload = None
    if function_calls:
        call = function_calls[0]
        raw_arguments = call.args
        if not isinstance(raw_arguments, dict):
            raise AIServiceError("Gemini əməliyyat təklifinin formatı yanlışdır.")
        action_type = call.name
        action_payload = _validate_tool_proposal(action_type, raw_arguments)

    usage = response.usage_metadata
    return ModelResult(
        reply="\n".join(text_parts).strip(),
        input_tokens=usage.prompt_token_count if usage else 0,
        output_tokens=usage.candidates_token_count if usage else 0,
        action_type=action_type,
        action_payload=action_payload,
    )


def call_model(
    provider: str,
    client: Any,
    model: str,
    messages: list[dict[str, str]],
    planner_context: dict[str, object],
    memories: list[dict[str, str]],
) -> ModelResult:
    prompt = _system_prompt(planner_context, memories)
    if provider == "openai":
        return _openai_call(client, model, messages, prompt)
    return _gemini_call(client, model, messages, prompt)


def estimate_cost_azn(
    settings: Settings,
    provider: str,
    tier: str,
    input_tokens: int,
    output_tokens: int,
) -> float:
    prefix = f"{provider}_{tier}"
    input_rate = Decimal(str(getattr(settings, f"{prefix}_input_usd_per_million")))
    output_rate = Decimal(str(getattr(settings, f"{prefix}_output_usd_per_million")))
    usd_to_azn = Decimal(str(settings.usd_to_azn))
    cost = (
        Decimal(input_tokens) * input_rate
        + Decimal(output_tokens) * output_rate
    ) / Decimal(1_000_000) * usd_to_azn
    return float(cost.quantize(Decimal("0.00000001"), rounding=ROUND_HALF_UP))
