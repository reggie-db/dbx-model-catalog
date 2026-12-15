"""Compact selection feed projected from catalog-owned model fields."""

from collections.abc import Iterable, Mapping
from datetime import datetime

from .models import (
    SELECTION_MODEL_FIELDS, CatalogModel, CatalogModelRecord, ModelCatalog, SelectionFeed,
    SelectionMetadata,
)
from .tiers import classify_tiers


def build_selection_feed(
    catalog: ModelCatalog,
    records: Iterable[CatalogModelRecord] | None = None,
    *,
    accessible: Mapping[str, str | None] | None = None,
    recalculate: bool = False,
    evaluated_at: datetime | None = None,
    public_catalog: ModelCatalog | None = None,
) -> SelectionFeed:
    selected = list(records if records is not None else (
        CatalogModelRecord(id=key, **model.model_dump())
        for key, model in catalog.models.items() if model.status == "active"
    ))
    metadata = catalog.selection
    if recalculate:
        # Access claims refer to the invocable route. Thresholds count underlying
        # public models once, even when several workspace routes serve a model.
        if accessible is not None:
            selected = [record for record in selected if record.id in accessible]
        canonical: dict[str, CatalogModel] = {}
        identities: dict[str, str] = {}
        public = public_catalog or catalog
        for record in selected:
            identity = (accessible.get(record.id) if accessible is not None else None) or record.id
            identities[record.id] = identity
            if identity not in canonical:
                if accessible is not None and accessible.get(record.id) is None:
                    # Unknown or ambiguous routes stay discoverable, without
                    # inheriting scored facts from an unrelated public record.
                    canonical[identity] = record.model_copy(deep=True, update={
                        "availability": {}, "price": {}, "evidence": [], "tiers": [],
                    })
                else:
                    canonical[identity] = public.models.get(identity, record).model_copy(deep=True)
        metadata = (metadata or SelectionMetadata()).model_copy(deep=True)
        metadata.scope = "available"
        metadata.evaluated_at = evaluated_at or catalog.updated_at
        cohort = ModelCatalog(
            schema_version=catalog.schema_version, updated_at=catalog.updated_at,
            models=canonical,
        )
        classify_tiers(cohort, metadata)
        selected = [record.model_copy(update={
            "tiers": canonical[identities[record.id]].tiers,
            "evidence": canonical[identities[record.id]].evidence,
        }) for record in selected]
    models = {}
    for record in selected:
        value = record.model_dump(include=set(SELECTION_MODEL_FIELDS))
        if accessible is not None:
            value["accessible"] = record.id in accessible
            value["public_id"] = accessible.get(record.id)
        models[record.id] = value
    return SelectionFeed(
        schema_version=catalog.schema_version, updated_at=catalog.updated_at,
        selection=metadata, models=models,
    )
