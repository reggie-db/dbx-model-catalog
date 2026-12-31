import { Badge } from "@databricks/appkit-ui/react";
import type { TierMembership } from "@dbx-tools/dbx-model-catalog/browser";
import AlibabaCloud from "@lobehub/icons/es/AlibabaCloud";
import Anthropic from "@lobehub/icons/es/Anthropic";
import Aws from "@lobehub/icons/es/Aws";
import Azure from "@lobehub/icons/es/Azure";
import BAAI from "@lobehub/icons/es/BAAI";
import DeepSeek from "@lobehub/icons/es/DeepSeek";
import Google from "@lobehub/icons/es/Google";
import GoogleCloud from "@lobehub/icons/es/GoogleCloud";
import Meta from "@lobehub/icons/es/Meta";
import Moonshot from "@lobehub/icons/es/Moonshot";
import OpenAI from "@lobehub/icons/es/OpenAI";
import TypeSafeAI from "@lobehub/icons/es/TypeSafeAI";
import XAI from "@lobehub/icons/es/XAI";
import Zhipu from "@lobehub/icons/es/Zhipu";
import {
  AudioLines,
  Braces,
  Brain,
  Coins,
  Database,
  FileText,
  Globe2,
  Image as ImageIcon,
  MessageCircle,
  Paperclip,
  Sparkles,
  TrendingUp,
  Type as TextIcon,
  Video,
  Wrench,
  Zap,
} from "lucide-react";
import type { ComponentType } from "react";
import type { Cloud } from "./model-values.js";
import { membershipTiers, tierLabel } from "./tiers.js";

type CatalogIcon = ComponentType<{
  "aria-hidden"?: boolean;
  className?: string;
  size?: number | string;
}>;

const capabilityIcons: Record<string, CatalogIcon> = {
  "Apply patch": Wrench,
  Attachments: Paperclip,
  Reasoning: Brain,
  "Responses API": Braces,
  "Structured output": Braces,
  Tools: Wrench,
  "Web search": Globe2,
};

const modalityMeta: Record<string, { Icon: CatalogIcon; label: string }> = {
  "application/pdf": { Icon: FileText, label: "PDF" },
  audio: { Icon: AudioLines, label: "Audio" },
  image: { Icon: ImageIcon, label: "Image" },
  text: { Icon: TextIcon, label: "Text" },
  video: { Icon: Video, label: "Video" },
};

const typeMeta: Record<string, { Icon: CatalogIcon; label: string }> = {
  chat: { Icon: MessageCircle, label: "Chat" },
  embedding: { Icon: Database, label: "Embedding" },
  image: { Icon: ImageIcon, label: "Image" },
};

export const cloudMeta: Record<Cloud, { Icon: CatalogIcon; label: string }> = {
  aws: { Icon: Aws.Color, label: "AWS" },
  azure: { Icon: Azure.Color, label: "Azure" },
  gcp: { Icon: GoogleCloud.Color, label: "GCP" },
};

const publisherIcons: Record<string, CatalogIcon> = {
  "Alibaba Cloud": AlibabaCloud,
  Anthropic,
  BAAI,
  DeepSeek,
  Google,
  Meta,
  "Moonshot AI": Moonshot,
  OpenAI,
  "TypeSafe AI": TypeSafeAI,
  xAI: XAI,
  "Zhipu AI": Zhipu,
};

export function humanizeEnum(value: string) {
  const modality = modalityMeta[value];
  if (modality) return modality.label;
  const normalized = value.replaceAll("_", " ").replace(/\s+/g, " ").trim().toLocaleLowerCase();
  return normalized ? normalized[0].toLocaleUpperCase() + normalized.slice(1) : value;
}

export function Chips({
  values,
  limit = 4,
  kind = "default",
  humanize = false,
}: {
  values: string[];
  limit?: number;
  kind?: "capability" | "default" | "modality";
  humanize?: boolean;
}) {
  if (!values.length) return <span className="muted">—</span>;
  const visible = values.slice(0, limit);
  return (
    <div className="chip-list">
      {visible.map(value => {
        const Icon = kind === "capability"
          ? capabilityIcons[value] ?? (value.toLocaleLowerCase().includes("reasoning") ? Brain : undefined)
          : kind === "modality"
            ? modalityMeta[value]?.Icon
            : undefined;
        const label = humanize || kind === "modality" ? humanizeEnum(value) : value;
        return <Badge className={`enum-chip enum-chip-${kind}`} key={value}>{Icon ? <Icon aria-hidden /> : null}<span>{label}</span></Badge>;
      })}
      {values.length > limit && <span className="more-count">+{values.length - limit}</span>}
    </div>
  );
}

export function CloudMark({ cloud }: { cloud: Cloud }) {
  const { Icon, label } = cloudMeta[cloud];
  return <span className="cloud-mark"><Icon aria-hidden className="cloud-logo" size={16} /><span>{label}</span></span>;
}

export function CloudChips({ clouds }: { clouds: Cloud[] }) {
  if (!clouds.length) return <span className="muted">—</span>;
  return <div className="chip-list">{clouds.map(cloud => <Badge className="enum-chip cloud-chip" key={cloud}><CloudMark cloud={cloud} /></Badge>)}</div>;
}

export function StatusMark({ status }: { status: string }) {
  return <span className={`status status-${status.toLocaleLowerCase().replaceAll("_", "-")}`}>{humanizeEnum(status)}</span>;
}

export function TypeMark({ type }: { type: string }) {
  const meta = typeMeta[type];
  if (!meta) return <span>{humanizeEnum(type)}</span>;
  const Icon = meta.Icon;
  return <span className="enum-mark"><Icon aria-hidden /><span>{meta.label}</span></span>;
}

export function PublisherMark({ publisher }: { publisher: string | null | undefined }) {
  if (!publisher) return <span className="muted">—</span>;
  const Icon = publisherIcons[publisher];
  return (
    <span className="publisher-mark">
      {Icon
        ? <Icon aria-hidden className="publisher-logo" size={18} />
        : <span aria-hidden className="publisher-fallback">{publisher.at(0)}</span>}
      <span>{publisher}</span>
    </span>
  );
}

const tierIcons: Record<TierMembership["tier"], CatalogIcon> = {
  frontier: Sparkles,
  advanced: TrendingUp,
  fast: Zap,
  economy: Coins,
};

export function TierChip({ tier }: { tier: TierMembership["tier"] }) {
  const Icon = tierIcons[tier];
  return <Badge className={`enum-chip tier-chip tier-chip-${tier}`}><Icon aria-hidden /><span>{tierLabel(tier)}</span></Badge>;
}

export function TierChips({ memberships }: { memberships: readonly TierMembership[] }) {
  if (!memberships.length) return <span className="muted">—</span>;
  return <div className="chip-list">{membershipTiers(memberships).map(tier => <TierChip key={tier} tier={tier} />)}</div>;
}
