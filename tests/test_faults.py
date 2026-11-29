# SPDX-License-Identifier: AGPL-3.0-or-later
"""Faults and where they happen: a level that is clicked and has values (Pick a value, Pick
tags) reads its values instead of failing with "list index out of range"; a programming error
says its kind and its place in the code; a template's empty braces are refused with a hint.
No network, no browser."""

# pylint: disable=missing-function-docstring,protected-access

import types

import pytest

from harvester import l10n, patterns
from harvester.sources import walk

RECIPE = {
    "start": "https://shop.example/",
    "follow": [
        {
            "selector": "div.card",
            "pattern": "Issue",
            "click": True,
            "values": [{"name": "year", "closest": "div.card", "selector": "time", "pattern": r"\d{4}"}],
        }
    ],
    "links": {"selector": "a.pdf", "pattern": "pdf"},
}


def walker(texts: list) -> types.SimpleNamespace:
    """A walk's state as take() and candidates() use it, its driver giving the clicked
    elements' texts (and their values' texts)."""
    driver = types.SimpleNamespace(
        address=lambda page: "https://shop.example/",
        targets=lambda page, selector: [text for text, _ in texts],
        valued_targets=lambda page, selector, specs: texts,
    )
    state = types.SimpleNamespace(
        visited=set(),
        read_now=set(),
        alike=0,
        alike_text="",
        here="",
        key_template="",
        driver=driver,
        recipe=RECIPE,
        read_names=set(),
    )
    state.groups = lambda spec, text, values: walk.Walk.groups(state, spec, text, values)
    return state


def test_a_clicked_level_reads_its_values():
    state = walker([("Issue 3", ["2024"]), ("Issue 4", [None])])
    links, where = walk.Walk.candidates(state, None, RECIPE["follow"][0], True, 0)
    assert where == {"url": "https://shop.example/", "selector": "div.card"}
    taken = [walk.Walk.take(state, RECIPE["follow"][0], link, {}, True, index) for index, link in enumerate(links)]
    shown = [(url, text, {k: v for k, v in groups.items() if k in ("year", "_click")}) for url, text, groups in taken]
    assert shown[0] == ("https://shop.example/", "Issue 3", {"year": "2024", "_click": 0})
    # Keyed by its value's text, the key of before (the page and its text) still counting.
    assert taken[0][2]["_key"] == walk.clicked_key("https://shop.example/", "Issue 3", ["2024"])
    assert taken[0][2]["_former"] == "https://shop.example/#Issue 3"
    # A card without the value: the value is missing, no failure, keyed by its text.
    assert shown[1] == ("https://shop.example/", "Issue 4", {"_click": 1})
    assert taken[1][2]["_key"] == "https://shop.example/#Issue 4" and "_former" not in taken[1][2]


def test_a_link_read_without_its_values_misses_them():
    """Before the fix this was the IndexError (walk.py, take: texts[0])."""
    state = walker([])
    assert walk.Walk.take(state, RECIPE["follow"][0], ("https://shop.example/", "Issue 5"), {}, True, 0) == (
        "https://shop.example/",
        "Issue 5",
        {"_click": 0, "_key": "https://shop.example/#Issue 5"},
    )


def test_a_fault_says_its_kind_and_place():
    with pytest.raises(TypeError) as caught:
        l10n.listed(None)  # type: ignore[arg-type]
    text = l10n.error_text(caught.value)
    assert isinstance(text, l10n.Said)
    assert text.startswith("TypeError in l10n.py:")
    assert "(listed): " in text
    assert text.template["text"] == "{kind} in {place}: {error}"


def test_an_explained_error_stays_as_it_is():
    assert l10n.error_text(ValueError("the site refused")) == "the site refused"
    said = l10n.said("Fetching {url}", url="https://x.example")
    assert l10n.error_text(RuntimeError(said)) is said


def test_a_fault_without_the_apps_frames_names_its_kind():
    assert l10n.error_text(IndexError("list index out of range")) == "IndexError: list index out of range"


@pytest.mark.parametrize("template", ["{}.pdf", "{0}-{title}.pdf"])
def test_empty_braces_in_a_template_are_refused_with_a_hint(template):
    with pytest.raises(ValueError, match=r"names no value; write the value's name in the braces"):
        patterns.render(template, {"title": "x"})
