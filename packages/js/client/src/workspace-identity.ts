import { WORKSPACE_OVERLAY_RULES } from "./_generated/workspace-rules.js";

const RULES = WORKSPACE_OVERLAY_RULES.workspace_identity;
const HOST_PATTERNS = RULES.host_patterns.map(pattern => new RegExp(pattern));
const SCHEME = /^[a-z][a-z\d+.-]*:\/\//i;

/** Headers accepted by a model serving connection: a `Headers`, a record, or name/value pairs. */
export type WorkspaceHeaders = ConstructorParameters<typeof Headers>[0];

/** Raised for invalid or ambiguous workspace connection input. */
export class WorkspaceConnectionError extends TypeError {
  override readonly name = "WorkspaceConnectionError";
}

/**
 * Non-secret workspace cache identity: a workspace ID from headers, host, or URL query, or
 * otherwise the normalized host plus any non-root path.
 */
export interface WorkspaceIdentity {
  readonly kind: "workspace_id" | "host";
  readonly value: string;
}

/** Parse a bare host (`adb-1.2.azuredatabricks.net`) or a full workspace URL. */
export function parseWorkspaceUrl(host: string): URL {
  const trimmed = typeof host === "string" ? host.trim() : "";
  if (!trimmed) throw new WorkspaceConnectionError("Workspace host is required");
  try {
    return new URL(SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    throw new WorkspaceConnectionError(`Workspace host is not a valid host or URL: ${trimmed}`);
  }
}

/** Lowercase hostname, any explicit port, and any non-root path, without scheme, query, or trailing slash. */
export function normalizeWorkspaceHost(host: string): string {
  const url = parseWorkspaceUrl(host);
  return `${url.hostname.toLowerCase()}${url.port ? `:${url.port}` : ""}${url.pathname.replace(/\/+$/, "")}`;
}

/** The shared string form used in `WorkspaceRefresh.workspace`: `id:<workspace id>` or `host:<host[/path]>`. */
export function formatWorkspaceIdentity(identity: WorkspaceIdentity): string {
  return `${identity.kind === "workspace_id" ? "id" : "host"}:${identity.value}`;
}

/**
 * Resolve the workspace cache identity using the shared `workspace_identity` rules:
 * a matching header, then a host pattern or query parameter, then the normalized host.
 */
export function resolveWorkspaceIdentity(host: string, headers?: WorkspaceHeaders): WorkspaceIdentity {
  const url = parseWorkspaceUrl(host);
  const resolvedHeaders = new Headers(headers);
  for (const name of RULES.header_names) {
    const value = resolvedHeaders.get(name)?.trim();
    if (value) return { kind: "workspace_id", value };
  }
  const hostname = url.hostname.toLowerCase();
  for (const pattern of HOST_PATTERNS) {
    const value = pattern.exec(hostname)?.[1];
    if (value) return { kind: "workspace_id", value };
  }
  for (const name of RULES.query_parameters) {
    const value = url.searchParams.get(name)?.trim();
    if (value) return { kind: "workspace_id", value };
  }
  return { kind: "host", value: normalizeWorkspaceHost(host) };
}

/** Non-secret principal identity (`id`, else `userName`) from a SCIM `Me` response. */
export function principalIdentity(user: unknown): string | undefined {
  if (!user || typeof user !== "object") return undefined;
  for (const field of ["id", "userName"] as const) {
    const value = (user as Record<string, unknown>)[field];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}
