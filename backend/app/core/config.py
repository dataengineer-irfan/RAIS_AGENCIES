import os
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from functools import lru_cache

class Settings(BaseSettings):
    PROJECT_NAME: str = "RAIS Agencies Business Management Platform"
    ENVIRONMENT: str = "development"
    DEBUG: bool = True
    
    # Security
    SECRET_KEY: str = "rais-agencies-production-secret-key-super-secure-2026"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 43200  # 30 days (30 * 24 * 60)
    
    # Database
    DATABASE_URL: str = "sqlite:///./rais_agencies.db"
    
    # Company Profile (Authoritative RAIS Agencies details)
    COMPANY_NAME: str = "RAIS AGENCIES"
    COMPANY_TAGLINE: str = "Wholesale Frozen Food Products & Packaging Solutions"
    COMPANY_ADDRESS: str = "Beside Indel Money Bank, Reddies Colony, Sundupalli Road, Rayachoty - 516269"
    COMPANY_PHONE_PRIMARY: str = "9347453135"
    COMPANY_PHONE_SECONDARY: str = "9573261696"
    COMPANY_EMAIL: str = "Rais.frozenfoods@gmail.com"
    COMPANY_GSTIN: str = "37AABCR1234F1Z8"
    DEFAULT_CURRENCY: str = "INR"
    DEFAULT_CURRENCY_SYMBOL: str = "₹"
    
    # Recommendations & Restock Upsell Feature Flag (Kill Switch)
    ENABLE_RESTOCK_SUGGESTIONS: bool = True
    FRONTEND_URL: str = "https://rais-frontend.onrender.com"
    PUBLIC_WEBSITE_URL: str = "https://rais-agencies-rct.github.io"
    PUBLIC_STORE_URL: str = "https://rais-agencies-rct.github.io/#/products"
    PUBLIC_CONNECT_URL: str = "https://rais-agencies-rct.github.io/connect.html"

    # AI Engine
    AI_PROVIDER: str = "semantic_engine"
    GEMINI_API_KEY: str = ""

    model_config = SettingsConfigDict(env_file=".env", extra="allow")

    @field_validator("ACCESS_TOKEN_EXPIRE_MINUTES", mode="before")
    @classmethod
    def enforce_minimum_session_duration(cls, v) -> int:
        try:
            parsed = int(v) if v not in (None, "") else 43200
        except (TypeError, ValueError):
            parsed = 43200
        # Prevent legacy 8-hour (480 min) env overrides from logging counters out mid-shift
        return max(parsed, 43200)

@lru_cache()
def get_settings() -> Settings:
    return Settings()

settings = get_settings()
