import { useSyncExternalStore } from "react";

/**
 * How the grid shows what a cell used to say.
 *
 * Every accepted correction that was run with "Keep originals" leaves a
 * snapshot of the replaced value behind, and the API sends those back on the
 * contact row under an "Original …" heading. Left alone they become ordinary
 * columns, so a list with ten enriched fields grows ten more columns that say
 * nothing most of the time and push the ones being read off the screen.
 *
 * This is the one control over all of them. It is a display mode rather than
 * ten column toggles because the question a person is asking is never "show me
 * the original job title" on its own — it is "did this run change anything I
 * should look at?", which is asked of the whole grid at once and answered
 * fastest when the before and the after are in the same cell.
 *
 *  - under     the original sits struck through beneath the current value, and
 *              its own column leaves the grid. The default: a change reads as
 *              a change without costing a column.
 *  - separate  each original is a column of its own, immediately right of the
 *              column it belongs to. For reading a whole column of them, or
 *              for copying them out.
 *  - off       originals are not shown at all. The grid as it was before any
 *              run touched it.
 *
 * Held here rather than in a parent because the control and the grid are not
 * on the same branch of the tree: the picker is drawn by the checks strip,
 * which every surface passes to the grid through an opaque `actionBar` slot.
 * Threading state through would mean the same four props on ContactList,
 * ContactViews and anything added later. A store the two ends subscribe to
 * also gives the preference for free — it is a way of reading the list, not a
 * property of one list, so it should hold for the next one opened.
 */
export type OriginalsMode = "under" | "separate" | "off";

/** The heading the API gives a snapshot column: `ContactOriginalValues.LabelPrefix`. */
export const ORIGINAL_PREFIX = "Original ";

const STORAGE_KEY = "pk.originalsView";

const MODES: OriginalsMode[] = ["under", "separate", "off"];

export const ORIGINALS_MODE_OPTIONS: { value: OriginalsMode; label: string; help: string }[] = [
  {
    value: "under",
    label: "Under",
    help: "Show the replaced value struck through beneath the new one.",
  },
  {
    value: "separate",
    label: "Separate",
    help: "Give each original a column of its own, beside the column it belongs to.",
  },
  { value: "off", label: "Off", help: "Hide original values." },
];

const isMode = (value: unknown): value is OriginalsMode =>
  typeof value === "string" && MODES.includes(value as OriginalsMode);

const read = (): OriginalsMode => {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isMode(stored)) return stored;
  } catch {
    // Private browsing, or storage turned off. The default is no worse here.
  }
  return "under";
};

let mode: OriginalsMode = read();
const listeners = new Set<() => void>();

export const getOriginalsMode = (): OriginalsMode => mode;

export const setOriginalsMode = (next: OriginalsMode): void => {
  if (next === mode) return;
  mode = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // The mode still applies to this session; only the memory of it is lost.
  }
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The current mode, re-rendering the caller when the picker changes it. */
export const useOriginalsMode = (): OriginalsMode =>
  useSyncExternalStore(subscribe, getOriginalsMode, getOriginalsMode);

// ------------------------------------------------------------- one control

/**
 * How many Originals controls are on screen.
 *
 * The control belongs in the checks strip, beside the filters over the run
 * that produced the originals — but the strip can be closed, and a mode left
 * on Separate would then be holding columns open with nothing left to turn
 * them off. So the grid's own toolbar carries the control whenever the strip
 * is not showing one, and this is how the two ends find that out: they are on
 * different branches of the tree, with an opaque slot between them.
 *
 * The toolbar's copy registers nothing, or it would see itself, hide, and
 * reappear for ever.
 */
let pickers = 0;
const pickerListeners = new Set<() => void>();

const notifyPickers = () => pickerListeners.forEach((listener) => listener());

export const registerOriginalsPicker = (): (() => void) => {
  pickers += 1;
  notifyPickers();
  return () => {
    pickers -= 1;
    notifyPickers();
  };
};

