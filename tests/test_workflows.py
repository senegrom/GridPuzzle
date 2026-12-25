"""The GitHub workflows' structure: what every pull request reports and why.

These read the workflow files as text, since the project has no YAML parser;
the helpers below rely on the two-space indentation the files use.
"""

from __future__ import annotations

import fnmatch
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import textwrap
import tomllib
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parent.parent
_GITHUB = _ROOT / ".github"
# The workflows every pull request runs. Each must report on every pull
# request, because a required check that never reports stays pending forever.
# (extended.yml runs on one too, but only where its paths are touched: its
# checks must never be required.)
_PULL_REQUEST_WORKFLOWS = (
    "ci.yml",
    "browser-tests.yml",
    "browser-pages.yml",
    "scan-input.yml",
    "forward-compatibility.yml",
)
# Those whose first job decides whether the others need to run.
_GATED_WORKFLOWS = (
    "ci.yml",
    "browser-pages.yml",
    "scan-input.yml",
    "forward-compatibility.yml",
)
_MASTER_ONLY = "if: github.ref == 'refs/heads/master'"


def _workflow(name: str) -> str:
    return (_GITHUB / "workflows" / name).read_text(encoding="utf-8")


def _event_settings(text: str, event: str) -> list[str] | None:
    """The non-comment lines nested under `event` in `on:`, or None."""
    on = re.search(r"^on:\n((?:[ \t]+.*\n|[ \t]*\n)*)", text, re.M)
    assert on, "no on: block"
    lines = on.group(1).splitlines()
    for index, line in enumerate(lines):
        if re.fullmatch(rf"  {event}:[ \t]*(#.*)?", line):
            settings = []
            for nested in lines[index + 1:]:
                if not nested.strip() or nested.strip().startswith("#"):
                    continue
                if not nested.startswith("    "):
                    break
                settings.append(nested.strip())
            return settings
    return None


def _jobs(text: str) -> dict[str, str]:
    """Each job's id and the text of its definition."""
    body = text.split("\njobs:\n", 1)[1]
    parts = re.split(r"^  ([A-Za-z0-9_-]+):[ \t]*$", body, flags=re.M)
    return dict(zip(parts[1::2], parts[2::2], strict=True))


def _needs(job: str) -> list[str]:
    match = re.search(r"^    needs: (.+)$", job, re.M)
    if not match:
        return []
    return [name.strip() for name in match.group(1).strip("[]").split(",")]


def _gated(jobs: dict[str, str]) -> list[str]:
    """The jobs a changes job gates, in file order: all but it, the result
    job and the jobs that run only on master."""
    return [job for job, body in jobs.items() if job not in ("changes", "result") and _MASTER_ONLY not in body]


def _changes_paths(text: str) -> list[str]:
    """The patterns a workflow's changes job passes to changed-paths."""
    match = re.search(
        r"uses: \./\.github/actions/changed-paths\n\s+with:\n(?:\s+#.*\n)*"
        r"(\s+)paths: \|\n((?:\1  .*\n)+)",
        text,
    )
    assert match, "no changed-paths step with a paths block"
    return [line.strip() for line in match.group(2).splitlines()]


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


def _bash() -> str | None:
    """The bash GitHub runs these scripts with: Git's on Windows, where
    System32's bash.exe starts WSL instead; the system's elsewhere."""
    if sys.platform != "win32":
        return shutil.which("bash")
    git = shutil.which("git")
    if git:
        for base in Path(git).resolve().parents[:3]:
            if (base / "bin" / "bash.exe").is_file():
                return str(base / "bin" / "bash.exe")
    found = shutil.which("bash")
    return found if found and "system32" not in found.lower() else None


# The tests marked `gate` check the jobs that decide whether other jobs run.
# They must not run behind those jobs: a pull request that broke
# changed-paths or a result job would skip the very tests that catch it, so
# browser-tests.yml runs them with nothing deciding whether they run.
@pytest.mark.gate
@pytest.mark.parametrize("name", _PULL_REQUEST_WORKFLOWS)
def test_every_pull_request_runs_the_workflow(name):
    settings = _event_settings(_workflow(name), "pull_request")
    assert settings is not None, f"{name} no longer runs on pull requests"
    # A filtered-out workflow never reports its checks, so a required one
    # would stay pending; a changes job decides what runs instead.
    assert settings == [], f"{name} filters its pull requests: {settings}"


