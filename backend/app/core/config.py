import os
from dataclasses import dataclass

def value(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()

@dataclass(frozen=True)
class Settings:
    database_url: str = value("DATABASE_URL", "sqlite:///./assessment.sqlite3")
    demo: bool = value("DEMO_MODE", "true").lower() == "true"
    internal: bool = value("SENDEX_INTERNAL").lower() == "true"
    secure_cookie: bool = value("COOKIE_SECURE", "false").lower() == "true"
    public_url: str = value("PUBLIC_URL", "http://localhost:5173").rstrip("/")
    sso_issuer: str = value("SSO_ISSUER").rstrip("/")
    sso_client_id: str = value("SSO_CLIENT_ID")
    sso_client_secret: str = value("SSO_CLIENT_SECRET")
    sso_identity_claim: str = value("SSO_IDENTITY_CLAIM", "sub")
    oa_delivery_url: str = value("OA_DELIVERY_URL")
    oa_roster_url: str = value("OA_ROSTER_URL")
    oa_daily_sync: bool = value("OA_DAILY_SYNC", "false").lower() == "true"
    oa_token: str = value("OA_SERVICE_TOKEN")
    ai_base_url: str = value("AI_BASE_URL").rstrip("/")
    ai_key: str = value("AI_API_KEY")
    ai_model: str = value("AI_MODEL")
    ai_enabled: bool = value("AI_ENABLED").lower() == "true"
    ai_reference: str = value("AI_REFERENCE_PATH")

settings = Settings()
