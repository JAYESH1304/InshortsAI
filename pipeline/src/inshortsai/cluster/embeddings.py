"""Text embeddings for semantic similarity.

The model is a Hugging Face sentence-embedding model run locally with
sentence-transformers (default BAAI/bge-small-en-v1.5, 384 dimensions). It is
downloaded once into the Hugging Face cache (~/.cache/huggingface, or HF_HOME)
and then works offline. The output size must match EMBEDDING_DIM and the
vector(384) database columns.
"""

from collections.abc import Sequence
from typing import Protocol

from inshortsai.config import Settings
from inshortsai.log import get_logger

log = get_logger(__name__)

# bge-small reads at most 512 tokens; ~2,000 characters of the article is plenty
# to tell which development it is about.
MAX_BODY_CHARS = 2000


class Embedder(Protocol):
    model_name: str
    dim: int

    def embed(self, texts: Sequence[str]) -> list[list[float]]:
        """Unit-length vectors, one per text."""
        ...


class EmbeddingConfigError(RuntimeError):
    """The configured model can't be used (wrong size, not downloadable, ...)."""


class LocalEmbedder:
    """sentence-transformers model running on this machine (CPU, or Apple GPU if available)."""

    def __init__(self, settings: Settings) -> None:
        self.model_name = settings.embedding_model
        self.dim = settings.embedding_dim
        self.batch_size = settings.embedding_batch_size
        self.device = settings.embedding_device
        self._model = None

    def _load(self):
        if self._model is None:
            from sentence_transformers import SentenceTransformer  # heavy import, load lazily

            log.info("embedding_model_loading", model=self.model_name)
            token = None  # public models need no token; HF_TOKEN is read from the env if set
            try:
                model = SentenceTransformer(self.model_name, device=self.device, token=token)
            except OSError as exc:
                raise EmbeddingConfigError(
                    f"Could not load embedding model '{self.model_name}': {exc}. The first run "
                    "needs internet access to download it from Hugging Face."
                ) from exc
            size = model.get_embedding_dimension()
            if size != self.dim:
                raise EmbeddingConfigError(
                    f"Model '{self.model_name}' produces {size}-dimensional vectors, but "
                    f"EMBEDDING_DIM is {self.dim} (and the database columns are vector(384)). "
                    "Use a 384-dimensional model, or change both with a migration."
                )
            self._model = model
        return self._model

    def embed(self, texts: Sequence[str]) -> list[list[float]]:
        if not texts:
            return []
        vectors = self._load().encode(
            list(texts),
            batch_size=self.batch_size,
            normalize_embeddings=True,
            convert_to_numpy=True,
            show_progress_bar=False,
        )
        return [v.astype(float).tolist() for v in vectors]


def article_embedding_text(title: str, excerpt: str | None, body: str | None) -> str:
    """What an article is about: its headline plus the start of its text."""
    lead = (body or excerpt or "").strip()
    return f"{title.strip()}\n\n{lead[:MAX_BODY_CHARS]}".strip()


def to_pgvector(vector: Sequence[float]) -> str:
    """pgvector text format, e.g. '[0.1,0.2]'."""
    return "[" + ",".join(f"{x:.6f}" for x in vector) + "]"
