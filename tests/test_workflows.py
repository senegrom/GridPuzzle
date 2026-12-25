"""What the GitHub workflows do with the Python solver: the legs of Extended CI
and of Forward compatibility, the versions that CI installs, and that no job
leaves a test out.

tests/workflows.test.mjs has everything else about the workflows. These tests
read the files as text too, since the project has no YAML parser; the helpers
below rely on the two-space indentation the files use.
"""

from __future__ import annotations

import glob
import re
import subprocess
import sys
import textwrap
import tomllib
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent
_GITHUB = _ROOT / ".github"


def _workflow(name: str) -> str:
    return (_GITHUB / "workflows" / name).read_text(encoding="utf-8")


def _jobs(text: str) -> dict[str, str]:
    """Each job's id and the text of its definition."""
    body = text.split("\njobs:\n", 1)[1]
    parts = re.split(r"^  ([A-Za-z0-9_-]+):[ \t]*$", body, flags=re.M)
    return dict(zip(parts[1::2], parts[2::2], strict=True))


def _filter_selects(patterns: list[str], path: str) -> bool:
    """Whether a workflow paths filter with these patterns selects `path`.

    GitHub's rules: `*` stops at a slash, `**` crosses directories, and the
    last pattern that matches decides, a `!` pattern excluding.
    """
    selected = False
    for pattern in patterns:
        negated = pattern.startswith("!")
        expression = glob.translate(
            pattern.removeprefix("!"), recursive=True, include_hidden=True, seps="/"
        )
        if re.fullmatch(expression, path):
            selected = not negated
    return selected


def _step(job: str, marker: str) -> str:
    """The text of the step in `job` whose lines include `marker`."""
    (step,) = [step for step in re.split(r"^      - ", job, flags=re.M) if marker in step]
    return step


def _push_paths(text: str, event: str = "push") -> list[str]:
    """The push trigger's `paths` list, or another event's."""
    trigger = re.search(rf"^  {event}:\n((?:    .*\n|[ \t]*\n)+)", text, re.M).group(1)
    block = re.search(r"^    paths:\n((?:      .*\n)+)", trigger, re.M).group(1)
    return [
        line.strip()[2:].strip('"')
        for line in block.splitlines()
        if line.strip().startswith("- ")
    ]


def _files(path: str) -> set[str]:
    """A file, or every file under a directory, relative to the root."""
    full = _ROOT / path
    if full.is_file():
        return {path}
    return {
        found.relative_to(_ROOT).as_posix()
        for found in full.rglob("*")
        if found.is_file() and "__pycache__" not in found.parts
    }


def _extended_selections() -> list[list[str]]:
    """Each Extended CI corpus entry's pytest arguments."""
    text = _workflow("extended.yml")
    selections = []
    for match in re.finditer(r"^(\s+)selection: (>-\n((?:\1  .*\n)+)|.+\n)", text, re.M):
        selections.append((match.group(3) or match.group(2)).split())
    return selections


def test_extended_ci_runs_when_what_its_jobs_read_changes():
    paths = _push_paths(_workflow("extended.yml"))
    read = {
        argument.split("::")[0]
        for selection in _extended_selections()
        for argument in selection
    }
    read |= {
        "tests/helpers.py",
        "Examples/Sudoku/16x16/Metcalf-16x16-NP.clp",
        "Examples/Slitherlink/Tatham/H7x7-L10-W5.clp",
        "scripts/run_new_family_corpus.py",
        ".github/workflows/extended.yml",
        # every job installs the project through setup-project, whose pins
        # Dependabot moves
        "pyproject.toml",
        ".github/actions/setup-project/action.yml",
        ".github/actions/setup-project/constraints.txt",
    }
    assert len(read) > 10
    assert {path for path in read if not _filter_selects(paths, path)} == set()
    # And nothing else: a push path that no job reads starts every Extended
    # job for nothing (five renamed test files once did). The jobs import the
    # solver and read the corpora, so those trees count as read.
    read |= _files("gridsolver") | _files("Examples")
    unused = [pattern for pattern in paths if not pattern.startswith("!")
              and not any(_filter_selects([pattern], path) for path in read)]
    assert unused == []


