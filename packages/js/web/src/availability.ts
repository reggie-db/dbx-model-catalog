import type { Availability, CatalogModel } from "@dbx-tools/dbx-model-catalog/browser";

/** Group identical display values while retaining the clouds that document them. */
export function availabilitySummary(availability: CatalogModel["availability"]) {
  const entries = Object.entries(availability);
  const deployments: Array<Pick<Availability, "status" | "serving_modes"> & { clouds: string[] }> = [];
  for (const [cloud, record] of entries) {
    const modes = [...new Set(record.serving_modes)].sort();
    const shared = deployments.find(group => group.status === record.status
      && group.serving_modes.length === modes.length
      && group.serving_modes.every((mode, index) => mode === modes[index]));
    if (shared) shared.clouds.push(cloud);
    else deployments.push({ clouds: [cloud], status: record.status, serving_modes: modes });
  }

  function groupText(select: (record: Availability) => Array<string | null | undefined>) {
    const groups = new Map<string, { text: string; clouds: string[] }>();
    for (const [cloud, record] of entries) {
      for (const value of select(record)) {
        const text = value?.replace(/\s+/g, " ").trim();
        if (!text) continue;
        const group = groups.get(text);
        if (!group) groups.set(text, { text, clouds: [cloud] });
        else if (!group.clouds.includes(cloud)) group.clouds.push(cloud);
      }
    }
    return [...groups.values()];
  }

  return {
    cloudCount: entries.length,
    deployments,
    services: groupText(record => [record.service_name]),
    endpoints: groupText(record => [record.endpoint_name]),
    notes: groupText(record => [record.details, ...(record.requirements ?? [])]),
  };
}