@pytest.mark.gate
@pytest.mark.parametrize("name", _GATED_WORKFLOWS)
def test_the_changes_job_gates_every_job_and_the_result_job_checks_them(name):
    jobs = _jobs(_workflow(name))
    assert {"changes", "result"} <= jobs.keys()
    gated = _gated(jobs)
    for index, job in enumerate(gated):
        needs = _needs(jobs[job])
        if "changes" in needs:
            assert "    if: needs.changes.outputs.relevant == 'true'\n" in jobs[job], job
        else:
            # skipped along with the gated job it needs
            assert needs and set(needs) <= set(gated[:index]), f"{job} is not gated"
    assert gated, f"{name} gates nothing"
    result = jobs["result"]
    assert "    if: always()\n" in result
    assert _needs(result) == ["changes", *gated]
    assert "CHANGES: ${{ needs.changes.result }}" in result
    assert "RELEVANT: ${{ needs.changes.outputs.relevant }}" in result
    checked = re.search(r"RESULTS: (.*)", result).group(1)
    assert checked == " ".join(f"${{{{ needs.{job}.result }}}}" for job in gated)
    changes = jobs["changes"]
    assert "fetch-depth: 2" in changes
    assert (
        "relevant: ${{ github.event_name != 'pull_request' || "
        "steps.diff.outputs.relevant == 'true' }}"
    ) in changes


@pytest.mark.gate
def test_a_deployment_waits_for_every_job_its_result_job_checks():
    """deploy does not need the result job, so it publishes as soon as the
    jobs it needs have succeeded. Those must be every gated job, a job split
    out of live-acceptance later as much as the ones there are now, and
    configure, which checks that Pages is set up."""
    deployments = {}
    for path in sorted((_GITHUB / "workflows").glob("*.yml")):
        jobs = _jobs(path.read_text(encoding="utf-8"))
        for job, body in jobs.items():
            if re.search(r"^    environment:$", body, re.M):
                deployments[f"{path.name} {job}"] = (set(_needs(body)), set(_gated(jobs)))
    assert deployments.keys() == {"browser-pages.yml deploy"}
    for deployment, (needs, gated) in deployments.items():
        assert {"build", "live-acceptance", "live-camera"} <= gated
        assert gated <= needs, f"{deployment} publishes without waiting for {sorted(gated - needs)}"
        assert "configure" in needs, deployment


@pytest.mark.gate
def test_result_jobs_hold_one_policy():
    """The four result jobs differ only in the jobs they check."""
    steps = set()
    for name in _GATED_WORKFLOWS:
        result = _jobs(_workflow(name))["result"]
        steps.add(re.sub(r"RESULTS: .*", "RESULTS:", result.split("steps:", 1)[1]))
    assert len(steps) == 1


def _result_script(name: str) -> tuple[str, int]:
    """A result job's shell script and the number of job results it checks."""
    result = _jobs(_workflow(name))["result"]
    script = re.search(r"^        run: \|\n((?:          .*\n?)+)", result, re.M).group(1)
    return textwrap.dedent(script), re.search(r"RESULTS: (.*)", result).group(1).count("${{")


def _result_cases(width: int) -> list[tuple[str, str, list[str], bool]]:
    """(changes job result, relevant, gated job results, whether the check passes)."""
    ran, skipped = ["success"] * width, ["skipped"] * width
    return [
        ("success", "true", ran, True),
        ("success", "true", ["failure", *ran[1:]], False),
        ("success", "true", [*ran[:-1], "cancelled"], False),
        # the changes asked for the suites and nothing ran
        ("success", "true", skipped, False),
        ("success", "false", skipped, True),
        ("success", "false", [*skipped[:-1], "success"], False),
        # a failed or cancelled changes job skips everything after it
        ("failure", "", skipped, False),
        ("cancelled", "", skipped, False),
        ("skipped", "", skipped, False),
    ]


@pytest.mark.gate
@pytest.mark.skipif(_bash() is None, reason="needs the bash GitHub runs the script with")
@pytest.mark.parametrize("name", _GATED_WORKFLOWS)
def test_result_jobs_pass_only_when_every_job_the_changes_call_for_succeeded(name):
    """Run each result job's script the way GitHub does (`bash -e {0}`)."""
    script, width = _result_script(name)
    assert width >= 1
    for changes, relevant, results, passes in _result_cases(width):
        run = subprocess.run(
            [_bash(), "-e", "-c", script],
            env={**os.environ, "CHANGES": changes, "RELEVANT": relevant, "RESULTS": " ".join(results)},
            capture_output=True, text=True, check=False,
        )
        assert (run.returncode == 0) == passes, (name, changes, relevant, results, run.stdout, run.stderr)


_COMMIT, _LATER, _APP, _OTHER_APP = "a" * 40, "b" * 40, "1" * 64, "2" * 64


def _build_info(content: str | None) -> str:
    return json.dumps({"commit": _COMMIT, "build": _COMMIT[:12], **({"content": content} if content else {}), "packages": []}, indent=2) + "\n"