def test_extended_ci_runs_on_a_pull_request_for_the_files_a_push_runs_it_for():
    """A solver change that breaks a corpus is red before it is merged:
    nothing on master waits for Extended CI, the deployment included."""
    text = _workflow("extended.yml")
    assert _push_paths(text, "pull_request") == _push_paths(text)


def test_extended_ci_solves_every_new_family_file_in_exactly_one_shard():
    from scripts.run_new_family_corpus import FAMILY_DIRECTORIES

    job = _jobs(_workflow("extended.yml"))["new-family-corpus"]
    entries = re.findall(r"- \{ family: (\w+), shard: (\d+), shards: (\d+) \}", job)
    shards: dict[str, set[tuple[int, int]]] = {}
    for family, shard, count in entries:
        shards.setdefault(family, set()).add((int(shard), int(count)))
    assert set(shards) == set(FAMILY_DIRECTORIES)
    for family, pairs in shards.items():
        (count,) = {count for _, count in pairs}
        assert sorted(shard for shard, _ in pairs) == list(range(count)), family
    assert '--shard-count "${{ matrix.shards }}"' in job
    assert "name: new-family-${{ matrix.family }}-${{ matrix.shard }}" in job


def test_each_forward_compatibility_leg_is_named_for_the_python_it_sets_up():
    """Its version, free-threaded when it is, and prerelease exactly when it
    allows prereleases, which only a CPython without a final release needs:
    setup-python takes the final release once there is one. So a leg allows
    prereleases exactly when its version is not in FINAL_RELEASES, the record
    of final releases that the weekly Runtime pins run holds to
    actions/python-versions' manifest."""
    from scripts.check_runtime_pins import FINAL_RELEASES, compatibility_legs

    text = _workflow("forward-compatibility.yml")
    assert "    name: ${{ matrix.label }}\n" in _jobs(text)["compatibility"]
    for label, version, freethreaded, prereleases in compatibility_legs(text):
        built = " free-threaded" if freethreaded else ""
        upcoming = " prerelease" if prereleases else ""
        assert label == f"Python {version}{built}{upcoming}"
        released = version in FINAL_RELEASES
        assert prereleases != released, (
            f"{label}: setup-python takes {version}'s final release"
            if released
            else f"{label}: {version} has no final release in FINAL_RELEASES"
        )


def _dependabot_entry(ecosystem: str) -> str:
    text = (_GITHUB / "dependabot.yml").read_text(encoding="utf-8")
    entries = re.split(r"^  - ", text, flags=re.M)[1:]
    (entry,) = [entry for entry in entries if entry.startswith(f"package-ecosystem: {ecosystem}\n")]
    return entry


