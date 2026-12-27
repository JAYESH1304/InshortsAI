"""The real embedding model, end to end. Opt-in: needs the model download (~130 MB).

RUN_MODEL_TESTS=1 uv run pytest tests/cluster/test_real_model.py
"""

import math
import os

import pytest

from inshortsai.cluster.embeddings import EmbeddingConfigError, LocalEmbedder
from inshortsai.config import Settings

pytestmark = pytest.mark.skipif(
    not os.environ.get("RUN_MODEL_TESTS"), reason="RUN_MODEL_TESTS not set"
)


def cos(a, b):
    return sum(x * y for x, y in zip(a, b, strict=True))


def test_same_story_scores_above_merge_and_unrelated_below_uncertain():
    s = Settings(_env_file=None)
    same_a, same_b, other = LocalEmbedder(s).embed(
        [
            "OpenAI releases GPT-Live with full-duplex video\n\nOpenAI today launched a "
            "real-time voice and video model for ChatGPT that can see and talk at once.",
            "OpenAI adds live video chat to ChatGPT\n\nChatGPT users can now hold live "
            "video conversations, thanks to OpenAI's new GPT-Live model.",
            "Nvidia earnings beat expectations\n\nThe chipmaker reported record data "
            "center revenue for the quarter, sending shares higher.",
        ]
    )
    assert len(same_a) == 384
    assert math.isclose(cos(same_a, same_a), 1.0, abs_tol=1e-4)
    assert cos(same_a, same_b) >= s.cluster_merge_threshold
    assert cos(same_a, other) < s.cluster_uncertain_threshold


def test_wrong_dimension_is_reported():
    with pytest.raises(EmbeddingConfigError, match="384"):
        LocalEmbedder(Settings(_env_file=None, embedding_dim=768)).embed(["x"])
