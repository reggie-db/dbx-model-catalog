import type { ModelEvidence, TierMembership, TierThreshold } from "@dbx-tools/dbx-model-catalog/browser";
import { evaluationName } from "./evaluation.js";

export function tierLabel(tier: TierMembership["tier"]): string {
  const label = tier.replaceAll("-", " ");
  return label[0].toUpperCase() + label.slice(1);
}

/** Memberships are global across clouds. */
export function membershipTiers(memberships: readonly TierMembership[]): TierMembership["tier"][] {
  return [...new Set(memberships.map(membership => membership.tier))];
}

/** The measured value that placed a model in a tier, with the cutoff it met. */
export interface TierQualification {
  readonly label: string;
  readonly value: string;
  readonly cutoff?: string;
}

const formatUsd = (value: number) => `$${new Intl.NumberFormat("en-US", { maximumSignificantDigits: 3 }).format(value)}`;
const formatSeconds = (milliseconds: number) =>
  `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(milliseconds / 1000)} s`;

export function tierQualification(
  membership: TierMembership,
  evidence: readonly ModelEvidence[],
  thresholds: readonly TierThreshold[],
): TierQualification | undefined {
  if (membership.basis === "fallback") return undefined;
  if (membership.reference_cost_usd != null) {
    const cutoff = thresholds.find(item => item.tier === membership.tier)?.values.maximum_reference_cost_usd;
    return {
      label: "Cost per reference request",
      value: formatUsd(membership.reference_cost_usd),
      ...(cutoff == null ? {} : { cutoff: `${formatUsd(cutoff)} or less` }),
    };
  }
  const measured = evidence.find(item => membership.evidence.includes(item.id) && item.score != null);
  if (measured?.score == null) return undefined;
  const values = thresholds.find(item => item.tier === membership.tier
    && item.dataset === `${measured.dataset}/${measured.name}`)?.values;
  const latency = measured.unit === "milliseconds";
  const format = (value: number) => latency ? formatSeconds(value) : String(value);
  const minimum = values?.minimum_intelligence ?? values?.minimum_score;
  const maximum = values?.maximum_score;
  return {
    label: evaluationName(measured),
    value: format(measured.score),
    ...(minimum != null ? { cutoff: `${format(minimum)} or higher` }
      : maximum != null ? { cutoff: `${format(maximum)} or less` } : {}),
  };
}
