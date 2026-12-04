/**
 * The email search's stage presets.
 *
 * Its own module, and its own controller behind it, because the email search
 * is also what the browser extension calls. The extension sends no stage list
 * and so keeps running all four stages exactly as it always has — nothing here
 * reaches it.
 */

import API_BASE_URL from "../config";

const BASE = `${API_BASE_URL}/api/EmailEnrichment`;

/** A stage of the search, as the server defines it. */
export interface EmailStage {
  /** Stored in presets and runs: stable, unlike the label. */
  key: string;
  /** 1-4, the order it runs in. */
  number: number;
  label: string;
  description: string;
}

export interface EmailEnrichmentPreset {
  id: number;
  clientId: number | null;
  name: string;
  description: string | null;
  /** Shared with every account, and only an admin may change it. */
  isSystem: boolean;
  isDefault: boolean;
  /** Stage keys, in run order. */
  stages: string[];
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
});

/** The four stages, their order and their wording — served, not hard-coded. */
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