def _publishes(tmp_path: Path, *, event="push", newest=f"573 {_COMMIT}", content=_APP, online: str | None = None):
    """Run the deploy job's deciding step as run 573 of _COMMIT, with GitHub's
    answer `newest` (None: it fails) and the site's build-info.json `online`
    (None: it cannot be fetched). Returns the process and the step's output."""
    step = _step(_jobs(_workflow("browser-pages.yml"))["deploy"], "id: decide")
    script = textwrap.dedent(step.split("        run: |\n", 1)[1])
    (tmp_path / "online.json").write_text(online or "", encoding="utf-8", newline="\n")
    # Functions, which come before any program: Git's bash on Windows puts its own curl first in PATH.
    gh = f'echo "$*" >> asked; echo "{newest}"' if newest else "return 1"
    curl = 'echo "$*" >> asked; cat online.json' if online is not None else "return 22"
    run = subprocess.run(
        [_bash(), "-e", "-c", f"gh() {{ {gh}; }}\ncurl() {{ {curl}; }}\n{script}"], cwd=tmp_path, capture_output=True, text=True, check=False,
        env={**os.environ, "GITHUB_OUTPUT": "output", "GITHUB_EVENT_NAME": event, "GITHUB_REPOSITORY": "owner/app",
             "GITHUB_RUN_NUMBER": "573", "GITHUB_SHA": _COMMIT, "CONTENT": content, "SITE": "https://owner.example/app"},
    )
    output = tmp_path / "output"
    return run, output.read_text(encoding="utf-8") if output.exists() else ""


_NEEDS_BASH = pytest.mark.skipif(_bash() is None, reason="needs the bash GitHub runs the script with")
_NEEDS_NODE = pytest.mark.skipif(shutil.which("node") is None, reason="asks scripts/build_web.cjs for its inputs")


@_NEEDS_BASH
@pytest.mark.parametrize("case, publish", [
    ({"online": _build_info(_APP)}, "false"),
    ({"online": _build_info(_OTHER_APP)}, "true"),
    # In doubt it publishes: a site from before the digest, one that does not
    # answer, one that answers with something else, a build without a digest.
    ({"online": _build_info(None)}, "true"),
    ({"online": None}, "true"),
    ({"online": "<html>Not found</html>"}, "true"),
    ({"online": _build_info(None), "content": ""}, "true"),
    # Someone who starts a run by hand wants the site put online again.
    ({"online": _build_info(_APP), "event": "workflow_dispatch"}, "true"),
    # The newest push is an older run than one started by hand, or this one.
    ({"online": _build_info(_OTHER_APP), "event": "workflow_dispatch", "newest": f"570 {_LATER}"}, "true"),
    # A commit pushed twice has two runs, as 103 and 104 were.
    ({"online": _build_info(_OTHER_APP), "newest": f"574 {_COMMIT}"}, "true"),
], ids=["same app", "changed app", "no digest online", "site down", "not the site", "no digest here", "by hand", "by hand after a push", "same commit again"])
def test_a_run_publishes_only_a_changed_app(tmp_path, case, publish):
    run, output = _publishes(tmp_path, **case)
    assert (run.returncode, output) == (0, f"publish={publish}\n"), run.stderr
    assert ("::notice::Not published" in run.stdout) == (publish == "false")
    if case["online"] is not None:
        runs, site = (tmp_path / "asked").read_text(encoding="utf-8").splitlines()
        # The stand-in runs no jq, so the whole question is compared.
        assert runs == (
            'api repos/owner/app/actions/workflows/browser-pages.yml/runs?branch=master&per_page=100 --jq '
            '[.workflow_runs[] | select(.event == "push" or .event == "workflow_dispatch")] '
            '| max_by(.run_number) | "\\(.run_number) \\(.head_sha)"'
        )
        assert site.endswith("https://owner.example/app/build-info.json")


@_NEEDS_BASH
@pytest.mark.parametrize("event", ["push", "workflow_dispatch"])
def test_a_run_never_publishes_once_a_newer_commit_is_on_master(tmp_path, event):
    run, output = _publishes(tmp_path, event=event, newest=f"574 {_LATER}", online=_build_info(_OTHER_APP))
    assert run.returncode == 1 and output == ""
    assert f"::error::Not published: commit {_LATER} came to master after" in run.stdout


@_NEEDS_BASH
@pytest.mark.parametrize("newest", [None, "null null", f"{_COMMIT} 573"], ids=["fails", "names no run", "not a number"])
def test_a_run_publishes_nothing_where_github_cannot_say_which_commit_is_the_newest(tmp_path, newest):
    run, output = _publishes(tmp_path, newest=newest, online=_build_info(_OTHER_APP))
    assert run.returncode != 0 and output == ""


def test_the_decision_is_made_afresh_in_every_attempt_and_the_publication_waits_for_it():
    """Re-running failed jobs keeps the outputs of the jobs that passed, so the
    deciding step must be in the job that publishes, before it."""
    jobs = _jobs(_workflow("browser-pages.yml"))
    decide, publish = (_step(jobs["deploy"], marker) for marker in ("id: decide", "actions/deploy-pages@"))
    assert jobs["deploy"].index(decide) < jobs["deploy"].index(publish)
    assert "        if: steps.decide.outputs.publish == 'true'\n" in publish
    assert "CONTENT: ${{ needs.build.outputs.content }}" in decide and "SITE: ${{ needs.configure.outputs.site }}" in decide
    assert "GH_TOKEN: ${{ github.token }}" in decide
    assert "      content: ${{ steps.site.outputs.content }}\n" in jobs["build"]
    assert 'readFileSync("_site/build-info.json", "utf8")).content' in _step(jobs["build"], "id: site")
    assert "      site: ${{ steps.pages.outputs.base_url }}\n" in jobs["configure"]
    assert "      actions: read\n" in jobs["deploy"], "the question for the newest run needs it"


