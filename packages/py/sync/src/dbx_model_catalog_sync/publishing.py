from pathlib import Path

from dbx_model_catalog.models import ModelCatalog
from dbx_model_catalog.publishing import CATALOG_ARTIFACT_NAMES, write_catalog_artifacts

from .catalog import CatalogSync

_MINIMUM_RETAINED_MODEL_FRACTION = 0.75


def publish_catalog(
    output_directory: str | Path,
    *,
    refresh: bool = False,
) -> Path:
    catalog = CatalogSync().sync(refresh=refresh)
    previous_path = Path(output_directory) / CATALOG_ARTIFACT_NAMES[0]
    if previous_path.is_file():
        previous = ModelCatalog.model_validate_json(previous_path.read_bytes())
        _validate_discovery_counts(catalog, previous)
    return write_catalog_artifacts(catalog, output_directory)


def _validate_discovery_counts(catalog: ModelCatalog, previous: ModelCatalog) -> None:
    for cloud in sorted({
        cloud
        for model in previous.models.values()
        for cloud in model.availability
    }):
        counts = [
            sum(
                model.status != "retired"
                and cloud in model.availability
                and model.availability[cloud].status != "retired"
                for model in snapshot.models.values()
            )
            for snapshot in (previous, catalog)
        ]
        before, after = counts
        if after < before * _MINIMUM_RETAINED_MODEL_FRACTION:
            raise ValueError(
                f"Refusing catalog publication: {cloud} active model count dropped "
                f"from {before} to {after} (more than "
                f"{1 - _MINIMUM_RETAINED_MODEL_FRACTION:.0%}). "
                "Inspect the supported-models source and parser before replacing "
                "the existing catalog."
            )


__all__ = ["publish_catalog"]
