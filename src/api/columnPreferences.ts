import API_BASE_URL from "../config";

export interface ColumnPreferenceScope {
  scopeType: "list" | "segment" | "view";
  /** List -1 identifies All contacts. Other IDs must be positive. */
  scopeId: number;
}

export interface ColumnPreference {
  columnKey: string;
  label?: string | null;
  isVisible: boolean;
  sortOrder: number;
  customFieldId?: number | null;
  isCustomField?: boolean;
}

export interface ColumnSnapshot {
  key: string;
  label: string;
  visible: boolean;
  type?: string;
}

export interface ColumnPreferencesResponse {
  hasSavedLayout: boolean;
  columns: ColumnPreference[];
}

const BASE = `${API_BASE_URL}/api/Crm/column-preferences`;
export const columnLayoutCacheKey = (clientId: string | number, scope: ColumnPreferenceScope) =>
  `contactlist_column_layout_${clientId}_${scope.scopeType}_${scope.scopeId}`;

export const readCachedColumnLayout = (key: string): ColumnPreference[] | null => {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "null");
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};
const queryFor = (clientId: string | number, scope: ColumnPreferenceScope) =>
  new URLSearchParams({
    clientId: String(clientId),
    scopeType: scope.scopeType,
    scopeId: String(scope.scopeId),
  }).toString();

export const fetchColumnPreferences = async (
  clientId: string | number,
  scope: ColumnPreferenceScope
): Promise<ColumnPreferencesResponse> => {
  const res = await fetch(`${BASE}?${queryFor(clientId, scope)}`);
  if (!res.ok) throw new Error(`Failed to load column layout (${res.status})`);
  const json = await res.json();
  const columns: ColumnPreference[] = Array.isArray(json?.columns) ? json.columns : [];
  return { hasSavedLayout: !!json?.hasSavedLayout && columns.length > 0, columns };
};

export const saveColumnPreferences = async (
  clientId: string | number,
  columns: ColumnPreference[],
  scope: ColumnPreferenceScope
): Promise<void> => {
  const res = await fetch(BASE, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientId: Number(clientId),
      ...scope,
      columns: columns.map((c) => ({
        columnKey: c.columnKey,
        label: c.label ?? null,
        isVisible: c.isVisible,
        customFieldId: c.customFieldId ?? null,
      })),
    }),
  });
  if (!res.ok) throw new Error(`Failed to save column layout (${res.status})`);
};

export const getExportVisibleColumnKeys = async (
  clientId: string | number,
  scope: ColumnPreferenceScope,
  snapshot: ColumnSnapshot[],
  availableKeys: string[],
  defaultVisibleKeys?: string[]
): Promise<string[]> => {
  // Export keys normalise custom field names, while the grid keeps their original spelling.
  const exportKey = (key: string) => key.startsWith("custom_") && !availableKeys.includes(key)
    ? `custom_${key.slice(7).toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")}`
    : key;
  if (snapshot.length)
    return [...new Set(snapshot.filter((column) => column.visible).map((column) => exportKey(column.key)))];

  let columns: ColumnPreference[];
  try {
    ({ columns } = await fetchColumnPreferences(clientId, scope));
  } catch (error) {
    console.warn("Could not load the export column layout.", error);
    columns = readCachedColumnLayout(columnLayoutCacheKey(clientId, scope)) ?? [];
  }

  const configured = new Set(columns.map((column) => exportKey(column.columnKey)));
  const defaults = defaultVisibleKeys?.length
    ? defaultVisibleKeys
    : availableKeys.filter((key) => !/body|html|content|description|notes/i.test(key));
  return [
    ...new Set(columns.filter((column) => column.isVisible).map((column) => exportKey(column.columnKey))),
    ...defaults.map(exportKey).filter((key) => !configured.has(key)),
  ];
};

export const copyColumnsToView = async (
  clientId: string | number,
  viewId: number,
  sourceColumns: ColumnSnapshot[],
  customFieldIdByName: Record<string, number> = {}
): Promise<void> => {
  if (!sourceColumns.length) return;
  await saveColumnPreferences(clientId, sourceColumns.map((column, index) => ({
    columnKey: column.key,
    label: column.label,
    isVisible: column.visible,
    sortOrder: index,
    customFieldId: customFieldIdByName[column.key] ?? null,
  })), { scopeType: "view", scopeId: viewId });
};

export const resetColumnPreferences = async (
  clientId: string | number,
  scope: ColumnPreferenceScope
): Promise<void> => {
  const res = await fetch(`${BASE}/reset?${queryFor(clientId, scope)}`, { method: "POST" });
  if (!res.ok) throw new Error(`Failed to reset column layout (${res.status})`);
};
