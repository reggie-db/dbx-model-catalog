import { expect, test } from "bun:test";
import type { CatalogModel } from "@dbx-tools/dbx-model-catalog/browser";
import catalog from "../catalog.json";
import { availabilitySummary } from "../src/availability.js";

test("shows Gemini's shared identities and requirements once with the Azure exception scoped", () => {
  const availability = catalog.models["system.ai.gemini-4-neon"].availability as CatalogModel["availability"];
  const summary = availabilitySummary(availability);
  expect(summary.deployments).toEqual([{
    clouds: ["aws", "azure", "gcp"], status: "active", serving_modes: ["pay_per_token"],
  }]);
  expect(summary.services).toEqual([{ text: "system.ai.gemini-4-neon", clouds: ["aws", "azure", "gcp"] }]);
  // Gateway-only: the documentation rejects direct serving endpoint queries, so no endpoint name is published.
  expect(summary.endpoints).toEqual([]);
  expect(summary.notes).toHaveLength(4);
  expect(summary.notes.find(note => note.text.includes("ADI Service"))?.clouds).toEqual(["azure"]);
});

test("preserves differing lifecycle, serving modes, identities and missing values", () => {
  const summary = availabilitySummary({
    aws: { status: "active", serving_modes: ["batch", "pay_per_token"], service_name: "system.ai.model", requirements: ["Shared note", "Shared note"] },
    azure: { status: "active", serving_modes: ["pay_per_token", "batch"], endpoint_name: "azure-endpoint", details: "Shared\n note" },
    gcp: { status: "retired", serving_modes: ["pay_per_token"], endpoint_name: "gcp-endpoint", requirements: ["GCP only"] },
  });
  expect(summary.deployments).toEqual([
    { clouds: ["aws", "azure"], status: "active", serving_modes: ["batch", "pay_per_token"] },
    { clouds: ["gcp"], status: "retired", serving_modes: ["pay_per_token"] },
  ]);
  expect(summary.services).toEqual([{ text: "system.ai.model", clouds: ["aws"] }]);
  expect(summary.endpoints).toEqual([
    { text: "azure-endpoint", clouds: ["azure"] }, { text: "gcp-endpoint", clouds: ["gcp"] },
  ]);
  expect(summary.notes).toEqual([
    { text: "Shared note", clouds: ["aws", "azure"] }, { text: "GCP only", clouds: ["gcp"] },
  ]);
  expect(availabilitySummary({}).deployments).toEqual([]);
  expect(availabilitySummary({}).notes).toEqual([]);
});

test("the presentation preserves each published cloud's values without widening their scope", () => {
  const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
  for (const model of Object.values(catalog.models)) {
    const availability = model.availability as CatalogModel["availability"];
    const summary = availabilitySummary(availability);
    expect(summary.deployments.flatMap(group => group.clouds).sort()).toEqual(Object.keys(availability).sort());
    for (const [cloud, record] of Object.entries(availability)) {
      const deployment = summary.deployments.find(group => group.clouds.includes(cloud))!;
      expect(deployment.status).toBe(record.status);
      expect(deployment.serving_modes).toEqual([...new Set(record.serving_modes)].sort());
      const scopedValues = (groups: typeof summary.notes) => groups.filter(group => group.clouds.includes(cloud)).map(group => group.text).sort();
      expect(scopedValues(summary.services)).toEqual(record.service_name ? [normalize(record.service_name)] : []);
      expect(scopedValues(summary.endpoints)).toEqual(record.endpoint_name ? [normalize(record.endpoint_name)] : []);
      const notes = [record.details, ...(record.requirements ?? [])].filter((value): value is string => Boolean(value));
      expect(scopedValues(summary.notes)).toEqual([...new Set(notes.map(normalize).filter(Boolean))].sort());
    }
  }
});
