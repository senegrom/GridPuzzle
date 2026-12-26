import pytest

from corpus import validate_target as validation


@pytest.fixture
def break_check(monkeypatch, tmp_path):
    """Call it, and no target can be checked any more, as without Node.

    Taken for a refusal of every target, that would empty the corpus.
    """
    def run():
        monkeypatch.setattr(validation, "CHECK", tmp_path / "missing.mjs")
        validation.checker.cache_clear()

    yield run
    validation.checker.cache_clear()
