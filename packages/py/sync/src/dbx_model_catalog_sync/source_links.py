"""Source links attached to published catalog fields."""

from __future__ import annotations

from urllib.parse import quote

from .models import ModelsDevModel, ModelsDevProvider


def _source_link(label: str, url: str) -> dict[str, str] | None:
    normalized_url = url.strip()
    if not normalized_url.startswith(("http://", "https://")):
        return None
    return {"label": label.strip() or "Source", "url": normalized_url}


def _dedupe_sources(
    sources: list[dict[str, str] | None],
) -> list[dict[str, str]]:
    unique: dict[str, dict[str, str]] = {}
    for source in sources:
        if source:
            unique.setdefault(source["url"], source)
    return list(unique.values())


def _add_field_sources(
    mapping: dict[str, list[dict[str, str]]],
    fields: tuple[str, ...],
    sources: list[dict[str, str] | None],
) -> None:
    additions = _dedupe_sources(sources)
    if not additions:
        return
    for field in fields:
        mapping[field] = _dedupe_sources([*mapping.get(field, []), *additions])


def _models_dev_source(
    provider: ModelsDevProvider,
    model: ModelsDevModel,
) -> dict[str, str] | None:
    identity = model.canonical_model_id or f"{provider.id}/{model.id}"
    path = "/".join(
        quote(segment, safe="")
        for segment in identity.strip("/").split("/")
        if segment
    )
    return _source_link("models.dev", f"https://models.dev/models/{path}")


def _url_with_fragment(url: str, fragment: str) -> str:
    return f"{url.split('#', 1)[0]}#{quote(fragment, safe='-._~')}"