const hasPicker = () => pickers > 0;

const subscribePickers = (listener: () => void): (() => void) => {
  pickerListeners.add(listener);
  return () => {
    pickerListeners.delete(listener);
  };
};

/** Whether something else on the page already offers the control. */
export const useHasOriginalsPicker = (): boolean =>
  useSyncExternalStore(subscribePickers, hasPicker, hasPicker);

// ----------------------------------------------------------- column matching

/** Case, spacing and punctuation all removed: `Company LinkedIn URL` → `companylinkedinurl`. */
const normalise = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * What the server calls each contact column, against the key the same column
 * arrives under on a row.
 *
 * Mirrors `DataEnhancementFields.Columns` on the API, which names the snapshot
 * columns: a snapshot of `full_name` is headed "Original Name", and of
 * `company_name` "Original Company". Neither is what the grid calls the
 * column it belongs to ("Full name", "Company name"), so matching on the
 * heading alone would leave both originals stranded in a column of their own
 * while the mode said to fold them away.
 *
 * A custom attribute needs no entry: its snapshot is headed with the
 * attribute's live name, which is also the key the grid gives its column.
 */
const SYSTEM_ORIGINAL_KEYS: Record<string, string> = {
  name: "full_name",
  firstname: "first_name",
  lastname: "last_name",
  jobtitle: "job_title",
  company: "company_name",
  email: "email",
  website: "website",
  linkedinurl: "linkedin_url",
  location: "country_or_address",
  companytelephone: "companyTelephone",
  companyindustry: "companyIndustry",
  companyemployeecount: "companyEmployeeCount",
  companylinkedinurl: "companyLinkedInURL",
};

/** A column the API generated from a kept original, rather than a real field. */
export const isOriginalColumnKey = (key: string): boolean =>
  key.startsWith(ORIGINAL_PREFIX) && key.length > ORIGINAL_PREFIX.length;

export interface OriginalColumnLinks {
  /** Original column key, by the key of the column it is a snapshot of. */
  originalByBase: Map<string, string>;
  /** The column each original belongs to, by the original's key. */
  baseByOriginal: Map<string, string>;
  /** Every original column, including those whose own column is not in the grid. */
  originalKeys: Set<string>;
}

/**
 * Pairs each "Original …" column with the column it is a snapshot of.
 *
 * An original whose column is not in the grid at all — an attribute since
 * deleted, say — is left unpaired. It keeps its own column in every mode but
 * Off, because folding it under a column that is not there would hide the only
 * copy of a value nothing else on the page shows.
 */
export const linkOriginalColumns = (
  columns: { key: string; label: string }[],
  columnNameMap?: Record<string, string>
): OriginalColumnLinks => {
  const byKey = new Map<string, string>();
  const byLabel = new Map<string, string>();
  const present = new Set<string>();

  columns.forEach((column) => {
    if (isOriginalColumnKey(column.key)) return;
    present.add(column.key);
    byKey.set(normalise(column.key), column.key);
    const label = columnNameMap?.[column.key] || column.label;
    if (label) byLabel.set(normalise(label), column.key);
  });

  const originalByBase = new Map<string, string>();
  const baseByOriginal = new Map<string, string>();
  const originalKeys = new Set<string>();

  columns.forEach((column) => {
    if (!isOriginalColumnKey(column.key)) return;
    originalKeys.add(column.key);

    const name = normalise(column.key.slice(ORIGINAL_PREFIX.length));
    const system = SYSTEM_ORIGINAL_KEYS[name];
    const base =
      (system && present.has(system) ? system : undefined) ??
      byKey.get(name) ??
      byLabel.get(name);

    // Two snapshots cannot share a column, but a stale heading could collide
    // with a live one; the first wins so the pairing is stable across renders.
    if (base && !originalByBase.has(base)) {
      originalByBase.set(base, column.key);
      baseByOriginal.set(column.key, base);
    }
  });

  return { originalByBase, baseByOriginal, originalKeys };
};
