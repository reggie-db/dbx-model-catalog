"""Validate query paths and operators against the published catalog schema."""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from importlib.resources import files
from typing import Any

_OPERATORS = {
    "$gt",
    "$gte",
    "$lt",
    "$lte",
    "$eq",
    "$ne",
    "$in",
    "$nin",
    "$contains",
    "$size",
    "$startsWith",
    "$endsWith",
    "$regex",
    "$match",
}
_LOGICAL_OPERATORS = {"$and", "$or", "$not"}
_NUMBER_OPERATORS = {"$gt", "$gte", "$lt", "$lte"}
_STRING_OPERATORS = {"$startsWith", "$endsWith", "$regex", "$match"}
_ARRAY_OPERATORS = {"$in", "$nin"}


def _validate_expression(
    value: object,
    schemas: Sequence[Mapping[str, object]],
    path: list[str | int],
) -> None:
    if value is None or isinstance(value, (str, int, float, bool)):
        return
    if not isinstance(value, Mapping):
        raise ValueError(f"Catalog queries must be JSON primitives or objects at {_path(path)}")

    for key, field_expression in value.items():
        field_path = [*path, key]
        if key in {"$and", "$or"}:
            if not isinstance(field_expression, list) or not field_expression:
                raise ValueError(f"{key} requires a non-empty array of expressions")
            for index, child in enumerate(field_expression):
                _validate_expression(child, schemas, [*field_path, index])
            continue
        if key == "$not":
            _validate_expression(field_expression, schemas, field_path)
            continue
        if key.startswith("$"):
            raise ValueError(f"Unknown logical operator: {key}")

        field_schemas = _child_schemas(schemas, key)
        if not field_schemas:
            raise ValueError(f"Unknown catalog field: {_path(field_path)}")
        if _has_operator_key(field_expression):
            _validate_operators(field_expression)
            continue
        if isinstance(field_expression, Mapping):
            nested = [
                schema
                for field_schema in field_schemas
                for schema in _unwrap_array_schemas(field_schema)
                if _supports_object(schema)
            ]
            if not nested:
                raise ValueError(
                    f"Field {_path(field_path)} does not support nested queries"
                )
            _validate_expression(field_expression, nested, field_path)
            continue
        if isinstance(field_expression, list):
            item_schemas = [
                schema
                for field_schema in field_schemas
                for schema in _unwrap_array_schemas(field_schema)
            ]
            if any(_supports_object(schema) for schema in item_schemas):
                for index, item in enumerate(field_expression):
                    if isinstance(item, Mapping):
                        _validate_expression(item, item_schemas, [*field_path, index])
        try:
            json.dumps(field_expression)
        except (TypeError, ValueError) as error:
            raise ValueError(
                f"Field {_path(field_path)} must use a JSON-compatible value"
            ) from error


def _validate_operators(operators: Mapping[str, object]) -> None:
    for operator, operand in operators.items():
        if operator not in _OPERATORS:
            raise ValueError(f"Unknown filter operator: {operator}")
        if operator in _NUMBER_OPERATORS and not _is_number(operand):
            raise ValueError(f"Invalid operand for {operator}")
        if operator in _ARRAY_OPERATORS and not isinstance(operand, list):
            raise ValueError(f"Invalid operand for {operator}")
        if operator == "$size" and (
            not isinstance(operand, int) or isinstance(operand, bool) or operand < 0
        ):
            raise ValueError(f"Invalid operand for {operator}")
        if operator in _STRING_OPERATORS and not isinstance(operand, str):
            raise ValueError(f"Invalid operand for {operator}")
        try:
            json.dumps(operand)
        except (TypeError, ValueError) as error:
            raise ValueError(f"Invalid operand for {operator}") from error


def _validate_sort_field(field: str) -> None:
    if not field or not _is_catalog_path(field, [_record_schema()]):
        raise ValueError(f"Unknown catalog sort field: {field}")


def _is_catalog_path(path: str, schemas: Sequence[Mapping[str, object]]) -> bool:
    current = list(schemas)
    for segment in path.split("."):
        current = _child_schemas(
            [
                schema
                for current_schema in current
                for schema in _unwrap_array_schemas(current_schema)
            ],
            segment,
        )
        if not current:
            return False
    return True


def _child_schemas(
    schemas: Sequence[Mapping[str, object]], key: str
) -> list[Mapping[str, object]]:
    result: list[Mapping[str, object]] = []
    for schema in schemas:
        for variant in _expand_schema(schema):
            properties = variant.get("properties")
            if isinstance(properties, Mapping) and isinstance(properties.get(key), Mapping):
                result.append(properties[key])  # type: ignore[arg-type]
                continue
            additional = variant.get("additionalProperties")
            if isinstance(additional, Mapping) and _matches_property_name(
                key, variant.get("propertyNames")
            ):
                result.append(additional)
    return result


def _unwrap_array_schemas(
    schema: Mapping[str, object],
) -> list[Mapping[str, object]]:
    result: list[Mapping[str, object]] = []
    for variant in _expand_schema(schema):
        items = variant.get("items")
        if variant.get("type") == "array" and isinstance(items, Mapping):
            result.extend(_expand_schema(items))
        else:
            result.append(variant)
    return result


def _expand_schema(schema: Mapping[str, object]) -> list[Mapping[str, object]]:
    reference = schema.get("$ref")
    if isinstance(reference, str) and reference.startswith("#/$defs/"):
        schema = _catalog_schema()["$defs"][reference.removeprefix("#/$defs/")]
    variants = schema.get("oneOf") or schema.get("anyOf")
    if not isinstance(variants, list):
        return [schema]
    return [
        expanded
        for variant in variants
        if isinstance(variant, Mapping)
        for expanded in _expand_schema(variant)
    ]


def _supports_object(schema: Mapping[str, object]) -> bool:
    return any(
        variant.get("type") == "object"
        or "properties" in variant
        or isinstance(variant.get("additionalProperties"), Mapping)
        for variant in _expand_schema(schema)
    )


def _matches_property_name(key: str, schema: object) -> bool:
    if not isinstance(schema, Mapping):
        return True
    enum = schema.get("enum")
    if isinstance(enum, list) and key not in enum:
        return False
    minimum = schema.get("minLength")
    if isinstance(minimum, int) and len(key) < minimum:
        return False
    pattern = schema.get("pattern")
    return not isinstance(pattern, str) or re.search(pattern, key) is not None


def _has_operator_key(value: object) -> bool:
    return (
        isinstance(value, Mapping)
        and bool(value)
        and any(key.startswith("$") for key in value)
    )


def _is_field_operator_expression(value: object) -> bool:
    return (
        isinstance(value, Mapping)
        and bool(value)
        and all(key in _OPERATORS for key in value)
    )


def _is_number(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _path(path: Sequence[str | int]) -> str:
    return ".".join(str(item) for item in path) or "<root>"


def _record_schema() -> Mapping[str, object]:
    schema = _catalog_schema()["$defs"]["CatalogModel"]
    record = json.loads(json.dumps(schema))
    properties = record.setdefault("properties", {})
    properties["id"] = {"type": "string", "minLength": 1}
    record.setdefault("required", []).append("id")
    return record


def _catalog_schema() -> dict[str, Any]:
    if not hasattr(_catalog_schema, "value"):
        schema_file = files("dbx_model_catalog.schema").joinpath(
            "model-catalog.schema.json"
        )
        _catalog_schema.value = json.loads(schema_file.read_text())  # type: ignore[attr-defined]
    return _catalog_schema.value  # type: ignore[attr-defined,no-any-return]
