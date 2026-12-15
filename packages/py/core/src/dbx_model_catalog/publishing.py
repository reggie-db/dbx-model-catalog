from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path
from shutil import copyfile
from typing import Any

from pydantic import BaseModel, RootModel

from .database import write_catalog_database
from .models import ModelCatalog
from .search import build_catalog_search_index
from .selection import build_selection_feed

CATALOG_ARTIFACT_NAMES = (
    "catalog.json",
    "search-index.json",
    "catalog.sqlite",
    "selection.json",
)
CATALOG_VERSION_DIRECTORY = "catalog"
CATALOG_VERSION_INDEX = "index.json"


def _omit_optional_nulls(value: Any, data: Any) -> Any:
    """Drop null members of optional fields from a dumped payload.

    Required fields that allow null (for example ``RateLimits`` throughput values)
    keep their explicit null, so the published JSON still validates against the
    same schema. Unknown optional values are omitted rather than published as null.
    """
    if isinstance(value, RootModel):
        return _omit_optional_nulls(value.root, data)
    if isinstance(value, BaseModel) and isinstance(data, dict):
        for name, info in type(value).model_fields.items():
            key = info.serialization_alias or info.alias or name
            if key not in data:
                continue
            if data[key] is None and not info.is_required():
                del data[key]
            else:
                _omit_optional_nulls(getattr(value, name), data[key])
    elif isinstance(value, dict) and isinstance(data, dict):
        for nested, dumped in zip(value.values(), data.values(), strict=True):
            _omit_optional_nulls(nested, dumped)
    elif isinstance(value, (list, tuple)) and isinstance(data, list):
        for nested, dumped in zip(value, data, strict=True):
            _omit_optional_nulls(nested, dumped)
    return data


def dump_published_json(model: BaseModel, *, indent: int | None = None) -> bytes:
    """Serialize a published payload with optional unknown members omitted."""
    data = _omit_optional_nulls(model, model.model_dump(mode="json", by_alias=True))
    separators = (",", ":") if indent is None else (",", ": ")
    return json.dumps(
        data, ensure_ascii=False, indent=indent, separators=separators
    ).encode("utf-8")


def catalog_schema_directory(schema_version: int) -> str:
    return f"v{schema_version}"


def write_catalog_artifacts(
    catalog: ModelCatalog,
    output_directory: str | Path,
) -> Path:
    directory = Path(output_directory)
    directory.mkdir(parents=True, exist_ok=True)
    payload = dump_published_json(catalog)
    json_path = directory / "catalog.json"
    json_path.write_bytes(payload + b"\n")
    search_index = build_catalog_search_index(catalog)
    (directory / "search-index.json").write_bytes(
        dump_published_json(search_index) + b"\n"
    )
    write_catalog_database(catalog, search_index, directory / "catalog.sqlite")
    (directory / "selection.json").write_bytes(dump_published_json(build_selection_feed(catalog)) + b"\n")

    catalog_directory = directory / CATALOG_VERSION_DIRECTORY
    version_directory = catalog_directory / catalog_schema_directory(
        catalog.schema_version
    )
    version_directory.mkdir(parents=True, exist_ok=True)
    for artifact_name in CATALOG_ARTIFACT_NAMES:
        copyfile(directory / artifact_name, version_directory / artifact_name)
    _write_catalog_version_index(catalog, catalog_directory)
    return json_path


def _write_catalog_version_index(
    catalog: ModelCatalog,
    catalog_directory: Path,
) -> None:
    versions = []
    for version_directory in sorted(
        catalog_directory.iterdir(),
        key=lambda path: _schema_version_from_directory(path) or -1,
    ):
        schema_version = _schema_version_from_directory(version_directory)
        if schema_version is None:
            continue
        catalog_path = version_directory / "catalog.json"
        if not catalog_path.is_file():
            continue
        payload = json.loads(catalog_path.read_text())
        payload_schema_version = payload.get("schema_version")
        updated_at = payload.get("updated_at")
        if payload_schema_version != schema_version:
            raise ValueError(
                f"Catalog schema path {version_directory} contains "
                f"schema_version={payload_schema_version!r}"
            )
        if not isinstance(updated_at, str):
            raise ValueError(f"Catalog {catalog_path} is missing updated_at")
        required_artifacts = CATALOG_ARTIFACT_NAMES if schema_version >= 17 else CATALOG_ARTIFACT_NAMES[:3]
        for artifact_name in required_artifacts:
            artifact_path = version_directory / artifact_name
            if not artifact_path.is_file():
                raise ValueError(f"Catalog schema artifact is missing: {artifact_path}")
        versions.append(
            {
                "schema_version": schema_version,
                "updated_at": updated_at,
                "catalog": f"{version_directory.name}/catalog.json",
                "search_index": f"{version_directory.name}/search-index.json",
                "database": f"{version_directory.name}/catalog.sqlite",
                **({"selection": f"{version_directory.name}/selection.json"}
                   if (version_directory / "selection.json").is_file() else {}),
            }
        )

    index = {
        "latest_schema_version": catalog.schema_version,
        "updated_at": _json_datetime(catalog.updated_at),
        "versions": versions,
    }
    (catalog_directory / CATALOG_VERSION_INDEX).write_text(
        json.dumps(index, separators=(",", ":")) + "\n"
    )


def _schema_version_from_directory(path: Path) -> int | None:
    if not path.is_dir():
        return None
    match = re.fullmatch(r"v([1-9][0-9]*)", path.name)
    return None if match is None else int(match.group(1))


def _json_datetime(value: datetime) -> str:
    return value.isoformat().replace("+00:00", "Z")


__all__ = [
    "CATALOG_ARTIFACT_NAMES",
    "CATALOG_VERSION_DIRECTORY",
    "CATALOG_VERSION_INDEX",
    "catalog_schema_directory",
    "write_catalog_artifacts",
]
