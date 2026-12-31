"""Evaluate query expressions and sort order against catalog values."""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Literal, TypeAlias

from pydantic import BaseModel

from .query_schema import _NUMBER_OPERATORS, _is_field_operator_expression

SortDirection: TypeAlias = Literal["asc", "desc"]


def _matches_value(actual: object, expression: object, case_sensitive: bool) -> bool:
    if _is_field_operator_expression(expression):
        return _matches_operators(actual, expression, case_sensitive)

    if isinstance(actual, list):
        expressions = expression if isinstance(expression, list) else [expression]
        return any(
            _matches_value(item, item_expression, case_sensitive)
            for item in actual
            for item_expression in expressions
        )

    if isinstance(expression, Mapping):
        if not isinstance(actual, Mapping):
            return False
        for key, field_expression in expression.items():
            if key == "$and":
                if not isinstance(field_expression, list) or not all(
                    _matches_value(actual, child, case_sensitive)
                    for child in field_expression
                ):
                    return False
            elif key == "$or":
                if not isinstance(field_expression, list) or not any(
                    _matches_value(actual, child, case_sensitive)
                    for child in field_expression
                ):
                    return False
            elif key == "$not":
                if _matches_value(actual, field_expression, case_sensitive):
                    return False
            elif not _matches_value(
                actual.get(key), field_expression, case_sensitive
            ):
                return False
        return True

    if isinstance(expression, list):
        return any(
            _matches_array_alternative(actual, alternative, case_sensitive)
            for alternative in expression
        )
    return _matches_literal(actual, expression, case_sensitive)


def _matches_operators(
    actual: object,
    operators: Mapping[str, object],
    case_sensitive: bool,
) -> bool:
    if "$eq" in operators and actual != operators["$eq"]:
        return False
    if "$ne" in operators and actual == operators["$ne"]:
        return False

    for operator in _NUMBER_OPERATORS:
        if operator not in operators:
            continue
        if not isinstance(actual, (int, float)) or isinstance(actual, bool):
            return False
        operand = operators[operator]
        if not isinstance(operand, (int, float)) or isinstance(operand, bool):
            return False
        if operator == "$gt" and not actual > operand:
            return False
        if operator == "$gte" and not actual >= operand:
            return False
        if operator == "$lt" and not actual < operand:
            return False
        if operator == "$lte" and not actual <= operand:
            return False

    if "$in" in operators and not any(
        actual == candidate for candidate in operators["$in"]  # type: ignore[union-attr]
    ):
        return False
    if "$nin" in operators and any(
        actual == candidate for candidate in operators["$nin"]  # type: ignore[union-attr]
    ):
        return False

    if "$size" in operators and (
        not isinstance(actual, list) or len(actual) != operators["$size"]
    ):
        return False

    if "$contains" in operators:
        operand = operators["$contains"]
        if isinstance(actual, str) and isinstance(operand, str):
            source, target = _string_pair(actual, operand, case_sensitive)
            if target not in source:
                return False
        elif isinstance(actual, list):
            if not any(candidate == operand for candidate in actual):
                return False
        else:
            return False

    for operator, method in (
        ("$startsWith", str.startswith),
        ("$endsWith", str.endswith),
    ):
        if operator in operators:
            operand = operators[operator]
            if not isinstance(actual, str) or not isinstance(operand, str):
                return False
            source, target = _string_pair(actual, operand, case_sensitive)
            if not method(source, target):
                return False

    for operator in ("$regex", "$match"):
        if operator in operators:
            operand = operators[operator]
            if not isinstance(actual, str) or not isinstance(operand, str):
                return False
            flags = 0 if case_sensitive else re.IGNORECASE
            if re.search(operand, actual, flags) is None:
                return False
    return True


def _matches_array_alternative(
    actual: object, alternative: object, case_sensitive: bool
) -> bool:
    if isinstance(alternative, str) and ("%" in alternative or "_" in alternative):
        return _matches_wildcard(actual, alternative, case_sensitive)
    return actual == alternative


def _matches_literal(actual: object, expression: object, case_sensitive: bool) -> bool:
    negate = isinstance(expression, str) and expression.startswith("!")
    candidate = expression[1:] if negate else expression
    if isinstance(candidate, str) and ("%" in candidate or "_" in candidate):
        matches = _matches_wildcard(actual, candidate, case_sensitive)
    elif isinstance(actual, str) and isinstance(candidate, str) and not case_sensitive:
        matches = actual.casefold() == candidate.casefold()
    else:
        matches = actual == candidate
    return not matches if negate else matches


def _matches_wildcard(actual: object, pattern: str, case_sensitive: bool) -> bool:
    if not isinstance(actual, str):
        return False
    escaped = re.escape(pattern).replace("%", ".*").replace("_", ".")
    flags = 0 if case_sensitive else re.IGNORECASE
    return re.fullmatch(escaped, actual, flags) is not None


def _string_pair(left: str, right: str, case_sensitive: bool) -> tuple[str, str]:
    return (left, right) if case_sensitive else (left.casefold(), right.casefold())


def _nested_value(value: object, path: str) -> object:
    current = value.model_dump(mode="json") if isinstance(value, BaseModel) else value
    for key in path.split("."):
        if not isinstance(current, Mapping):
            return None
        current = current.get(key)
    return current


def _compare_values(
    left: object,
    right: object,
    direction: SortDirection,
    case_sensitive: bool,
) -> int:
    if left is None:
        return 1
    if right is None:
        return -1
    if left == right:
        return 0
    if isinstance(left, str) and isinstance(right, str) and not case_sensitive:
        left, right = left.casefold(), right.casefold()
    try:
        comparison = -1 if left < right else 1  # type: ignore[operator]
    except TypeError:
        comparison = -1 if str(left) < str(right) else 1
    return comparison if direction == "asc" else -comparison