@pytest.mark.gate
def test_the_gate_tests_run_ungated_on_every_pull_request():
    text = _workflow("browser-tests.yml")
    assert _event_settings(text, "pull_request") == []
    job = _jobs(text)["gates"]
    assert "needs:" not in job and "\n    if:" not in job
    assert "python -m pytest -q -m gate tests/test_workflows.py" in job


@pytest.mark.gate
def test_the_repositorys_node_tests_run_on_linux_and_windows_and_start_nothing_else():
    """tests/*.test.mjs run on every pull request with nothing deciding it, and
    in CI on Windows, where the owner builds the site and runs the benchmarks.
    A change of them alone runs no browser suite and no other Python; one of a
    Python test still runs the other Pythons."""
    command = "        run: node --test --test-timeout=60000 tests/*.test.mjs\n"
    ungated = _jobs(_workflow("browser-tests.yml"))["repository"]
    assert "needs:" not in ungated and "\n    if:" not in ungated
    assert command.replace("        run:", "      - run:") in ungated
    blood = _jobs(_workflow("ci.yml"))["blood"]
    assert "          - platform: Windows\n            os: windows-latest\n" in blood
    assert "        if: matrix.platform == 'Windows'\n        working-directory: .\n" in _step(blood, command)
    for test, started in (("tests/static-server.test.mjs", {"ci.yml"}), ("tests/test_basic.py", {"ci.yml", "forward-compatibility.yml"})):
        assert {name for name in _GATED_WORKFLOWS if _filter_selects(_changes_paths(_workflow(name)), test)} == started, test


@pytest.mark.gate
def test_ci_pull_requests_skip_what_its_pushes_skip():
    text = _workflow("ci.yml")
    ignored = re.search(r"^    paths-ignore: \[(.*)\]$", text, re.M).group(1)
    ignored = [item.strip().strip('"') for item in ignored.split(",")]
    assert _changes_paths(text) == ["**", *(f"!{item}" for item in ignored)]


# Paths that probe every pattern's boundaries: documents at any depth, a
# nested LICENSE, suites beside other scripts, the three corpus files the
# scanner-settings suite loads, and the composite actions.
_SAMPLE_PATHS = (
    "README.md",
    "LICENSE",
    "Examples/LatinSquares/LICENSE",
    "Examples/README.txt",
    "Examples/Sudoku/a.clp",
    "Examples/BrowserScanner/Newspaper/ground-truth.json",
    "Examples/BrowserScanner/Newspaper/README.md",
    "Examples/BrowserScanner/External/ground-truth.json",
    "web/app.js",
    "web/README.md",
    "web/tests/model.test.js",
    "scripts/harness.cjs",
    "scripts/live_camera_regressions.cjs",
    "scripts/nested/deep.cjs",
    "scripts/build_web.cjs",
    "scripts/build_web.py",
    "scripts/fetch_live_fixtures.cjs",
    "scripts/fetch_live_fixtures.py",
    "scripts/smoke_wheel.py",
    "package.json",
    "package-lock.json",
    "corpus/score.cjs",
    "corpus/benchmark-runner.cjs",
    "corpus/detect_benchmark.cjs",
    "corpus/benchmark.cjs",
    "corpus/build_corpus.py",
    "gridsolver/solver/solver.py",
    "engine/sat.blood",
    "engine/solver.wasm",
    "tests/test_basic.py",
    "tests/test_data/sudoku2x2.pzl",
    "tests/static-server.test.mjs",
    "pyproject.toml",
    "run.py",
    "benchmarks/record.json",
    ".github/workflows/ci.yml",
    ".github/workflows/browser-pages.yml",
    ".github/workflows/scan-input.yml",
    ".github/workflows/forward-compatibility.yml",
    ".github/actions/setup-scanner/action.yml",
    ".github/actions/setup-project/action.yml",
)


def _action_script() -> str:
    text = (_GITHUB / "actions" / "changed-paths" / "action.yml").read_text(encoding="utf-8")
    assert 'GIT_GLOB_PATHSPECS: "1"' in text
    block = re.search(r"^      run: \|\n((?:        .*\n|[ \t]*\n)+)", text, re.M)
    return textwrap.dedent(block.group(1))


_DOCUMENTS = ("README.md", "web/README.md", "benchmarks/record.md")


