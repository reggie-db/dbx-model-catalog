"""Compact selection feed projected from catalog-owned model fields."""

from collections.abc import Iterable, Mapping

from .models import (
    SELECTION_MODEL_FIELDS, CatalogModelRecord, ModelCatalog, SelectionFeed,
)


def build_selection_feed(
    catalog: ModelCatalog,
    records: Iterable[CatalogModelRecord] | None = None,
    *,
    accessible: Mapping[str, str | None] | None = None,
) -> SelectionFeed:
    selected = records if records is not None else (
        CatalogModelRecord(id=key, **model.model_dump())
        for key, model in catalog.models.items() if model.status == "active"
    )
    models = {}
    for record in selected:
        value = record.model_dump(include=set(SELECTION_MODEL_FIELDS))
        if accessible is not None:
            value["accessible"] = record.id in accessible
            value["public_id"] = accessible.get(record.id)
        models[record.id] = value
    return SelectionFeed(
        schema_version=catalog.schema_version, updated_at=catalog.updated_at,
        selection=catalog.selection, models=models,
    )
