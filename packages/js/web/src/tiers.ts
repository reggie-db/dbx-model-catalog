import type { TierMembership } from "@dbx-tools/dbx-model-catalog/browser";

export function tierLabel(tier: TierMembership["tier"]): string {
  const label = tier.replaceAll("-", " ");
  return label[0].toUpperCase() + label.slice(1);
}

/** Labels follow the generated model group enum; memberships are global across clouds. */
export function tierChipLabels(memberships: readonly TierMembership[]): string[] {
  return [...new Set(memberships.map(membership => tierLabel(membership.tier)))];
}
