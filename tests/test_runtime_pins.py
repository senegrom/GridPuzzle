"""The weekly comparison of the forward-compatibility legs with
actions/python-versions. No test here reads the network."""

import io
import json
import re
from http.client import HTTPResponse
from pathlib import Path
from urllib.error import HTTPError, URLError

import pytest

from scripts import check_runtime_pins as pins

_ROOT = Path(__file__).resolve().parent.parent
# actions/python-versions' versions-manifest.json as it was on 2026-10-21
# (last changed on 2026-10-10 by 49858b91, which added 3.15.0): its newest
# 42 entries, every 3.15 and 3.14 build and the newest 3.13 one, each with
# only its Ubuntu 24.04 x64 file.
_MANIFEST = _ROOT / "tests" / "test_data" / "python-versions-manifest.json"
_WORKFLOW = ".github/workflows/forward-compatibility.yml"
_RECORD = "FINAL_RELEASES in scripts/check_runtime_pins.py"


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    """A test that reaches urlopen fails instead of reading the network."""

    def refuse(request, timeout=None):
        raise AssertionError(f"a unit test read {request.full_url}")

    monkeypatch.setattr(pins, "urlopen", refuse)


@pytest.fixture
def repository(monkeypatch):
    monkeypatch.chdir(_ROOT)


def _recorded() -> list[dict]:
    return json.loads(_MANIFEST.read_text(encoding="utf-8"))


def _entry(version: str) -> dict:
    """A manifest entry shaped like actions/python-versions' own."""
    return {"version": version, "stable": "-" not in version, "release_url": "", "files": []}


# The legs as #145 left them.
_LEGS = [pins.Leg("Python 3.14 free-threaded", "3.14", True, False), pins.Leg("Python 3.15", "3.15", False, False)]
_LEG_316 = pins.Leg("Python 3.16 prerelease", "3.16", False, True)
_FINAL_316 = pins.Leg("Python 3.16", "3.16", False, False)


@pytest.mark.parametrize(
    ("legs", "record", "published", "expected"),
    [
        # the recorded manifest agrees with the legs and the record
        (_LEGS, {"3.14", "3.15"}, [], []),
        # a version with a final release that no leg tests may stay recorded
        (_LEGS, {"3.13", "3.14", "3.15"}, [], []),
        # the leg before #145, and the record without 3.15: the leg allowed
        # prereleases after 3.15.0 was out
        (
            [_LEGS[0], pins.Leg("Python 3.15 prerelease", "3.15", False, True)], {"3.14"}, [],
            [
                "Python 3.15 prerelease allows prereleases, but CPython 3.15.0 is out and setup-python installs it "
                f"instead: in {_WORKFLOW}, set the leg's allow-prereleases to false and drop \"prerelease\" from "
                "its label",
                f"CPython 3.15.0 is out, but {_RECORD} lacks 3.15: add it",
            ],
        ),
        # the first 3.16 prerelease calls for a leg
        (
            _LEGS, {"3.14", "3.15"}, ["3.16.0-alpha.1"],
            [
                "CPython 3.16.0-alpha.1 is newer than every forward-compatibility leg: add a leg "
                f'"Python 3.16 prerelease" to {_WORKFLOW} with python-version "3.16" and allow-prereleases: true',
            ],
        ),
        # which then tests the 3.16 prereleases
        ([*_LEGS, _LEG_316], {"3.14", "3.15"}, ["3.16.0-beta.1", "3.16.0-alpha.1"], []),
        # until 3.16.0 is out
        (
            [*_LEGS, _LEG_316], {"3.14", "3.15"}, ["3.16.0", "3.16.0-rc.1"],
            [
                "Python 3.16 prerelease allows prereleases, but CPython 3.16.0 is out and setup-python installs it "
                f"instead: in {_WORKFLOW}, set the leg's allow-prereleases to false and drop \"prerelease\" from "
                "its label",
                f"CPython 3.16.0 is out, but {_RECORD} lacks 3.16: add it",
            ],
        ),
        # and the leg and the record follow it
        ([*_LEGS, _FINAL_316], {"3.14", "3.15", "3.16"}, ["3.16.0", "3.16.0-rc.1"], []),
        # a final release that came before any leg tested it: the advice
        # follows the newest release, not its candidates
        (
            _LEGS, {"3.14", "3.15"}, ["3.16.0", "3.16.0-rc.1"],
            [
                "CPython 3.16.0 is newer than every forward-compatibility leg: add a leg "
                f'"Python 3.16" to {_WORKFLOW} with python-version "3.16" and allow-prereleases: false, '
                f"and add 3.16 to {_RECORD}",
            ],
        ),
        # a version recorded before its final release
        (
            [*_LEGS, _LEG_316], {"3.14", "3.15", "3.16"}, ["3.16.0-rc.1"],
            [f"{_RECORD} lists 3.16, but actions/python-versions has no final CPython 3.16: remove it"],
        ),
        # or before any leg tests it and any release of it is out
        (
            _LEGS, {"3.14", "3.15", "3.16"}, [],
            [f"{_RECORD} lists 3.16, but actions/python-versions has no final CPython 3.16: remove it"],
        ),
        # a patch release's candidate is no new feature release
        (_LEGS, {"3.14", "3.15"}, ["3.15.1-rc.1"], []),
    ],
    ids=[
        "as-recorded", "recorded-without-a-leg", "before-145", "first-3.16-prerelease", "3.16-leg",
        "3.16.0-out", "3.16-leg-final", "3.16.0-without-a-leg", "recorded-too-early",
        "recorded-without-a-leg-or-release", "patch-candidate",
    ],
)
def test_assess_python(legs, record, published, expected):
    manifest = [_entry(version) for version in published] + _recorded()
    findings = pins.assess_python(legs, pins.cpython_releases(manifest), frozenset(record))
    assert findings == expected


