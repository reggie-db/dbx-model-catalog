from __future__ import annotations

import json
from collections.abc import Callable, Mapping, Sequence
from functools import cmp_to_key
from typing import TypeAlias

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, JsonValue, model_validator

from .models import CatalogModelRecord
from .query_matching import SortDirection, _compare_values, _matches_value, _nested_value
from .query_schema import _record_schema, _validate_expression, _validate_sort_field

CatalogQueryExpression: TypeAlias = Mapping[str, JsonValue]
CatalogPredicate: TypeAlias = Callable[[CatalogModelRecord], bool]
CatalogQuery: TypeAlias = CatalogQueryExpression | CatalogPredicate


class CatalogOrderByField(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field: str
    direction: SortDirection


CatalogOrderBy: TypeAlias = (
    str
    | CatalogOrderByField
    | Sequence[str | CatalogOrderByField | Mapping[str, str]]
    | Mapping[str, str]
)


class CatalogQueryOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    case_sensitive: bool = Field(
        default=False,
        validation_alias=AliasChoices("case_sensitive", "caseSensitive"),
        serialization_alias="caseSensitive",
    )
    max_depth: int = Field(
        default=3,
        ge=0,
        validation_alias=AliasChoices("max_depth", "maxDepth"),
        serialization_alias="maxDepth",
    )
    order_by: CatalogOrderBy | None = Field(
        default=None,
        validation_alias=AliasChoices("order_by", "orderBy"),
        serialization_alias="orderBy",
    )
    limit: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def validate_order_by(self) -> CatalogQueryOptions:
        for order in _normalize_order_by(self.order_by):
            _validate_sort_field(order.field)
        return self


class SerializableCatalogQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expression: dict[str, JsonValue]
    options: CatalogQueryOptions | None = None

    @model_validator(mode="after")
    def validate_expression(self) -> SerializableCatalogQuery:
        _validate_expression(self.expression, [_record_schema()], [])
        return self


def parse_catalog_query(value: str | Mapping[str, object]) -> SerializableCatalogQuery:
    parsed = json.loads(value) if isinstance(value, str) else value
    return SerializableCatalogQuery.model_validate(parsed)


def serialize_catalog_query(query: SerializableCatalogQuery | Mapping[str, object]) -> str:
    parsed = SerializableCatalogQuery.model_validate(query)
    return parsed.model_dump_json(
        by_alias=True,
        exclude_none=True,
        exclude_unset=True,
    )


def query_catalog_records(
    records: Sequence[CatalogModelRecord],
    expression: CatalogQuery | None = None,
    options: CatalogQueryOptions | Mapping[str, object] | None = None,
) -> list[CatalogModelRecord]:
    parsed_options = CatalogQueryOptions.model_validate(options or {})
    predicate = expression or (lambda _: True)
    if not callable(predicate):
        _validate_expression(predicate, [_record_schema()], [])

    result = [
        record
        for record in records
        if (
            predicate(record)
            if callable(predicate)
            else _matches_value(
                record.model_dump(mode="json"),
                predicate,
                parsed_options.case_sensitive,
            )
        )
    ]

    order_by = _normalize_order_by(parsed_options.order_by)
    if order_by:
        result.sort(
            key=cmp_to_key(
                lambda left, right: _compare_records(
                    left,
                    right,
                    order_by,
                    parsed_options.case_sensitive,
                )
            )
        )
    if parsed_options.limit is not None:
        result = result[: parsed_options.limit]
    return result


def _normalize_order_by(order_by: CatalogOrderBy | None) -> list[CatalogOrderByField]:
    if order_by is None:
        return []
    if isinstance(order_by, str):
        return [CatalogOrderByField(field=order_by, direction="asc")]
    if isinstance(order_by, (CatalogOrderByField, Mapping)):
        return [CatalogOrderByField.model_validate(order_by)]
    return [
        CatalogOrderByField(field=item, direction="asc")
        if isinstance(item, str)
        else CatalogOrderByField.model_validate(item)
        for item in order_by
    ]


def _compare_records(
    left: CatalogModelRecord,
    right: CatalogModelRecord,
    order_by: Sequence[CatalogOrderByField],
    case_sensitive: bool,
) -> int:
    for order in order_by:
        comparison = _compare_values(
            _nested_value(left, order.field),
            _nested_value(right, order.field),
            order.direction,
            case_sensitive,
        )
        if comparison:
            return comparison
    return 0


__all__ = [
    "CatalogOrderBy",
    "CatalogOrderByField",
    "CatalogPredicate",
    "CatalogQuery",
    "CatalogQueryExpression",
    "CatalogQueryOptions",
    "SerializableCatalogQuery",
    "parse_catalog_query",
    "query_catalog_records",
    "serialize_catalog_query",
]