@pytest.mark.gate
@pytest.mark.skipif(
    sys.platform == "win32" or not shutil.which("bash") or not shutil.which("git"),
    reason="runs the action's bash script with git, as the Linux runners do",
)
@pytest.mark.parametrize("changed", [_SAMPLE_PATHS, _DOCUMENTS], ids=["everything", "documents"])
@pytest.mark.parametrize("name", _GATED_WORKFLOWS)
def test_changed_paths_selects_what_a_paths_filter_would(name, changed, tmp_path):
    patterns = _changes_paths(_workflow(name))
    # Git applies `:!` exclusions wherever they stand; a paths filter applies
    # them in order. They agree while every exclusion comes last.
    firsts = [not pattern.startswith("!") for pattern in patterns]
    assert firsts == sorted(firsts, reverse=True), patterns
    repo = tmp_path / "repo"
    repo.mkdir()

    def git(*args):
        subprocess.run(
            ["git", "-c", "user.name=test", "-c", "user.email=test@example.com", *args],
            cwd=repo, check=True, capture_output=True,
        )

    git("init", "-q")
    git("commit", "-q", "--allow-empty", "-m", "base")
    for path in changed:
        (repo / path).parent.mkdir(parents=True, exist_ok=True)
        (repo / path).write_text("changed\n", encoding="utf-8")
    git("add", "-A")
    git("commit", "-q", "-m", "change")
    output, temporary = tmp_path / "output", tmp_path / "temporary"
    temporary.mkdir()
    subprocess.run(
        ["bash", "-eo", "pipefail", "-c", _action_script()],
        cwd=repo, check=True, capture_output=True,
        env={**os.environ, "PATHS": "\n".join(patterns), "GIT_GLOB_PATHSPECS": "1",
             "GITHUB_OUTPUT": str(output), "RUNNER_TEMP": str(temporary)},
    )
    selected = set((temporary / "selected").read_text(encoding="utf-8").split())
    expected = {path for path in changed if _filter_selects(patterns, path)}
    assert selected == expected
    assert output.read_text(encoding="utf-8") == f"relevant={str(bool(expected)).lower()}\n"


def test_parse_checks_fail_when_node_or_find_fails():
    r"""`find -exec cmd {} \;` exits 0 whatever cmd reports; xargs does not.
    GitHub runs a step with `bash -e`, so without pipefail the pipeline's
    status is xargs's alone, and a find that fails (a renamed web/) would
    hand xargs nothing and pass."""
    checks = []
    for path in sorted((_GITHUB / "workflows").glob("*.yml")):
        checks += re.findall(r"^.*node --check.*$", path.read_text(encoding="utf-8"), re.M)
    # Once, in "Browser branch tests", which every pull request runs.
    assert len(checks) == 1
    for check in checks:
        assert check.strip().startswith("run: set -o pipefail; find "), check
        assert check.strip().endswith("-print0 | xargs -0 -n1 node --check"), check


def _step(job: str, marker: str) -> str:
    """The text of the step in `job` whose lines include `marker`."""
    (step,) = [step for step in re.split(r"^      - ", job, flags=re.M) if marker in step]
    return step


def test_every_event_runs_the_browser_unit_tests_once():
    """Browser branch tests runs them on pull requests; the deployment's
    build job runs them on every other event, manual runs included."""
    assert _event_settings(_workflow("browser-tests.yml"), "push") is None
    command = "node --test --test-timeout=60000 web/tests/*.test.js"
    unit = _step(_jobs(_workflow("browser-tests.yml"))["unit"], command)
    assert "if:" not in unit
    build = _step(_jobs(_workflow("browser-pages.yml"))["build"], command)
    assert "if: github.event_name != 'pull_request'\n" in build


def test_scanner_quality_runs_after_merge_too():
    """Its suites run in no push workflow, so a weekly run sees what merged
    pull requests combined; a scheduled run makes the changes job say yes."""
    text = _workflow("scan-input.yml")
    (cron,) = _event_settings(text, "schedule")
    assert re.fullmatch(r'- cron: "\d+ \d+ \* \* \d"', cron), cron
    others = {
        line.strip()
        for name in ("extended.yml", "forward-compatibility.yml", "runtime-pins.yml")
        for line in _event_settings(_workflow(name), "schedule") or ()
    }
    assert cron not in others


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


def _site_inputs() -> list[str]:
    """What the site is made of, as scripts/build_web.cjs itself says: files
    and folders, the two that npm ci reads among them."""
    script = "console.log(JSON.stringify(require('./scripts/build_web.cjs').INPUTS))"
    run = subprocess.run(["node", "-e", script], cwd=_ROOT, capture_output=True, text=True, check=True)
    return json.loads(run.stdout)