def _requirement_name(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def _constraints() -> dict[str, str]:
    lines = (_GITHUB / "actions" / "setup-project" / "constraints.txt").read_text(encoding="utf-8")
    pins = {}
    for line in lines.splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        # Dependabot's pip support treats a .txt file as a requirements file
        # when every line is blank, a comment or a requirement.
        match = re.fullmatch(r"([A-Za-z0-9][A-Za-z0-9._-]*)==(\d+(?:\.\d+)*)", line)
        assert match, line
        pins[_requirement_name(match[1])] = match[2]
    return pins


def test_ci_installs_the_pinned_versions_dependabot_keeps_current():
    entry = _dependabot_entry("pip")
    assert 'directory: "/.github/actions/setup-project"' in entry
    assert "versioning-strategy: increase" in entry
    action = (_GITHUB / "actions" / "setup-project" / "action.yml").read_text(encoding="utf-8")
    assert 'constraints="$GITHUB_ACTION_PATH/constraints.txt"' in action
    assert 'export PIP_CONSTRAINT="$constraints"' in action
    assert 'export PIP_BUILD_CONSTRAINT="$constraints"' in action
    for name in ("PIP_CONSTRAINT", "PIP_BUILD_CONSTRAINT"):
        assert f'echo "{name}=${name}" >> "$GITHUB_ENV"' in action
    assert ".github/actions/setup-project/constraints.txt" in action, "the pip cache key"
    python = re.search(r'python-version: "([\d.]+)"', action).group(1)
    assert (_GITHUB / "actions" / "setup-project" / ".python-version").read_text().strip() == python
    pins = _constraints()
    project = tomllib.loads((_ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]
    requirements = [*project["dependencies"]]
    for extra in project["optional-dependencies"].values():
        requirements += extra
    for requirement in requirements:
        name, minimum = re.fullmatch(r"([A-Za-z0-9._-]+)>=([\d.]+)", requirement).groups()
        pinned = pins[_requirement_name(name)]
        assert _release(pinned) >= _release(minimum), requirement
    assert {"pip", "setuptools"} <= pins.keys()


def _release(version: str) -> tuple[int, ...]:
    parts = [int(part) for part in version.split(".")]
    return tuple(parts + [0] * (3 - len(parts)))


def test_ci_tests_the_lowest_versions_pyproject_allows():
    job = _jobs(_workflow("ci.yml"))["lower-bounds"]
    assert "uses: ./.github/actions/setup-project\n" in job
    assert 'lower-bounds: "true"' in job
    # Every extra with lower bounds: the dependencies plus dev and corpus.
    assert "extras: dev,corpus\n" in job
    assert 'python -X dev -m pytest -q tests -m "not slow"' in job
    action = (_GITHUB / "actions" / "setup-project" / "action.yml").read_text(encoding="utf-8")
    assert 'python scripts/lower_bounds.py "$EXTRAS" | tee "$constraints"' in action


# For each requirement whose older releases have published advisories (OSV,
# 2026-10-19), the first release without any. pyproject.toml's lower bounds
# stay at or above these, so that no installation it allows, the
# lower-bounds job's included, gets a release with a known vulnerability.
_FIRST_WITHOUT_ADVISORIES = {
    # 12.3.0 fixes 13 CVEs, among them CVE-2026-59205 (a heap write in
    # ImageCms), CVE-2026-59199 (paste and crop out of bounds) and
    # CVE-2026-54058. 11.3.0 has 12 of them, and six more that 12.1.1 and
    # 12.2.0 fixed.
    "pillow": "12.3",
    # CVE-2025-71176, pytest's temporary directory handling
    "pytest": "9.0.3",
}


def test_no_lower_bound_allows_a_release_with_a_published_advisory():
    project = tomllib.loads((_ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]
    requirements = [*project["dependencies"]]
    for extra in project["optional-dependencies"].values():
        requirements += extra
    bounds = {}
    for requirement in requirements:
        name, minimum = re.fullmatch(r"([A-Za-z0-9._-]+)>=([\d.]+)", requirement).groups()
        bounds[_requirement_name(name)] = minimum
    for name, fixed in _FIRST_WITHOUT_ADVISORIES.items():
        assert _release(bounds[name]) >= _release(fixed), f"{name}>={bounds[name]} allows releases fixed in {fixed}"


def _collect(*arguments: str, cwd: Path = _ROOT) -> set[str]:
    """The node ids pytest itself collects with these arguments."""
    result = subprocess.run(
        [sys.executable, "-m", "pytest", "--collect-only", "-q", "-p", "no:cacheprovider", *arguments],
        cwd=cwd, capture_output=True, text=True, check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    return {line.strip() for line in result.stdout.splitlines() if "::" in line}


def test_every_slow_test_runs_in_extended_ci():
    """Per-push CI deselects `slow`, so a slow test runs only where an
    Extended CI entry selects it; wire a new one into extended.yml."""
    slow = _collect("tests", "-m", "slow")
    assert "tests/test_basic.py::test_sudo1" in slow
    selected = _collect(*[argument for selection in _extended_selections() for argument in selection])
    assert sorted(slow - selected) == []


def test_pytest_sees_every_way_to_mark_a_test_slow(tmp_path):
    """Why the guard above asks pytest: a source scan missed a marked class,
    a marked parameter and an aliased marker."""
    (tmp_path / "pytest.ini").write_text("[pytest]\nmarkers =\n    slow: slow\n", encoding="utf-8")
    (tmp_path / "test_spellings.py").write_text(
        textwrap.dedent("""\
            import pytest

            slow = pytest.mark.slow

            @pytest.mark.slow
            class TestCorpus:
                def test_in_class(self):
                    pass

            @pytest.mark.parametrize("x", [1, pytest.param(2, marks=pytest.mark.slow)])
            def test_param(x):
                pass

            @slow
            def test_alias():
                pass

            def test_fast():
                pass
            """),
        encoding="utf-8",
    )
    assert _collect("-m", "slow", cwd=tmp_path) == {
        "test_spellings.py::TestCorpus::test_in_class",
        "test_spellings.py::test_param[2]",
        "test_spellings.py::test_alias",
    }


def test_the_forward_compatibility_legs_hold_this_project_to_its_warnings_and_not_pip():
    """Warnings are errors there, so that a deprecation that will break this
    project shows while the release is a prerelease. pip is not this project:
    run under the same setting, it ended the 3.16 leg inside
    actions/setup-python, before a test ran, when an alpha deprecated a call
    of pip's own (December 2026). One step sets the warnings for every step
    after it. All that installs stands before that step, and all that runs
    this project's code after it."""
    text = _workflow("forward-compatibility.yml")
    code = "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))
    steps = re.split(r"^      - ", _jobs(code)["compatibility"], flags=re.M)[1:]
    (strict,) = [k for k, step in enumerate(steps) if "PYTHONWARNINGS" in step]
    assert code.count("PYTHONWARNINGS") == 1, "set in one place, for the steps after it"
    assert 'run: echo "PYTHONWARNINGS=$WARNINGS" >> "$GITHUB_ENV"' in steps[strict]
    assert not re.search(r"^        if:", steps[strict], re.M), "on every leg"
    for category in ("DeprecationWarning", "PendingDeprecationWarning", "ResourceWarning", "SyntaxWarning"):
        assert re.search(rf'[",]error::{category},', steps[strict]), category
    installs = [k for k, step in enumerate(steps) if re.search(r"-m pip\b|actions/setup-python@", step)]
    runs = [k for k, step in enumerate(steps) if re.search(r"\bgridpuzzle\b|\bpython (?:-c|-X|-m compileall)\b", step)]
    assert len(installs) == 2 and len(runs) == 4
    assert max(installs) < strict < min(runs)


def test_nothing_narrows_the_bounded_suite_and_only_a_chosen_ruff_lints():
    """Each of the three jobs that run the bounded suite has one step that does,
    whose command is held to its end: nothing else narrows what a job runs. The
    two CI jobs that choose their ruff, the pinned one and the lowest allowed,
    lint the tree with it. The forward-compatibility legs install whatever ruff
    is newest, which can flag what a pull request never touched: no step there
    runs it."""
    job = _jobs(_workflow("forward-compatibility.yml"))["compatibility"]
    assert _pytest_command(job) == 'python -X dev -m pytest -q tests -m "not slow" --durations=10'
    assert [line for line in job.splitlines() if "ruff" in line and not line.lstrip().startswith("#")] == []
    ci = _jobs(_workflow("ci.yml"))
    assert _pytest_command(ci["core"]) == 'python -X dev -m pytest -q tests -m "not slow" --durations=10'
    assert _pytest_command(ci["lower-bounds"]) == 'python -X dev -m pytest -q tests -m "not slow"'
    for name in ("core", "lower-bounds"):
        assert "        run: python -m ruff check .\n" in ci[name], name


def _pytest_command(job: str) -> str:
    """The command of the one step of `job` that runs pytest, on one line as
    the runner gets it: the step's `run:`, a folded block's lines joined."""
    step = _step(job, "-m pytest")
    (run,) = re.findall(r"^        run: (.*(?:\n          .*)*)$", step, re.M)
    return " ".join(run.removeprefix(">-").split())
