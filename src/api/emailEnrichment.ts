/**
 * The email search's stage presets.
 *
 * Its own module, and its own controller behind it, because the email search
 * is also what the browser extension calls. The extension sends no stage list
 * and so keeps running every stage in its default order exactly as it always
 * has — nothing here reaches it.
 *
 * A preset's `stages` is a sequence, not a set: the order the editor saves is
 * the order the run uses.
 */

import API_BASE_URL from "../config";

const BASE = `${API_BASE_URL}/api/EmailEnrichment`;

/** What a stage does with the address the search is carrying. */
export type EmailStageKind =
  /** Produces an address. Skipped once an earlier finder has answered confidently. */
  | "finder"
  /** Judges an address rather than producing one, so it needs one to judge. */
  | "verifier";

/** A stage of the search, as the server defines it. */
export interface EmailStage {
  /** Stored in presets and runs: stable, unlike the label. */
  key: string;
  /**
   * Its position in the default order — not in any particular preset, which
   * may have reordered it. A run reports its own numbering.
   */
  number: number;
  label: string;
  description: string;
  kind: EmailStageKind;
  /** The cache and the paid source both match on a LinkedIn URL and can do nothing without one. */
  needsLinkedInUrl: boolean;
  /** True of the verifier: with no address found and none on the contact, it has nothing to check. */
  needsEmail: boolean;
}

/** What a box in a flow is. */
export type EmailFlowNodeType = "stage" | "end_found" | "end_none";

/**
 * One box of a branching flow. A stage box has two exits: `onYes` when the
 * stage found (or, for verification, passed) an address, `onNo` when it did
 * not, was skipped, or failed. An exit left empty ends the search with the
 * best address found so far.
 */
export interface EmailFlowNode {
  id: string;
  type: EmailFlowNodeType;
  /** A stage key; only on a stage box. */
  stage?: string | null;
  onYes?: string | null;
  onNo?: string | null;
  x: number;
  y: number;
}

/** A preset drawn as a branching flow rather than a list. */
export interface EmailFlow {
  version: number;
  /** The id of the first stage box. */
  start: string;
  nodes: EmailFlowNode[];
  /** Where the Start marker is drawn. */
  startX: number;
  startY: number;
}

export interface EmailEnrichmentPreset {
  id: number;
  clientId: number | null;
  name: string;
  description: string | null;
  /** Shared with every account, and only an admin may change it. */
  isSystem: boolean;
  isDefault: boolean;
  /**
   * Stage keys, in the order this preset runs them. Reordering is an edit to
   * the preset, so two presets over the same stages can run a different
   * pipeline.
   */
  stages: string[];
  /**
   * The branching flow, when the preset is drawn as one. The run then follows
   * it and `stages` lists the stages it uses. Null for a plain list preset.
   */
  flow: EmailFlow | null;
}

const readJson = async (res: Response, fallback: string) => {
  let json: any = null;

  try {
    json = await res.json();
  } catch {
    json = null;
  }

  if (!res.ok || json?.success === false) {
    throw new Error(json?.message || `${fallback} (${res.status}).`);
  }

  return json;
};

const postJson = async (url: string, body: unknown, fallback: string) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  return readJson(res, fallback);
};

/**
 * A preset as the panel uses it. Normalised rather than trusted: a row written
 * before a column existed answers without it, and `undefined` would read as
 * "not a system preset" only by luck.
 */
const toPreset = (raw: any): EmailEnrichmentPreset => ({
  id: Number(raw?.id ?? 0),
  clientId: raw?.clientId ?? null,
  name: raw?.name ?? "",
  description: raw?.description ?? null,
  isSystem: !!raw?.isSystem,
  isDefault: !!raw?.isDefault,
  stages: Array.isArray(raw?.stages) ? raw.stages : [],
  flow: raw?.flow && Array.isArray(raw.flow.nodes) ? (raw.flow as EmailFlow) : null,
});

/**
 * Every stage, its default order and its wording — served, not hard-coded, so
 * a stage added on the server shows up in the editor without a release here.
 */
export const fetchEmailStages = async (): Promise<EmailStage[]> => {
  const json = await readJson(
    await fetch(`${BASE}/stages`),
    "The search stages could not be loaded"
  );

  return Array.isArray(json?.stages)
    ? json.stages.map((raw: any) => ({
        key: raw?.key ?? "",
        number: Number(raw?.number ?? 0),
        label: raw?.label ?? "",
        description: raw?.description ?? "",
        // Normalised rather than trusted: a server that has not shipped the
        // stage kinds yet answers without them, and `undefined` would read as
        // "verifier" only by luck.
        kind: raw?.kind === "verifier" ? "verifier" : "finder",
        needsLinkedInUrl: !!raw?.needsLinkedInUrl,
        needsEmail: !!raw?.needsEmail,
      }))
    : [];
};

export const fetchEmailPresets = async (
  clientId: string | number
): Promise<EmailEnrichmentPreset[]> => {
  const json = await readJson(
    await fetch(`${BASE}/presets?clientId=${clientId}`),
    "The presets could not be loaded"
  );

  return Array.isArray(json?.presets) ? json.presets.map(toPreset) : [];
};

export const saveEmailPreset = async (
  clientId: string | number,
  preset: {
    id?: number;
    name: string;
    description?: string | null;
    isSystem?: boolean;
    isDefault?: boolean;
    stages: string[];
    /** Send a flow to save the preset as one; null saves it as a plain list. */
    flow?: EmailFlow | null;
    updatedBy?: string | null;
  }
): Promise<EmailEnrichmentPreset> => {
  const json = await postJson(
    `${BASE}/presets`,
    {
      ...preset,
      clientId: Number(clientId),
      id: preset.id ?? 0,
      description: preset.description ?? null,
      isSystem: !!preset.isSystem,
      isDefault: !!preset.isDefault,
      flow: preset.flow ?? null,
    },
    "The preset could not be saved"
  );

  return toPreset(json.preset);
};

export const setDefaultEmailPreset = async (
  clientId: string | number,
  presetId: number
): Promise<void> => {
  await postJson(
    `${BASE}/presets/set-default?clientId=${clientId}&presetId=${presetId}`,
    {},
    "The default could not be changed"
  );
};

export const deleteEmailPreset = async (
  clientId: string | number,
  presetId: number
): Promise<void> => {
  await postJson(
    `${BASE}/presets/delete/${presetId}?clientId=${clientId}`,
    {},
    "The preset could not be deleted"
  );
};