def _scanner_inputs(workflow: str, *modules: str) -> set[str]:
    """The repository files a workflow of scanner jobs reads.

    The workflow and setup-scanner, what the site is made of (the jobs build
    it, or download one that was built), the scripts the jobs run and
    `modules`, every relative module those load, and the fixture directories
    the suites name. A module counts as loaded when require() or
    createRequire(import.meta.url)() names it by a literal relative path; one
    loaded by a path built at run time, such as
    require(path.join(__dirname, "x.cjs")), is missed, so scripts load their
    modules by literal paths.
    """
    action = _GITHUB / "actions" / "setup-scanner" / "action.yml"
    text = _workflow(workflow) + action.read_text(encoding="utf-8")
    inputs = _files(f".github/workflows/{workflow}")
    inputs |= _files(".github/actions/setup-scanner")
    for name in _site_inputs():
        inputs |= _files(name)
    pending = re.findall(r"(?:node|python) (scripts/[\w.-]+)", text)
    pending += modules
    seen = set()
    while pending:
        path = pending.pop()
        if path in seen:
            continue
        seen.add(path)
        inputs.add(path)
        source = (_ROOT / path).read_text(encoding="utf-8")
        # Node's own loading, not the imports a page evaluates
        for target in re.findall(
            r"""(?:\brequire|createRequire\(import\.meta\.url\))\(["'](\.\.?/[^"']+)["']\)""", source
        ):
            resolved = os.path.normpath(os.path.join(os.path.dirname(path), target))
            pending.append(Path(resolved).as_posix())
        for directory in re.findall(r"""["'](Examples/BrowserScanner/[^"']*)["']""", source):
            inputs |= _files(directory)
    return inputs


def _deployment_inputs() -> set[str]:
    """The repository files the deployment workflow's build and gate read,
    the browser unit tests (a push runs them) with theirs included."""
    tests = [f"web/tests/{test.name}" for test in (_ROOT / "web" / "tests").glob("*.test.js")]
    return _scanner_inputs("browser-pages.yml", *tests)


@pytest.mark.gate
def test_the_deployment_gates_pull_requests_use_its_push_paths():
    text = _workflow("browser-pages.yml")
    assert _changes_paths(text) == _push_paths(text)


@_NEEDS_NODE
def test_the_deployment_redeploys_on_what_it_reads_and_nothing_else():
    paths = _push_paths(_workflow("browser-pages.yml"))
    inputs = {path for path in _deployment_inputs() if not path.endswith(".md")}
    # the pins, the corpus scoring the scanner-settings suite loads, and the
    # newspaper photographs three suites read
    for path in (
        ".github/actions/setup-scanner/action.yml",
        "corpus/benchmark-runner.cjs",
        "corpus/detect_benchmark.cjs",
        "corpus/score.cjs",
        "Examples/BrowserScanner/External/ground-truth.json",
        "Examples/BrowserScanner/Newspaper/ground-truth.json",
        "LICENSE",
        "package-lock.json",
        "package.json",
        "scripts/build_web.cjs",
        "scripts/fetch_live_fixtures.cjs",
        "scripts/harness.cjs",
    ):
        assert path in inputs, path
    assert {path for path in inputs if not _filter_selects(paths, path)} == set()
    # Run 35640528376 redeployed, and asked every installed app to update,
    # for a push that changed two Examples README.txt files and documents.
    for path in (
        "Examples/README.txt",
        "Examples/LatinSquares/README.txt",
        "Examples/BrowserScanner/Newspaper/README.md",
        "README.md",
        "web/TESTING.md",
        "pyproject.toml",
        "tests/test_basic.py",
        "scripts/smoke_wheel.py",
        "corpus/benchmark.cjs",
    ):
        assert not _filter_selects(paths, path), path


def test_every_change_that_runs_scanner_quality_runs_the_deployment_gate():
    quality = _changes_paths(_workflow("scan-input.yml"))
    gate = _push_paths(_workflow("browser-pages.yml"))
    probes = {*_SAMPLE_PATHS, *_files("web"), *_files("scripts"), *_files("Examples/BrowserScanner")}
    probes.discard(".github/workflows/scan-input.yml")
    assert {path for path in probes if _filter_selects(quality, path)} - {
        path for path in probes if _filter_selects(gate, path)
    } == set()


# What Scanner quality's jobs build into the site but its suites never use:
# the solver and the licence texts. The suites read clues and solve nothing
# (external_replay hands its scanner a solver that throws), and a failed
# warm-up of the app's solver stays in its worker. Every change to these
# runs the deployment gate, which builds the same site and solves.
_SCANNER_QUALITY_UNUSED = ("engine/**", "LICENSE", "third_party/licenses/**")


