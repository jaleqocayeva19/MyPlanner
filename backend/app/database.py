import logging
from functools import lru_cache
from uuid import UUID

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from supabase import Client, create_client
from supabase_auth.errors import AuthApiError

from app.config import Settings, get_settings


logger = logging.getLogger(__name__)
bearer_scheme = HTTPBearer(auto_error=False)


class CurrentUser:
    def __init__(self, user_id: UUID) -> None:
        self.user_id = user_id


@lru_cache(maxsize=2)
def _create_supabase_client(url: str, service_key: str) -> Client:
    return create_client(url, service_key)


def get_supabase(settings: Settings = Depends(get_settings)) -> Client:
    if (
        not settings.supabase_url
        or not settings.supabase_service_key
        or not settings.supabase_service_key.get_secret_value().strip()
    ):
        raise HTTPException(status_code=503, detail="Supabase konfiqurasiya edilməyib.")
    return _create_supabase_client(
        settings.supabase_url,
        settings.supabase_service_key.get_secret_value(),
    )


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    settings: Settings = Depends(get_settings),
    supabase: Client = Depends(get_supabase),
) -> CurrentUser:
    if credentials is None:
        if (
            settings.app_env == "development"
            and settings.allow_dev_user
            and settings.dev_user_id is not None
        ):
            return CurrentUser(settings.dev_user_id)
        logger.warning("Authentication rejected: Authorization bearer credentials are missing.")
        raise HTTPException(status_code=401, detail="Davam etmək üçün giriş tələb olunur.")

    try:
        response = supabase.auth.get_user(credentials.credentials)
    except AuthApiError as error:
        logger.warning("Supabase rejected the bearer token: %s", error)
        raise HTTPException(status_code=401, detail="Supabase giriş tokeni etibarlı deyil.") from error

    if response.user is None:
        logger.warning("Supabase returned no user for the bearer token.")
        raise HTTPException(status_code=401, detail="Supabase giriş tokeni etibarlı deyil.")
    return CurrentUser(UUID(str(response.user.id)))
