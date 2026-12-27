"""Pipeline configuration, read only from environment variables (or a local .env).

Nothing here depends on the machine the pipeline runs on. The same code runs
locally, in Docker or on a cloud worker, with only the environment changing.
"""

from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # General
    app_env: Literal["development", "production", "test"] = "development"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    log_format: Literal["console", "json"] = "console"

    # Database: direct Postgres connection to Supabase (used from Job 2)
    database_url: SecretStr | None = None

    # Ingestion (Job 6)
    sources_file: str = "sources.toml"
    # Identifies the crawler to publishers. Add a contact URL once the site is public,
    # e.g. "InshortsAIBot/0.1 (+https://your-domain/bot)".
    http_user_agent: str = "InshortsAIBot/0.1"
    ingest_lookback_hours: int = Field(72, ge=1, le=24 * 30)
    ingest_max_items_per_source: int = Field(25, ge=1, le=200)
    ingest_request_timeout_seconds: float = Field(20.0, gt=0, le=120)
    # Minimum pause between two requests to the same host (politeness).
    ingest_host_delay_seconds: float = Field(1.0, ge=0, le=60)
    ingest_max_page_bytes: int = Field(5_000_000, ge=10_000)
    # Retries for temporary failures (timeouts, 429, 5xx).
    ingest_max_retries: int = Field(2, ge=0, le=5)

    # LLM generation (Job 8)
    llm_provider: Literal["groq"] = "groq"
    llm_model: str | None = None
    groq_api_key: SecretStr | None = None
    groq_base_url: str = "https://api.groq.com/openai/v1"
    # Prompt template version (generate/prompts.py). Recorded on every draft.
    llm_prompt_version: str = "draft-v2"
    llm_temperature: float = Field(0.2, ge=0, le=2)
    # Includes the model's hidden reasoning for reasoning models such as gpt-oss.
    llm_max_output_tokens: int = Field(2500, ge=256, le=32_000)
    # For reasoning models (gpt-oss: low | medium | high). Empty = don't send it.
    llm_reasoning_effort: str | None = "low"
    # json_schema: the API enforces the output shape (gpt-oss models on Groq).
    # json_object: only valid JSON is enforced; use for models without schema support.
    llm_json_mode: Literal["json_schema", "json_object"] = "json_schema"
    llm_request_timeout_seconds: float = Field(90.0, gt=0, le=600)
    # Retries for temporary API failures (timeouts, 5xx, short rate-limit waits).
    llm_max_retries: int = Field(3, ge=0, le=10)
    # Longest rate-limit wait to sit out; longer (e.g. daily quota used up) stops the run.
    llm_max_rate_limit_wait_seconds: float = Field(90.0, ge=0, le=3600)

    # Draft generation (Job 8)
    # Tries per run when the model's output fails validation (the errors are fed back).
    generate_output_attempts: int = Field(2, ge=1, le=5)
    # A cluster whose generation failed this many times is no longer picked automatically.
    generate_max_failures: int = Field(3, ge=1, le=20)
    # Only clusters with an article this recent are generated (old news is skipped).
    generate_max_age_hours: int = Field(96, ge=1, le=24 * 30)
    generate_max_clusters_per_run: int = Field(20, ge=1, le=1000)
    # What the model reads per cluster: the primary source first, then the closest ones.
    generate_max_articles: int = Field(4, ge=1, le=10)
    generate_max_chars_per_article: int = Field(3500, ge=500, le=20_000)

    # Embeddings: Hugging Face model (used from Job 7)
    embedding_provider: Literal["huggingface"] = "huggingface"
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    embedding_dim: int = 384
    hf_token: SecretStr | None = None
    embedding_batch_size: int = Field(32, ge=1, le=512)
    # "cpu" works everywhere. "mps" (Apple GPU) or "cuda" can be faster, but the
    # current PyTorch's Apple GPU support crashes on macOS 14, so CPU is the default.
    embedding_device: Literal["cpu", "mps", "cuda"] = "cpu"

    # Clustering (Job 7). Similarities are cosine (0-1) between an article's embedding
    # and a cluster's average embedding; title similarity is headline word overlap (0-1).
    # Defaults calibrated on real AI news with bge-small, where unrelated articles
    # still score ~0.6 and different stories about the same company reach ~0.86.
    # Only clusters with an article within this window can receive new articles.
    cluster_window_hours: int = Field(96, ge=1, le=24 * 30)
    # Merge on meaning alone at or above this.
    cluster_merge_threshold: float = Field(0.88, ge=0, le=1)
    # Or merge at or above this when the headlines also agree...
    cluster_title_assist_threshold: float = Field(0.84, ge=0, le=1)
    # ...meaning title similarity at least this.
    cluster_title_min: float = Field(0.45, ge=0, le=1)
    # Below a merge but at or above this: kept separate, recorded as a possible duplicate
    # for the reviewer. Never merged automatically.
    cluster_uncertain_threshold: float = Field(0.80, ge=0, le=1)
    # How many nearest clusters to compare each article with.
    cluster_candidates: int = Field(5, ge=1, le=50)

    @model_validator(mode="after")
    def _check_cluster_thresholds(self) -> "Settings":
        if not (
            self.cluster_uncertain_threshold
            <= self.cluster_title_assist_threshold
            <= self.cluster_merge_threshold
        ):
            raise ValueError(
                "Cluster thresholds must satisfy CLUSTER_UNCERTAIN_THRESHOLD <= "
                "CLUSTER_TITLE_ASSIST_THRESHOLD <= CLUSTER_MERGE_THRESHOLD"
            )
        return self

    def public_summary(self) -> dict[str, object]:
        """Config safe to print or log: secrets are reported only as set/unset."""
        out: dict[str, object] = {}
        for name, value in self.model_dump().items():
            if isinstance(value, SecretStr):
                out[name] = "<set>"
            elif name in {"database_url", "groq_api_key", "hf_token"}:
                out[name] = "<set>" if value else "<unset>"
            else:
                out[name] = value
        return out


@lru_cache
def get_settings() -> Settings:
    return Settings()