@_NEEDS_NODE
def test_scanner_quality_runs_on_what_its_suites_read():
    """Four of its suites run in no other workflow, so a pull request that
    changes only a module one of them loads, a fixture it names or a script
    its jobs run must still run them: every such file is in the changes
    job's paths."""
    paths = _changes_paths(_workflow("scan-input.yml"))
    inputs = {path for path in _scanner_inputs("scan-input.yml") if not path.endswith(".md")}
    for path in (
        ".github/actions/setup-scanner/action.yml",
        "Examples/BrowserScanner/External/ground-truth.json",
        "Examples/BrowserScanner/Newspaper/ground-truth.json",
        "package-lock.json",
        "package.json",
        "scripts/build_web.cjs",
        "scripts/external_replay_regressions.cjs",
        "scripts/fetch_live_fixtures.cjs",
        "scripts/harness.cjs",
        "scripts/ocr_quality_regressions.cjs",
        "scripts/recognition_fragments_regressions.cjs",
    ):
        assert path in inputs, path
    unused = {path for path in inputs if _filter_selects(_SCANNER_QUALITY_UNUSED, path)}
    assert unused, "the site no longer packs the solver and licences: drop the exemption"
    gate = _push_paths(_workflow("browser-pages.yml"))
    assert {path for path in unused if not _filter_selects(gate, path)} == set()
    assert {path for path in inputs - unused if not _filter_selects(paths, path)} == set()


@pytest.mark.gate
def test_a_documents_only_pull_request_runs_no_suites():
    for name in _GATED_WORKFLOWS:
        patterns = _changes_paths(_workflow(name))
        assert not any(_filter_selects(patterns, path) for path in _DOCUMENTS), name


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


@pytest.mark.parametrize("name", sorted(path.name for path in (_GITHUB / "workflows").glob("*.yml")))
def test_every_leg_of_a_matrix_job_uploads_under_its_own_name(name):
    """A second upload of an artifact name already in the run fails, so an
    upload in a matrix job must name its leg (the per-engine live-camera
    jobs, the corpus shards)."""
    for job_id, job in _jobs(_workflow(name)).items():
        if not re.search(r"^      matrix:$", job, re.M):
            continue
        for step in re.split(r"^      - ", job, flags=re.M):
            if "actions/upload-artifact@" not in step:
                continue
            upload = re.search(r"^          name: (.+)$", step, re.M)
            assert upload and "${{ matrix." in upload.group(1), f"{name} {job_id}: {upload and upload.group(1)}"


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


# The Ubuntu release of each Playwright image variant.
_UBUNTU_RELEASES = {"noble": "24.04", "resolute": "26.04"}


def test_the_scanner_jobs_run_in_the_playwright_image_of_the_pinned_version():
    """setup-scanner installs nothing with apt: the browsers and their system
    packages come with the Playwright image, which must be of the version
    package.json names and pinned by digest. The runners have the image's Ubuntu
    release, not ubuntu-latest's, since setup-python takes Python from the
    runner's tool cache, built for the runner's release. The tag names that
    release, but only the image itself shows that the digest is of it, so
    setup-scanner compares the two releases when the job runs."""
    action = (_GITHUB / "actions" / "setup-scanner" / "action.yml").read_text(encoding="utf-8")
    version = json.loads((_ROOT / "package.json").read_text(encoding="utf-8"))["devDependencies"]["playwright"]
    assert "--with-deps" not in action and "apt-get" not in action and "install-deps" not in action
    assert "/ms-playwright/.docker-info" in action
    jobs = {
        f"{path.name} {job_id}": job
        for path in sorted((_GITHUB / "workflows").glob("*.yml"))
        for job_id, job in _jobs(path.read_text(encoding="utf-8")).items()
        if "uses: ./.github/actions/setup-scanner" in job
    }
    assert set(jobs) == {
        "browser-pages.yml build", "browser-pages.yml live-acceptance", "browser-pages.yml live-camera",
        "scan-input.yml recognition", "scan-input.yml live",
    }
    images = set()
    for name, job in jobs.items():
        container = re.search(
            r"^    container:\n      image: (\S+)\n      options: (.+)\n      volumes:\n((?:        - .+\n)+)", job, re.M
        )
        assert container, name
        image, options, volumes = container.groups()
        pinned = re.fullmatch(
            rf"mcr\.microsoft\.com/playwright:v{re.escape(version)}-([a-z]+)@sha256:[0-9a-f]{{64}}", image
        )
        assert pinned, (name, image)
        assert f"\n    runs-on: ubuntu-{_UBUNTU_RELEASES[pinned.group(1)]}\n" in job, name
        # the host's /dev/shm for the browsers, an init that reaps orphans,
        # and the runner's user, who owns the checkout
        assert options.split() == ["--ipc=host", "--init", "--user", "1001"], (name, options)
        # the runner's fonts that the image lacks, read-only where the
        # runner keeps them, and its os-release where a container finds its
        # host's, for setup-scanner's comparison of the two releases
        assert volumes.split() == [
            "-", "/usr/share/fonts/truetype/dejavu:/usr/share/fonts/truetype/dejavu:ro",
            "-", "/usr/share/fonts/truetype/lato:/usr/share/fonts/truetype/lato:ro",
            "-", "/etc/os-release:/run/host/os-release:ro",
        ], (name, volumes)
        images.add(image)
    assert len(images) == 1, images
    # The releases are compared before setup-python takes the runner's
    # Python. setup-scanner stops without the DejaVu fonts the suites draw;
    # Lato only keeps the runner's font set, so a runner image without it
    # must not stop every deployment.
    assert action.index("/run/host/os-release") < action.index("uses: actions/setup-python@")
    families = re.search(r"^ +for family in (.+); do$", action, re.M)
    assert families, "setup-scanner checks no fonts"
    assert re.findall(r'"([^"]+)"', families.group(1)) == ["DejaVu Sans", "DejaVu Serif", "DejaVu Sans Mono"]