def test_the_manifest_is_read_in_the_order_setup_python_takes_its_versions():
    recorded = _recorded()
    releases = pins.cpython_releases(recorded)
    assert sorted(releases) == [(3, 13), (3, 14), (3, 15)]
    assert releases[(3, 15)][:3] == ["3.15.0", "3.15.0-rc.3", "3.15.0-rc.2"]
    assert releases[(3, 14)][:6] == ["3.14.8", "3.14.7", "3.14.6", "3.14.5", "3.14.5-rc.1", "3.14.4"]
    assert releases[(3, 14)][-1] == "3.14.0-alpha.0"
    # actions/python-versions lists its entries newest first as well
    ordered = [version for key in sorted(releases, reverse=True) for version in releases[key]]
    assert ordered == [entry["version"] for entry in recorded]
    # numbers, not text: 3.10 is newer than 3.9, alpha.10 than alpha.9
    releases = pins.cpython_releases([_entry(v) for v in ("3.9.0", "3.10.0-alpha.9", "3.10.0-alpha.10")])
    assert releases[(3, 10)] == ["3.10.0-alpha.10", "3.10.0-alpha.9"]
    findings = pins.assess_python([pins.Leg("Python 3.9", "3.9", False, False)], releases, frozenset({"3.9"}))
    assert [message.split(":")[0] for message in findings] == [
        "CPython 3.10.0-alpha.10 is newer than every forward-compatibility leg"
    ]


@pytest.mark.parametrize(
    ("manifest", "fragment"),
    [
        ({"version": "3.15.0"}, "is not a list of releases"),
        ([], "is not a list of releases"),
        (["3.15.0"], "lists the version None"),
        ([{"stable": True, "files": []}], "lists the version None"),
        # a format the check does not know fails rather than hiding a release
        ([_entry("3.15.0"), _entry("3.16.0a1")], "lists the version '3.16.0a1', which is not x.y.z"),
    ],
)
def test_a_manifest_the_check_cannot_read_fails_it(manifest, fragment):
    with pytest.raises(pins.SourceError, match=re.escape(fragment)):
        pins.cpython_releases(manifest)


def test_the_legs_are_read_from_the_forward_compatibility_workflow(repository):
    text = pins.FORWARD_COMPATIBILITY.read_text(encoding="utf-8")
    legs = pins.compatibility_legs(text)
    assert len(legs) == text.count("- label: ") > 0
    for leg in legs:
        assert leg.label.startswith(f"Python {leg.version}")
    # a leg the pattern does not read fails, rather than going unchecked
    unread = re.sub(r"^            allow-prereleases: \w+\n", "", text, count=1, flags=re.M)
    with pytest.raises(ValueError, match="every leg must list its label, python-version"):
        pins.compatibility_legs(unread)


def test_the_record_lists_feature_releases():
    assert pins.FINAL_RELEASES
    for version in pins.FINAL_RELEASES:
        pins.feature(version)
    with pytest.raises(ValueError, match="not a feature release"):
        pins.feature("3.16.0")


def _agreeing(legs: list, record: frozenset) -> list[dict]:
    """A manifest that agrees with these legs and this record: a final
    release of each recorded version, a prerelease of each other leg's."""
    versions = sorted({leg.version for leg in legs} | record, key=pins.feature, reverse=True)
    return [_entry(f"{version}.0" if version in record else f"{version}.0-rc.1") for version in versions]


