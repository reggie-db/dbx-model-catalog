from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

from dbx_model_catalog.models import MODEL_CATALOG_SCHEMA_VERSION, ModelCatalog
from dbx_model_catalog.publishing import CATALOG_ARTIFACT_NAMES
from dbx_model_catalog_sync.clients import DatabricksSyncClient
from dbx_model_catalog_sync.databricks_docs import parse_databricks_supported_models_page
from dbx_model_catalog_sync import publishing

CATALOG_JSON_NAME = CATALOG_ARTIFACT_NAMES[0]


def test_supported_models_current_and_legacy_layouts() -> None:
    page = parse_databricks_supported_models_page(
        """
        <nav><h2>Navigation</h2><p>Endpoint name: not-a-model</p></nav>
        <main><article>
        <h1>Supported models</h1>
        <p>Public model documentation.</p>
        <h2 id="details">Foundation Model APIs model details</h2>
        <h3 id="google-gemini-4-argon">
          <a id="gemini-4-argon"></a>Google Gemini 4 Argon
          <a href="#google-gemini-4-argon">​</a>
        </h3>
        <ul>
          <li><strong>Model service name</strong>:
            <code>system.ai.databricks-gemini-4-argon</code></li>
          <li><strong>Endpoint name</strong>:
            <code>databricks-gemini-4-argon</code></li>
          <li><p>Supported inputs: text, image, video, audio</p></li>
          <li>Publisher: Google</li><li>Status: Public Preview</li>
        </ul>
        <p>Gemini 4 Argon supports multimodal reasoning.</p>
        <h4>Usage</h4><p>Supports function calling.</p>
        <div class="admonition note"><h3>Note</h3>
          <p>Check the <a href="/terms">terms</a>.</p>
        </div>
        <p>Keep this description with Argon.</p>
        <h3 id="second-model">Second model</h3>
        <ul><li>Endpoint name: databricks-second</li></ul>
        <p>Second description.</p>
        <h2 id="legacy-model">Legacy model</h2>
        <p>Endpoint name: <code>databricks-legacy</code></p>
        <p>Supported inputs: Text</p>
        <p>Legacy description.</p>
        <h2 id="additional-resources">Additional resources</h2>
        <h3>Example</h3><p>Endpoint name: not-a-model</p>
        </article></main>
        <footer><p>Footer text.</p></footer>
        """,
        "https://example.com/models",
    )

    argon, second, legacy = page.models
    assert page.introduction == ["Public model documentation."]
    assert argon.name == "Google Gemini 4 Argon"
    assert argon.section_id == "google-gemini-4-argon"
    assert argon.endpoint_name == "databricks-gemini-4-argon"
    assert argon.service_name == "system.ai.databricks-gemini-4-argon"
    assert argon.supported_inputs == ["text", "image", "video", "audio"]
    assert argon.publisher == "Google"
    assert argon.status == "Public Preview"
    assert argon.description == (
        "Gemini 4 Argon supports multimodal reasoning. Supports function calling. "
        "Keep this description with Argon."
    )
    assert argon.notices[0].text == "Check the terms."
    assert argon.notices[0].links == [
        {"label": "terms", "url": "https://example.com/terms"}
    ]
    assert second.endpoint_name == "databricks-second"
    assert second.description == "Second description."
    assert legacy.endpoint_name == "databricks-legacy"
    assert legacy.description == "Legacy description."


def test_supported_models_rejects_overwritten_identity() -> None:
    with pytest.raises(ValueError, match="databricks-first"):
        parse_databricks_supported_models_page(
            """
            <h2 id="details">Model details</h2>
            <p>Endpoint name: databricks-first</p>
            <p>Endpoint name: databricks-second</p>
            """,
            "https://example.com/models",
        )


def test_supported_models_rejects_identity_without_a_model_heading() -> None:
    with pytest.raises(ValueError, match="databricks-orphan"):
        parse_databricks_supported_models_page(
            "<h1>Models</h1><p>Endpoint name: databricks-orphan</p>",
            "https://example.com/models",
        )


def test_databricks_client_rejects_empty_discovery() -> None:
    client = DatabricksSyncClient(fetcher=lambda url, headers: b"<h1>Models</h1>")
    with pytest.raises(ValueError, match="No supported models discovered"):
        client.read()


def _catalog(count: int, *, azure_count: int | None = None) -> ModelCatalog:
    # Extend the existing public contract fixture rather than repeat its schema.
    fixture = Path(__file__).resolve().parents[4] / "fixtures/workspace-overlay/public-catalog.json"
    record = ModelCatalog.model_validate_json(fixture.read_bytes()).models[
        "databricks-gpt-6-1-sol"
    ]
    return ModelCatalog(
        schema_version=MODEL_CATALOG_SCHEMA_VERSION,
        updated_at=datetime(2026, 12, 8, tzinfo=UTC),
        models={
            f"model-{index}": record.model_copy(
                update={
                    "availability": {
                        cloud: availability
                        for cloud, availability in record.availability.items()
                        if cloud != "azure" or azure_count is None or index < azure_count
                    }
                }
            )
            for index in range(count)
        },
    )


@pytest.mark.parametrize("after", [0, 2])
def test_publication_rejects_large_drop_without_writing_artifacts(
    tmp_path, monkeypatch, after
) -> None:
    previous = _catalog(4)
    path = tmp_path / CATALOG_JSON_NAME
    path.write_text(previous.model_dump_json())
    before = path.read_bytes()
    monkeypatch.setattr(
        publishing.CatalogSync, "sync", lambda self, **kwargs: _catalog(after)
    )

    with pytest.raises(ValueError, match="from 4 to"):
        publishing.publish_catalog(tmp_path, refresh=True)

    assert path.read_bytes() == before
    assert list(tmp_path.iterdir()) == [path]


def test_publication_rejects_single_cloud_drop_even_if_total_is_unchanged(
    tmp_path, monkeypatch
) -> None:
    (tmp_path / CATALOG_JSON_NAME).write_text(_catalog(4).model_dump_json())
    monkeypatch.setattr(
        publishing.CatalogSync,
        "sync",
        lambda self, **kwargs: _catalog(4, azure_count=2),
    )
    with pytest.raises(ValueError, match="azure active model count dropped from 4 to 2"):
        publishing.publish_catalog(tmp_path)


def test_retired_records_cannot_hide_a_discovery_drop(tmp_path, monkeypatch) -> None:
    (tmp_path / CATALOG_JSON_NAME).write_text(_catalog(4).model_dump_json())
    current = _catalog(4)
    for model in list(current.models.values())[2:]:
        model.status = "retired"
    monkeypatch.setattr(publishing.CatalogSync, "sync", lambda self, **kwargs: current)
    with pytest.raises(ValueError, match="from 4 to 2"):
        publishing.publish_catalog(tmp_path)


@pytest.mark.parametrize("has_previous", [False, True])
def test_publication_allows_first_publication_and_small_drop(
    tmp_path, monkeypatch, has_previous
) -> None:
    if has_previous:
        (tmp_path / CATALOG_JSON_NAME).write_text(_catalog(4).model_dump_json())
    current = _catalog(3)
    monkeypatch.setattr(
        publishing.CatalogSync, "sync", lambda self, **kwargs: current
    )
    path = publishing.publish_catalog(tmp_path)
    assert len(json.loads(path.read_bytes())["models"]) == 3
    assert all((tmp_path / name).is_file() for name in CATALOG_ARTIFACT_NAMES)