@pytest.mark.gate  # it reads a document, whose own pull request runs no other suite
def test_the_testing_guide_installs_the_npm_packages_as_setup_scanner_does():
    """npm ci installs the versions of the lock file and changes neither it nor
    package.json, and --ignore-scripts keeps the packages' own scripts from
    running. `npm install` does none of that, so every npm command that
    web/TESTING.md gives is the one setup-scanner runs."""
    action = (_GITHUB / "actions" / "setup-scanner" / "action.yml").read_text(encoding="utf-8")
    (install,) = re.findall(r"^ +run: (npm .+)$", action, re.M)
    assert install == "npm ci --ignore-scripts"
    guide = (_ROOT / "web" / "TESTING.md").read_text(encoding="utf-8")
    commands = [" ".join(command.split()) for command in re.findall(r"`(npm [^`]*)`", guide)]
    assert commands == [install]


def test_the_external_pictures_come_from_the_cache_when_it_holds_them():
    """Every job that fetches the pinned pictures restores the fetch script's
    store from the cache first and saves it after a miss, so a deployment
    needs huggingface.co only when the cache is cold or a pin changed. The key
    is the script and the file with the pins; the script checks every restored
    file against its pin, so a stale or damaged cache costs a download, never
    a different picture."""
    fetching = {
        f"{path.name} {job_id}": job
        for path in sorted((_GITHUB / "workflows").glob("*.yml"))
        for job_id, job in _jobs(path.read_text(encoding="utf-8")).items()
        if "node scripts/fetch_live_fixtures.cjs" in job
    }
    assert set(fetching) == {"browser-pages.yml live-acceptance", "scan-input.yml live"}
    for name, job in fetching.items():
        restore = _step(job, "uses: actions/cache/restore@")
        save = _step(job, "uses: actions/cache/save@")
        fetch = _step(job, "run: node scripts/fetch_live_fixtures.cjs\n")
        assert job.index(restore) < job.index(fetch) < job.index(save), name
        cache = re.search(r"^        id: (\S+)$", restore, re.M).group(1)
        for step in (restore, save):
            assert "\n          path: live-fixtures/source\n" in step, name
        pins = "'scripts/fetch_live_fixtures.cjs', 'Examples/BrowserScanner/External/ground-truth.json'"
        assert f"\n          key: live-fixtures-${{{{ hashFiles({pins}) }}}}\n" in restore, name
        assert f"\n        if: steps.{cache}.outputs.cache-hit != 'true'\n" in save, name
        assert f"\n          key: ${{{{ steps.{cache}.outputs.cache-primary-key }}}}\n" in save, name


_PINNED_ACTION = re.compile(r"^\s*(?:- )?uses: ([\w.-]+/[\w./-]+)@(\S+)(.*)$", re.M)


def _action_pins() -> dict[str, list[tuple[str, str, str]]]:
    """External `uses:` references by the directory Dependabot must scan."""
    found: dict[str, list[tuple[str, str, str]]] = {}
    for path in sorted((_GITHUB / "workflows").glob("*.yml")):
        found.setdefault("/", []).extend(_PINNED_ACTION.findall(path.read_text(encoding="utf-8")))
    for path in sorted((_GITHUB / "actions").glob("*/action.yml")):
        pins = _PINNED_ACTION.findall(path.read_text(encoding="utf-8"))
        if pins:
            found[f"/.github/actions/{path.parent.name}"] = pins
    return found


def _dependabot_entry(ecosystem: str) -> str:
    text = (_GITHUB / "dependabot.yml").read_text(encoding="utf-8")
    entries = re.split(r"^  - ", text, flags=re.M)[1:]
    (entry,) = [entry for entry in entries if entry.startswith(f"package-ecosystem: {ecosystem}\n")]
    return entry


def test_every_action_is_pinned_by_commit_with_its_version():
    for directory, pins in _action_pins().items():
        for action, ref, comment in pins:
            assert re.fullmatch(r"[0-9a-f]{40}", ref), f"{action}@{ref} in {directory}"
            assert re.fullmatch(r" # v\d+(\.\d+)*", comment), f"{action} in {directory}"


def test_dependabot_scans_every_directory_that_pins_an_action():
    entry = _dependabot_entry("github-actions")
    directories = re.findall(r'^      - "([^"]+)"$', entry, re.M)
    assert "/" in directories
    pinning = _action_pins()
    assert len(pinning) > 1, "no composite action pins an action"
    for directory in pinning:
        assert any(fnmatch.fnmatchcase(directory, pattern) for pattern in directories), directory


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
