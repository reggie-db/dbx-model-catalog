from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from chanx.core.decorators import channel, ws_handler
from chanx.fast_channels import asyncapi_docs, asyncapi_spec_json
from chanx.fast_channels.type_defs import AsyncAPIConfig
from chanx.messages.base import BaseMessage
from dbx_model_catalog import (
    CatalogFilters,
    CatalogModelRecord,
    CatalogSearchIndexPayload,
    EffectiveModelCatalog,
    ModelCatalog,
    SelectionFeed,
    WorkspaceRefresh,
    WorkspaceRefreshStatus,
    create_model_catalog_client,
)
from dbx_model_catalog.effective import build_effective_catalog
from dbx_model_catalog.models import Capabilities, Limits, Modalities, Price, Status, Type
from dbx_model_catalog.serving_endpoints import (
    ServingEndpointsResponse,
    normalize_serving_endpoints,
)
from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from pynect import AsyncJsonWebsocketConsumer
from pynect.mcp import mcp_tool, pynect_mcp


class GetCatalogRequest(BaseMessage):
    action: Literal["get_catalog"] = "get_catalog"
    payload: CatalogFilters


class GetCatalogResponse(BaseMessage):
    action: Literal["catalog"] = "catalog"
    payload: ModelCatalog


class GetSearchIndexRequest(BaseMessage):
    action: Literal["get_search_index"] = "get_search_index"
    payload: CatalogFilters


class GetSearchIndexResponse(BaseMessage):
    action: Literal["search_index"] = "search_index"
    payload: CatalogSearchIndexPayload


class GetSelectionRequest(BaseMessage):
    action: Literal["get_selection"] = "get_selection"
    payload: CatalogFilters


class GetSelectionResponse(BaseMessage):
    action: Literal["selection"] = "selection"
    payload: SelectionFeed


class ListModelsRequest(BaseMessage):
    action: Literal["list_models"] = "list_models"
    payload: CatalogFilters


class ListModelsResponse(BaseMessage):
    action: Literal["models"] = "models"
    payload: list[CatalogModelRecord]


class ModelSearchFilters(CatalogFilters):
    limit: int = Field(default=10, ge=1, le=25)


class ModelSummary(BaseModel):
    """The fields needed to compare models, without sources, rankings or evidence."""

    id: str
    name: str
    description: str
    type: Type
    family: str | None = None
    publisher: str | None = None
    status: Status
    modalities: Modalities
    capabilities: Capabilities
    limits: Limits | None = None
    average_price: dict[str, Price] | None = None


class ModelSearchResults(BaseModel):
    updated_at: datetime
    models: list[ModelSummary]


class SearchModelsRequest(BaseMessage):
    action: Literal["search_models"] = "search_models"
    payload: ModelSearchFilters


class SearchModelsResponse(BaseMessage):
    action: Literal["model_summaries"] = "model_summaries"
    payload: ModelSearchResults


class StreamModelsRequest(BaseMessage):
    action: Literal["stream_models"] = "stream_models"
    payload: CatalogFilters


class StreamModelsResponse(BaseMessage):
    action: Literal["model"] = "model"
    payload: CatalogModelRecord


class OverlayServingEndpointsRequest(BaseMessage):
    action: Literal["overlay_serving_endpoints"] = "overlay_serving_endpoints"
    payload: ServingEndpointsResponse


class OverlayServingEndpointsResponse(BaseMessage):
    action: Literal["effective_catalog"] = "effective_catalog"
    payload: EffectiveModelCatalog


# The published catalog, or the file named by DBX_MODEL_CATALOG_PATH.
catalog = create_model_catalog_client()


@channel(name="models", description="Read and filter the model catalog")
class ModelsConsumer(AsyncJsonWebsocketConsumer):
    @ws_handler
    async def get_selection(self, message: GetSelectionRequest) -> GetSelectionResponse:
        return GetSelectionResponse(payload=catalog.selection(message.payload))

    @ws_handler
    async def get_catalog(self, _message: GetCatalogRequest) -> GetCatalogResponse:
        return GetCatalogResponse(payload=catalog.catalog())

    @ws_handler
    async def get_search_index(
        self,
        _message: GetSearchIndexRequest,
    ) -> GetSearchIndexResponse:
        return GetSearchIndexResponse(payload=catalog.search_index())

    @ws_handler
    async def list_models(self, message: ListModelsRequest) -> ListModelsResponse:
        return ListModelsResponse(payload=catalog.list(message.payload))

    @mcp_tool(read_only=True)
    @ws_handler
    async def search_models(self, message: SearchModelsRequest) -> SearchModelsResponse:
        """Find Databricks models by name, publisher, task, capability, tier or cloud.

        Returns a short summary of each match, best match first when `query` is set.
        """
        return SearchModelsResponse(
            payload=ModelSearchResults(
                updated_at=catalog.catalog().updated_at,
                models=[
                    ModelSummary.model_validate(model.model_dump(include=set(ModelSummary.model_fields)))
                    for model in catalog.list(message.payload)
                ],
            )
        )

    @ws_handler
    async def stream_models(
        self,
        message: StreamModelsRequest,
    ) -> AsyncIterator[StreamModelsResponse]:
        for model in catalog.stream(message.payload):
            yield StreamModelsResponse(payload=model)

    @ws_handler
    async def overlay_serving_endpoints(
        self,
        message: OverlayServingEndpointsRequest,
    ) -> OverlayServingEndpointsResponse:
        """Merge a caller-supplied Serving Endpoints listing over the public catalog."""
        now = datetime.now(UTC)
        return OverlayServingEndpointsResponse(
            payload=build_effective_catalog(
                catalog.public_catalog,
                normalize_serving_endpoints(message.payload),
                workspace=WorkspaceRefresh(
                    status=WorkspaceRefreshStatus.current,
                    refreshed_at=now,
                    attempted_at=now,
                    age_seconds=0,
                ),
            )
        )


app = FastAPI(title="dbx-model-catalog", version="1.0.0")
app.router.add_websocket_route("/ws/models", ModelsConsumer.as_asgi())
app.mount("/mcp", pynect_mcp(app))

asyncapi_config = AsyncAPIConfig(
    description="Python-owned dbx-model-catalog API",
    version="1.0.0",
)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/asyncapi")
async def asyncapi_documentation(request: Request) -> HTMLResponse:
    return await asyncapi_docs(request=request, app=app, config=asyncapi_config)


@app.get("/asyncapi.json")
async def asyncapi_json(request: Request) -> JSONResponse:
    return await asyncapi_spec_json(
        request=request,
        app=app,
        config=asyncapi_config,
    )


web_directory = (
    Path(__file__).resolve().parents[5]
    / "packages"
    / "js"
    / "web"
    / "dist"
)
if (web_directory / "index.html").is_file():
    app.mount("/", StaticFiles(directory=web_directory, html=True), name="web")
