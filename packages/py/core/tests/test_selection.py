"""Verify the checked publication across its independently consumable formats."""

import json
import sqlite3
from pathlib import Path

from dbx_model_catalog import ModelCatalogClient, SelectionFeed
from dbx_model_catalog.database import CATALOG_DATABASE_SCHEMA_VERSION
from dbx_model_catalog.models import ModelCatalog, SelectionMetadata
from dbx_model_catalog.selection import build_selection_feed

ROOT = Path(__file__).resolve().parents[3] / 'js' / 'web'


def test_selection_publication_matches_catalog_and_versioned_lane():
    catalog = ModelCatalog.model_validate_json((ROOT / 'catalog.json').read_bytes())
    feed = SelectionFeed.model_validate_json((ROOT / 'selection.json').read_bytes())
    assert feed == build_selection_feed(catalog)
    assert len(feed.models) > 50  # Selection must not inherit the list API's default cap.
    assert all(model.status == 'active' for model in feed.models.values())
    lane = ROOT / 'catalog' / f'v{catalog.schema_version}'
    assert (ROOT / 'selection.json').read_bytes() == (lane / 'selection.json').read_bytes()
    assert ModelCatalogClient(catalog).selection() == feed


def test_published_members_have_databricks_availability_and_resolvable_evidence():
    catalog = ModelCatalog.model_validate_json((ROOT / 'catalog.json').read_bytes())
    for identity, model in catalog.models.items():
        evidence = {item.id: item for item in model.evidence or []}
        for tier in model.tiers or []:
            assert model.status == 'active' and model.type == 'chat', identity
            clouds = model.availability.values()
            assert any(cloud.status == 'active' and (cloud.endpoint_name or cloud.service_name) for cloud in clouds), identity
            assert any('supported-models' in source.url for source in model.sources['availability']), identity
            assert tier.evidence, (identity, tier.tier)
            assert all(item in evidence and evidence[item].usable for item in tier.evidence), identity
            for item in evidence.values():
                if item.usable and item.published_at and model.release_date:
                    assert item.published_at >= model.release_date, (identity, item.id)


def test_sqlite_publication_preserves_memberships_evidence_and_policy():
    catalog = ModelCatalog.model_validate_json((ROOT / 'catalog.json').read_bytes())
    with sqlite3.connect(ROOT / 'catalog.sqlite') as database:
        assert database.execute('PRAGMA integrity_check').fetchone() == ('ok',)
        assert database.execute('PRAGMA user_version').fetchone() == (CATALOG_DATABASE_SCHEMA_VERSION,)
        metadata = dict(database.execute('SELECT key,value FROM metadata'))
        assert SelectionMetadata.model_validate_json(metadata['selection']) == catalog.selection
        for identity, model in catalog.models.items():
            tiers = [json.loads(row[0]) for row in database.execute('SELECT payload_json FROM tiers WHERE model_id=? ORDER BY tier', (identity,))]
            expected = [item.model_dump(mode='json') for item in sorted(model.tiers or [], key=lambda item: item.tier)]
            assert tiers == expected
            evidence = [json.loads(row[0]) for row in database.execute('SELECT payload_json FROM evidence WHERE model_id=? ORDER BY id', (identity,))]
            assert evidence == [item.model_dump(mode='json') for item in sorted(model.evidence or [], key=lambda item: item.id)]
        rows = database.execute(
            'SELECT model_id, cloud, unity_gateway_required, unity_gateway_model, unity_gateway_apis_json FROM availability'
        ).fetchall()
        assert rows
        for identity, cloud, required, gateway_model, apis in rows:
            gateway = catalog.models[identity].availability[cloud].unity_gateway
            expected = (
                (int(gateway.required), gateway.model, json.dumps([api.value for api in gateway.apis], separators=(',', ':')) if gateway.apis else None)
                if gateway else (None, None, None)
            )
            assert (required, gateway_model, apis) == expected, (identity, cloud)


def test_system_one_records_publish_decision_type_without_chat_tiers():
    catalog = ModelCatalog.model_validate_json((ROOT / 'catalog.json').read_bytes())
    client = ModelCatalogClient(catalog)
    for identity in ('databricks-openjev-qwen35-4b', 'databricks-typesafeai-jev-1-14-0'):
        model = client.get(identity)
        assert model is not None
        assert model.type == 'decision'
        assert model.modalities.output == ['decision']
        assert not model.tiers
        assert model.capabilities.tools is None


def test_tier_schema_contains_task_guidance_and_only_four_objectives():
    from pydantic import TypeAdapter, ValidationError
    from dbx_model_catalog import Tier
    import pytest

    adapter = TypeAdapter(Tier)
    schema = adapter.json_schema()
    assert schema['enum'] == ['frontier', 'advanced', 'fast', 'economy']
    assert 'Reasoning effort is a separate' in schema['description']
    for tier in Tier:
        assert adapter.validate_python(tier.value) is tier
        assert schema['x-enumDescriptions'][tier.value] in schema['description']
    from dbx_model_catalog.models import _TIER_RULES

    catalog = ModelCatalog.model_validate_json((ROOT / 'catalog.json').read_bytes())
    rules = {item['id']: item for item in _TIER_RULES['definitions']}
    for definition in catalog.selection.definitions:
        assert definition.use_cases and definition.use_cases == rules[definition.id]['use_cases']
        assert definition.description == rules[definition.id]['description']
        assert all(use_case in schema['description'] for use_case in definition.use_cases)
    for invalid in ['max', 'value', 'budget', 'coding', 'agentic-coding', 'document-analysis', 'economy-azure']:
        with pytest.raises(ValidationError):
            adapter.validate_python(invalid)


def test_tier_use_cases_validate_and_default_independently_for_older_definitions():
    from dbx_model_catalog import TierDefinition
    from pydantic import ValidationError
    import pytest

    definition = {
        'id': 'advanced', 'description': 'Investigate and verify work.',
        'kind': 'objective', 'rule': 'Measured capability.',
    }
    first = TierDefinition.model_validate(definition)
    second = TierDefinition.model_validate(definition)
    assert first.use_cases == second.use_cases == []
    first.use_cases.append('Inspect backlog completion evidence')
    assert second.use_cases == []
    assert TierDefinition.model_validate({**definition, 'use_cases': first.use_cases}) == first
    for invalid in [[''], [' \t\n'], [42], 'Coding', None]:
        with pytest.raises(ValidationError):
            TierDefinition.model_validate({**definition, 'use_cases': invalid})


def test_new_and_older_catalog_lanes_preserve_tier_guidance():
    current = ModelCatalog.model_validate_json((ROOT / 'catalog.json').read_bytes())
    older = ModelCatalog.model_validate_json((ROOT / 'catalog/v18/catalog.json').read_bytes())
    assert all(not definition.use_cases for definition in older.selection.definitions)
    client = ModelCatalogClient(current)
    scoped = client.selection({'id': [next(iter(current.models))]})
    assert scoped.selection.definitions == current.selection.definitions
    assert all(definition.use_cases for definition in scoped.selection.definitions)
