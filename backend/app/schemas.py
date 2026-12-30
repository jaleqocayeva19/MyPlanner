from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    AliasChoices,
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)


MemoryCategory = Literal["goals", "projects", "decisions", "ideas", "preferences"]
MemoryStatus = Literal["active", "archived"]
TaskStatus = Literal["todo", "in_progress", "done"]


class ApiModel(BaseModel):
    model_config = ConfigDict(
        allow_inf_nan=False,
        extra="forbid",
        populate_by_name=True,
    )


class ChatMessage(ApiModel):
    role: Literal["user", "assistant"]
    content: Annotated[str, Field(min_length=1, max_length=12000)]

    @field_validator("content")
    @classmethod
    def trim_content(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Mesaj boş ola bilməz.")
        return cleaned


class ChatRequest(ApiModel):
    messages: Annotated[list[ChatMessage], Field(min_length=1, max_length=20)]
    planner_context: dict[str, object] = Field(
        default_factory=dict,
        validation_alias=AliasChoices("plannerContext", "planner_context"),
    )
    allow_heavy_models: bool = Field(
        default=True,
        validation_alias=AliasChoices("allowHeavyModels", "allow_heavy_models"),
    )
    conversation_id: UUID | None = Field(
        default=None,
        validation_alias=AliasChoices("conversationId", "conversation_id"),
    )


class MemoryCreate(ApiModel):
    category: MemoryCategory
    content: Annotated[str, Field(min_length=1, max_length=4000)]
    source: Annotated[str, Field(min_length=1, max_length=80)] = "user"
    status: MemoryStatus = "active"

    @field_validator("content", "source")
    @classmethod
    def reject_whitespace_only(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Dəyər boş ola bilməz.")
        return cleaned


class MemoryUpdate(ApiModel):
    category: MemoryCategory | None = None
    content: Annotated[str, Field(min_length=1, max_length=4000)] | None = None
    status: MemoryStatus | None = None

    @field_validator("content")
    @classmethod
    def reject_whitespace_only(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Yaddaş qeydi boş ola bilməz.")
        return cleaned

    @model_validator(mode="after")
    def require_changes(self) -> "MemoryUpdate":
        if not self.model_fields_set:
            raise ValueError("Ən azı bir sahə göndərilməlidir.")
        if any(getattr(self, field_name) is None for field_name in self.model_fields_set):
            raise ValueError("Yaddaş sahələri null ola bilməz.")
        return self


class CreateTaskProposal(ApiModel):
    title: Annotated[str, Field(min_length=1, max_length=240)]
    description: Annotated[str, Field(max_length=4000)] = ""
    pillar_id: UUID | None = None
    quarter: int | None = Field(default=None, ge=1, le=4)
    month: int | None = Field(default=None, ge=1, le=12)
    week: int | None = Field(default=None, ge=1, le=52)
    weight: float = Field(default=0, ge=0)
    status: TaskStatus = "todo"
    progress: int = Field(default=0, ge=0, le=100)
    period_weights: dict[str, float] = Field(default_factory=dict, max_length=100)

    @field_validator("title", "description")
    @classmethod
    def trim_text(cls, value: str) -> str:
        return value.strip()

    @field_validator("title")
    @classmethod
    def reject_empty_title(cls, value: str) -> str:
        if not value:
            raise ValueError("Tapşırıq adı boş ola bilməz.")
        return value


class UpdateTaskProposal(ApiModel):
    task_id: UUID
    title: Annotated[str, Field(min_length=1, max_length=240)] | None = None
    description: Annotated[str, Field(max_length=4000)] | None = None
    pillar_id: UUID | None = None
    quarter: int | None = Field(default=None, ge=1, le=4)
    month: int | None = Field(default=None, ge=1, le=12)
    week: int | None = Field(default=None, ge=1, le=52)
    weight: float | None = Field(default=None, ge=0)
    status: TaskStatus | None = None
    progress: int | None = Field(default=None, ge=0, le=100)
    period_weights: dict[str, float] | None = Field(default=None, max_length=100)

    @field_validator("title", "description")
    @classmethod
    def trim_optional_text(cls, value: str | None) -> str | None:
        return value.strip() if value is not None else None

    @model_validator(mode="after")
    def require_task_changes(self) -> "UpdateTaskProposal":
        if not (self.model_fields_set - {"task_id"}):
            raise ValueError("Tapşırıq üçün dəyişiklik göstərilməyib.")
        return self


class ProposeMemory(ApiModel):
    category: MemoryCategory
    content: Annotated[str, Field(min_length=1, max_length=4000)]

    @field_validator("content")
    @classmethod
    def trim_content(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Yaddaş qeydi boş ola bilməz.")
        return cleaned


class TelegramTestRequest(ApiModel):
    confirm_send: bool


class GmailReplyDraftRequest(ApiModel):
    message_id: Annotated[str, Field(min_length=1, max_length=200)]
    recipient: Annotated[str, Field(min_length=3, max_length=320)]
    subject: Annotated[str, Field(min_length=1, max_length=500)]
    draft_body: Annotated[str, Field(min_length=1, max_length=12000)]

    @field_validator("message_id", "recipient", "subject", "draft_body")
    @classmethod
    def trim_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Sahə boş ola bilməz.")
        return cleaned
