"""HTML text, section, and table extraction shared by the documentation parsers."""

from __future__ import annotations

import re
from html.parser import HTMLParser

from bs4 import BeautifulSoup, Tag


def _text(tag: Tag | None) -> str:
    if tag is None:
        return ""
    value = " ".join(tag.stripped_strings)
    value = re.sub(r"[\u200b-\u200d\ufeff]", "", value)
    value = re.sub(r"\s+", " ", value)
    value = re.sub(r"\s+([,.;:!?\)\]\}])", r"\1", value)
    value = re.sub(r"([\(\[\{])\s+", r"\1", value)
    return value.strip()


def _section_elements(soup: BeautifulSoup, heading_id: str) -> list[Tag]:
    heading = soup.find(id=heading_id)
    if not isinstance(heading, Tag) or not re.fullmatch(r"h[1-6]", heading.name or ""):
        raise ValueError(f"Databricks documentation is missing section {heading_id}")
    level = int(heading.name[1])
    elements: list[Tag] = []
    for sibling in heading.find_next_siblings():
        if re.fullmatch(r"h[1-6]", sibling.name or "") and int(sibling.name[1]) <= level:
            break
        elements.append(sibling)
    return elements


class _TableParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.tables: list[list[list[str]]] = []
        self.headings: list[str | None] = []
        self._heading: str | None = None
        self._depth = 0
        self._rows: list[list[str]] | None = None
        self._row: list[str] | None = None
        self._cell: list[str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if re.fullmatch(r"h[1-6]", tag) and not self._depth:
            self._heading = dict(attrs).get("id") or self._heading
            return
        if tag == "table":
            self._depth += 1
            if self._depth == 1:
                self._rows = []
            return
        if self._depth != 1:
            return
        if tag in {"thead", "tbody", "tr"}:
            if tag == "tr":
                self._finish_row()
                self._row = []
            return
        if tag in {"th", "td"}:
            if self._row is None:
                self._row = []
            self._finish_cell()
            self._cell = []

    def handle_endtag(self, tag: str) -> None:
        if self._depth == 1:
            if tag in {"th", "td"}:
                self._finish_cell()
            elif tag == "tr":
                self._finish_row()
        if tag == "table" and self._depth:
            if self._depth == 1:
                self._finish_row()
                if self._rows:
                    self.tables.append(self._rows)
                    self.headings.append(self._heading)
                self._rows = None
            self._depth -= 1

    def handle_data(self, data: str) -> None:
        if self._depth == 1 and self._cell is not None:
            self._cell.append(data)

    def _finish_cell(self) -> None:
        if self._cell is None:
            return
        if self._row is None:
            self._row = []
        self._row.append(" ".join("".join(self._cell).split()))
        self._cell = None

    def _finish_row(self) -> None:
        self._finish_cell()
        if self._row and self._rows is not None:
            self._rows.append(self._row)
        self._row = None


def _html_tables(html: str) -> list[list[list[str]]]:
    return [rows for _, rows in _html_tables_with_headings(html)]


def _html_tables_with_headings(html: str) -> list[tuple[str | None, list[list[str]]]]:
    """Return unique top-level tables with the id of the nearest preceding heading."""
    parser = _TableParser()
    parser.feed(html)
    unique: dict[tuple[tuple[str, ...], ...], tuple[str | None, list[list[str]]]] = {}
    for heading, rows in zip(parser.headings, parser.tables, strict=True):
        key = tuple(tuple(cell for cell in row) for row in rows)
        unique.setdefault(key, (heading, rows))
    return list(unique.values())