def test_main_holds_the_legs_and_the_record_to_the_manifest(repository, monkeypatch, capsys):
    legs = pins.compatibility_legs(pins.FORWARD_COMPATIBILITY.read_text(encoding="utf-8"))
    manifest = _agreeing(legs, pins.FINAL_RELEASES)

    def fetch_json(url):
        assert url == pins.PYTHON_VERSIONS
        return manifest

    monkeypatch.setattr(pins, "fetch_json", fetch_json)
    assert pins.main() == 0
    output = capsys.readouterr().out
    assert "::" not in output
    assert all(leg.label in output for leg in legs)
    major, minor = max(pins.feature(leg.version) for leg in legs)
    manifest.insert(0, _entry(f"{major}.{minor + 1}.0-alpha.1"))
    assert pins.main() == 1
    assert f"::error::CPython {major}.{minor + 1}.0-alpha.1 is newer than every" in capsys.readouterr().out


def test_each_leg_is_shown_the_newest_release_it_accepts(repository, monkeypatch, capsys):
    """The table before the findings: a leg without prereleases is shown its
    newest final release, not a patch release's candidate, and a leg with
    them the newest release of its x.y.0."""
    legs = [*_LEGS, pins.Leg("Python 3.15 prerelease", "3.15", False, True), _LEG_316]
    monkeypatch.setattr(pins, "compatibility_legs", lambda source: legs)
    monkeypatch.setattr(pins, "FINAL_RELEASES", frozenset({"3.14", "3.15"}))
    published = [_entry("3.16.0-alpha.1"), _entry("3.15.1-rc.1")]
    monkeypatch.setattr(pins, "fetch_json", lambda url: published + _recorded())
    assert pins.main() == 1  # the 3.15 prerelease leg, as before #145
    assert capsys.readouterr().out.splitlines()[:6] == [
        "Python 3.14 free-threaded  3.14   final only  newest 3.14.8",
        "Python 3.15                3.15   final only  newest 3.15.0",
        "Python 3.15 prerelease     3.15   prereleases newest 3.15.0",
        "Python 3.16 prerelease     3.16   prereleases newest 3.16.0-alpha.1",
        "actions/python-versions    newest 3.16.0-alpha.1",
        "FINAL_RELEASES             3.14, 3.15",
    ]


def _raising(failure):
    """A urlopen that fails before any response arrives, with failure()."""

    def urlopen(request, timeout=None):
        raise failure()

    return urlopen


class _Connection:
    """A socket whose peer sent `data` and then closed the connection."""

    def __init__(self, data: bytes):
        self.data = data

    def makefile(self, mode):
        return io.BytesIO(self.data)


def _cut_off(request, timeout=None):
    """A urlopen whose response arrives with headers that announce 100 bytes,
    and whose connection closes after the first: reading the body fails."""
    response = HTTPResponse(_Connection(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n["))
    response.begin()
    return response


@pytest.mark.parametrize(
    ("urlopen", "reason"),
    [
        (_raising(lambda: URLError("[Errno -3] Temporary failure in name resolution")),
         "<urlopen error [Errno -3] Temporary failure in name resolution>"),
        (_raising(lambda: HTTPError(pins.PYTHON_VERSIONS, 503, "Service Unavailable", None, None)),
         "HTTP Error 503: Service Unavailable"),
        (_raising(lambda: TimeoutError("The read operation timed out")), "The read operation timed out"),
        (_cut_off, "IncompleteRead(1 bytes read, 99 more expected)"),
    ],
    ids=["dns", "http", "timeout", "cut-off"],
)
def test_a_source_that_cannot_be_read_fails_its_check_with_a_message(
    repository, monkeypatch, capsys, urlopen, reason
):
    monkeypatch.setattr(pins, "urlopen", urlopen)
    assert pins.main() == 1
    assert f"::error::could not read {pins.PYTHON_VERSIONS}: {reason}\n" in capsys.readouterr().out


def test_an_error_response_is_closed(monkeypatch):
    """An HTTPError holds the response; left open, it warns when collected."""
    failure = HTTPError(pins.PYTHON_VERSIONS, 429, "Too Many Requests", None, io.BytesIO(b"slow down"))

    def urlopen(request, timeout=None):
        raise failure

    monkeypatch.setattr(pins, "urlopen", urlopen)
    with pytest.raises(pins.SourceError, match="HTTP Error 429: Too Many Requests"):
        pins.fetch_json(pins.PYTHON_VERSIONS)
    assert failure.file.closed


def test_a_source_that_is_not_json_fails_its_check_with_a_message(repository, monkeypatch, capsys):
    monkeypatch.setattr(pins, "urlopen", lambda request, timeout=None: io.BytesIO(b"<html>429</html>"))
    assert pins.main() == 1
    output = capsys.readouterr().out
    assert f"::error::could not read {pins.PYTHON_VERSIONS}: Expecting value: line 1 column 1 (char 0)\n" in output


def test_the_weekly_workflow_runs_the_check():
    text = (_ROOT / ".github" / "workflows" / "runtime-pins.yml").read_text(encoding="utf-8")
    assert "        run: python scripts/check_runtime_pins.py\n" in text
