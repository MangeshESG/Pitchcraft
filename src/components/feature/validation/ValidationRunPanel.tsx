import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CommonSidePanel from "../../common/CommonSidePanel";
import "./ValidationRunPanel.css";
import {
  ValidationCheckGlyph,
  VALIDATION_CHECK_LABELS,
} from "./validationColumns";
import { defaultButtonStyle, lessPriorityButtonStyle } from "../../../styles/buttonStyles";
import {
  CheckTypeInfo,
  ContactFitBrief,
  EnhancementField,
  EnrichmentPreset,
  ValidationCheckType,
  ValidationJob,
  creditsForContacts,
  creditNoteFor,
  deleteEnrichmentPreset,
  fetchBriefs,
  fetchCheckTypes,
  fetchEnhancementFields,
  fetchEnrichmentPresets,
  fetchJob,
  runValidation,
  saveEnrichmentPreset,
} from "../../../api/contactValidation";
import { DEFAULT_CHECK_BY_MODE, RunMode, modeForCheck } from "./checkGroups";

interface ValidationRunPanelProps {
  isOpen: boolean;
  isAdmin?: boolean;
  /**
   * Which half of the checks this panel offers. "validate" scores what is
   * already on the record; "enrich" goes and finds what is not. See
   * `checkGroups` for why they are two panels and not one.
   */
  mode?: RunMode;
  onClose: () => void;
  clientId: string | number;
  contactIds: number[];
  /** Fires when a run finishes so the caller can refresh its grid. */
  onCompleted?: (job: ValidationJob) => void;
  /**
   * Fires on every status change of the run this panel started, open or not,
   * so the caller can keep showing progress once the panel is closed.
   */
  onJobChange?: (job: ValidationJob | null) => void;
  onShowMessage?: (message: string, type: "success" | "error" | "info") => void;
}

/** How often a running job is polled. */
const POLL_MS = 3000;

/**
 * The ceiling the API enforces on one enhancement run. Repeated here so the
 * picker can stop a user at the limit rather than letting them choose thirty
 * columns and have the run refused.
 */
const MAX_ENHANCEMENT_FIELDS = 25;

/** The API truncates past this; the counter says so before it happens. */
const MAX_INSTRUCTION_LENGTH = 4000;

/**
 * A numbered step heading — "1 · What do you want to do?".
 *
 * The panel is wide enough that the eye no longer reads it as one column from
 * top to bottom, so each step says where it comes in the order rather than
 * relying on its position to say it.
 */
const sectionHeadingStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 13,
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: "#56625a",
};

/**
 * The two columns: the settings on the left, what the run will cover on the
 * right. `align-items: flex-start` so the divider and the right column are as
 * tall as their own content — the body is the only thing that scrolls.
 */
const columnsStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "stretch",
  gap: 28,
};

const leftColumnStyle: React.CSSProperties = {
  width: 360,
  flex: "none",
  display: "flex",
  flexDirection: "column",
  gap: 24,
};

const rightColumnStyle: React.CSSProperties = {
  flex: "1 1 auto",
  minWidth: 0,
  display: "flex",
  flexDirection: "column",
  gap: 18,
};

const dividerStyle: React.CSSProperties = {
  width: 1,
  flex: "none",
  background: "#e3e9e0",
};

/** Which part of the record a column belongs to. */
type FieldGroupKey = "contact" | "company" | "custom";

const FIELD_GROUP_TABS: { key: FieldGroupKey | "all"; label: string }[] = [
  { key: "all", label: "All" },
  { key: "contact", label: "Contact" },
  { key: "company", label: "Company" },
  { key: "custom", label: "Custom" },
];

/**
 * The price on a check's card, as a badge.
 *
 * Email discovery is the one check priced per contact, so it costs ten times
 * what the others do for the same selection — amber against the green of the
 * per-ten checks, which differ in lightness as well as hue so the two are
 * still apart for anyone who cannot separate the colours.
 */
const creditPillFor = (
  checkType: ValidationCheckType
): { text: string; bg: string; fg: string } =>
  checkType === "email_verification"
    ? { text: "1 credit per contact", bg: "#fff1e0", fg: "#8a4b00" }
    : { text: "1 credit per 10 contacts", bg: "#eef6ef", fg: "#2b6c2e" };

/**
 * Starts one Audience Assurance check over the selected contacts and follows
 * it to the end.
 *
 * The panel stays open while the run works. A hundred contacts with web search
 * takes minutes, and a user who has just spent credits needs to see the run
 * progressing — and what it actually cost — rather than a toast and silence.
 */
const ValidationRunPanel: React.FC<ValidationRunPanelProps> = ({
  isOpen,
  isAdmin = false,
  mode = "validate",
  onClose,
  clientId,
  contactIds,
  onCompleted,
  onJobChange,
  onShowMessage,
}) => {
  const [checkTypes, setCheckTypes] = useState<CheckTypeInfo[]>([]);
  const [briefs, setBriefs] = useState<ContactFitBrief[]>([]);
  const [checkType, setCheckType] = useState<ValidationCheckType>(
    DEFAULT_CHECK_BY_MODE[mode]
  );
  const [briefId, setBriefId] = useState<number | null>(null);
  /** The columns a Customisable Data Enhancement run can be pointed at. */
  const [enhancementFields, setEnhancementFields] = useState<EnhancementField[]>([]);
  const [selectedFields, setSelectedFields] = useState<string[]>([]);
  const [instructions, setInstructions] = useState("");

  /**
   * Keep a copy of every value this run replaces, under an "Original ..."
   * column in the contacts grid.
   *
   * On by default, and deliberately not remembered between runs: the default
   * is the safe answer, and a box that quietly stayed unticked from last month
   * would lose values without anyone choosing that today. Unticking it is a
   * decision about this run only.
   */
  const [preserveOriginals, setPreserveOriginals] = useState(true);
  const [fieldSearch, setFieldSearch] = useState("");
  /** Which group of columns the picker is showing: all, or one of the three. */
  const [fieldGroupFilter, setFieldGroupFilter] = useState<FieldGroupKey | "all">("all");
  const [isLoadingFields, setIsLoadingFields] = useState(false);
  /** The saved column-and-instruction combinations for this account. */
  const [presets, setPresets] = useState<EnrichmentPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<number | null>(null);
  const [isLoadingPresets, setIsLoadingPresets] = useState(false);
  const [isSavingPreset, setIsSavingPreset] = useState(false);
  /** Null while the name field is closed; a string once "Add preset" is clicked. */
  const [presetDraftName, setPresetDraftName] = useState<string | null>(null);
  const [presetDraftIsDefault, setPresetDraftIsDefault] = useState(false);
  /**
   * What the form held before "Add preset" cleared it, so Cancel puts it back.
   * Null whenever there is nothing to put back.
   */
  const [presetDraftRestore, setPresetDraftRestore] = useState<{
    fields: string[];
    instructions: string;
    presetId: number | null;
  } | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [job, setJob] = useState<ValidationJob | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A run outlives the panel being open and the grid being switched, so the
  // poll loop reads the callers' latest callbacks rather than the ones that
  // existed when the run was started.
  const onCompletedRef = useRef(onCompleted);
  const onShowMessageRef = useRef(onShowMessage);
  const modeRef = useRef(mode);
  useEffect(() => {
    onCompletedRef.current = onCompleted;
    onShowMessageRef.current = onShowMessage;
    modeRef.current = mode;
  });

  const credits = creditsForContacts(contactIds.length, checkType);
  const selected = checkTypes.find((c) => c.key === checkType);

  // ---------- Load the pickers ----------
  useEffect(() => {
    if (!isOpen || !clientId) return;

    let cancelled = false;

    (async () => {
      try {
        const [types, savedBriefs] = await Promise.all([
          fetchCheckTypes(),
          fetchBriefs(clientId),
        ]);

        if (cancelled) return;

        // Only this panel's half of the checks. The API answers with all five
        // — it has no idea the UI splits them — so the split is applied here
        // rather than asking for two endpoints that differ by a filter.
        const mine = types.filter((type) => modeForCheck(type.key) === mode);

        setCheckTypes(mine);
        // A check left selected from the other panel would otherwise stay in
        // state with no card on screen to show it, and the footer would start
        // a run the user cannot see they asked for.
        setCheckType((current) =>
          mine.some((type) => type.key === current)
            ? current
            : mine.find((type) => type.key === DEFAULT_CHECK_BY_MODE[mode])?.key ??
              mine[0]?.key ??
              current
        );
        setBriefs(savedBriefs);
        setBriefId(savedBriefs.find((b) => b.isDefault)?.id ?? savedBriefs[0]?.id ?? null);
      } catch (loadError: any) {
        if (!cancelled) setError(loadError?.message ?? "The panel could not be loaded.");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOpen, clientId, mode]);

  // ---------- The enhancement column list ----------
  //
  // Loaded when that check is chosen rather than with the panel, because it is
  // the only check that needs it and it is a per-client query.
  //
  // The in-flight request is tracked by id rather than by a cancellation flag
  // on each effect run, and the loading flag is deliberately not a dependency.
  // Both are the same bug: a flag set inside the effect that the effect also
  // watches re-runs it, the first run's cleanup then discards the reply it was
  // waiting for, and the re-run sees "already loading" and starts nothing —
  // leaving the picker reading "Loading columns…" forever. An id also survives
  // StrictMode's double invoke in development, where a cancellation flag
  // cancels the only request that was ever made.
  const fieldsRequestRef = useRef(0);

  useEffect(() => {
    if (!isOpen || !clientId) return;
    if (checkType !== "data_enhancement") return;

    const requestId = ++fieldsRequestRef.current;
    setIsLoadingFields(true);

    (async () => {
      try {
        const fields = await fetchEnhancementFields(clientId);

        // Only the newest request may write: an older one answering late must
        // not overwrite the columns of the client now on screen.
        if (fieldsRequestRef.current === requestId) setEnhancementFields(fields);
      } catch (loadError: any) {
        if (fieldsRequestRef.current === requestId) {
          setError(loadError?.message ?? "The column list could not be loaded.");
        }
      } finally {
        if (fieldsRequestRef.current === requestId) setIsLoadingFields(false);
      }
    })();
  }, [isOpen, clientId, checkType]);

  // ---------- The saved presets ----------
  //
  // Loaded beside the column list, for the same check and the same reason: a
  // preset is a list of column keys, and it is only meaningful next to the
  // picker those keys belong to.

  const presetsRequestRef = useRef(0);

  /**
   * What the form holds right now, for the effects that must not clobber it.
   * Read through a ref rather than listed as a dependency, so arriving
   * presets cannot re-run the fetch that produced them.
   */
  const selectionRef = useRef({ fields: selectedFields, instructions });
  useEffect(() => {
    selectionRef.current = { fields: selectedFields, instructions };
  });

  /** The default is applied once per opening, never twice over one session. */
  const appliedDefaultRef = useRef(false);
  useEffect(() => {
    if (!isOpen) appliedDefaultRef.current = false;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !clientId) return;
    if (checkType !== "data_enhancement") return;

    const requestId = ++presetsRequestRef.current;
    setIsLoadingPresets(true);

    (async () => {
      try {
        const saved = await fetchEnrichmentPresets(clientId);

        if (presetsRequestRef.current !== requestId) return;

        setPresets(saved);

        // The usual run, ready to start. Applied only over an untouched form:
        // a user who has already ticked three columns must not watch the
        // selection be replaced by a late reply.
        const fallback = saved.find((preset) => preset.isDefault);

        if (
          fallback &&
          !appliedDefaultRef.current &&
          selectionRef.current.fields.length === 0 &&
          !selectionRef.current.instructions.trim()
        ) {
          appliedDefaultRef.current = true;
          setSelectedFields(fallback.fields.slice(0, MAX_ENHANCEMENT_FIELDS));
          setInstructions((fallback.instructions ?? "").slice(0, MAX_INSTRUCTION_LENGTH));
          setActivePresetId(fallback.id);
        }
      } catch (loadError: any) {
        if (presetsRequestRef.current === requestId) {
          setError(loadError?.message ?? "The presets could not be loaded.");
        }
      } finally {
        if (presetsRequestRef.current === requestId) setIsLoadingPresets(false);
      }
    })();
  }, [isOpen, clientId, checkType]);

  const activePreset = useMemo(
    () => presets.find((preset) => preset.id === activePresetId) ?? null,
    [presets, activePresetId]
  );

  /**
   * Whether the form has moved away from the preset it was filled from.
   *
   * Order is not part of it: the same columns ticked in a different order is
   * the same run, and saying otherwise would offer "Update" to someone who
   * has changed nothing.
   */
  const isPresetDirty = useMemo(() => {
    if (!activePreset) return false;

    const saved = [...activePreset.fields].sort().join("|");
    const current = [...selectedFields].sort().join("|");

    return (
      saved !== current ||
      (activePreset.instructions ?? "").trim() !== instructions.trim()
    );
  }, [activePreset, selectedFields, instructions]);

  /** Fills the form from a preset. Nothing is run — that is still a click away. */
  const applyPreset = (preset: EnrichmentPreset) => {
    setActivePresetId(preset.id);
    setSelectedFields(preset.fields.slice(0, MAX_ENHANCEMENT_FIELDS));
    setInstructions((preset.instructions ?? "").slice(0, MAX_INSTRUCTION_LENGTH));
    setPresetDraftName(null);
    setPresetDraftIsDefault(false);
    setPresetDraftRestore(null);
  };

  /**
   * Opens the name field for a new preset on an empty form: a new preset is
   * built from nothing, so the columns and instruction of whatever was applied
   * before are cleared rather than inherited. What was cleared is kept, and
   * Cancel puts it back.
   */
  const beginPresetDraft = () => {
    setPresetDraftRestore({
      fields: selectedFields,
      instructions,
      presetId: activePresetId,
    });
    setActivePresetId(null);
    setSelectedFields([]);
    setInstructions("");
    setPresetDraftName("");
    setPresetDraftIsDefault(false);
  };

  /** Closes the name field and undoes the clearing that opening it did. */
  const closePresetDraft = () => {
    if (presetDraftRestore) {
      setSelectedFields(presetDraftRestore.fields);
      setInstructions(presetDraftRestore.instructions);
      setActivePresetId(presetDraftRestore.presetId);
      setPresetDraftRestore(null);
    }

    setPresetDraftName(null);
    setPresetDraftIsDefault(false);
  };

  /**
   * Stores what is on screen. With a preset passed, that preset is overwritten
   * under its own name; without one, the name in the draft field creates a new
   * one.
   */
  const storePreset = async (overwrite: EnrichmentPreset | null) => {
    const name = (overwrite?.name ?? presetDraftName ?? "").trim();
    if (!name || selectedFields.length === 0) return;

    setError(null);
    setIsSavingPreset(true);

    try {
      const saved = await saveEnrichmentPreset(clientId, {
        id: overwrite?.id,
        name,
        fields: selectedFields,
        instructions: instructions.trim() || null,
        isDefault: overwrite ? overwrite.isDefault : presetDraftIsDefault,
        updatedBy: String(clientId),
      });

      setPresets((current) => {
        const without = current.filter((preset) => preset.id !== saved.id);

        // The server clears the flag on whatever else held it, so this list
        // has to as well — otherwise two chips would wear the default mark.
        const rest = saved.isDefault
          ? without.map((preset) => ({ ...preset, isDefault: false }))
          : without;

        return [...rest, saved].sort(
          (a, b) =>
            Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name)
        );
      });

      setActivePresetId(saved.id);
      setPresetDraftName(null);
      setPresetDraftIsDefault(false);
      setPresetDraftRestore(null);
      onShowMessage?.(`Preset "${saved.name}" saved.`, "success");
    } catch (saveError: any) {
      setError(saveError?.message ?? "The preset could not be saved.");
    } finally {
      setIsSavingPreset(false);
    }
  };

  const removePreset = async (preset: EnrichmentPreset) => {
    const confirmed = window.confirm(
      `Delete the preset "${preset.name}"? The columns it filled in stay selected.`
    );

    if (!confirmed) return;

    setError(null);

    try {
      await deleteEnrichmentPreset(clientId, preset.id);
      setPresets((current) => current.filter((row) => row.id !== preset.id));
      setActivePresetId((current) => (current === preset.id ? null : current));
    } catch (deleteError: any) {
      setError(deleteError?.message ?? "The preset could not be deleted.");
    }
  };

  /**
   * The picker's rows, narrowed by whatever has been typed in the search.
   *
   * One flat list in the order the API sends, with no "Contact fields" /
   * "Custom attributes" headings over it: the headings were the only thing
   * between a user and the column they came for, they pushed the rows that
   * matched a search below the fold, and a row already says what it is — a
   * custom attribute carries its type in its own second line. Searching
   * covers the custom ones too, so nothing needs a group to be found.
   */
  const visibleFields = useMemo(() => {
    const needle = fieldSearch.trim().toLowerCase();
    if (!needle) return enhancementFields;

    return enhancementFields.filter(
      (field) =>
        field.label.toLowerCase().includes(needle) ||
        field.key.toLowerCase().includes(needle)
    );
  }, [enhancementFields, fieldSearch]);

  /**
   * The chosen columns, in the order they were ticked, ready to be shown as
   * chips above the picker.
   *
   * The picker scrolls and the ticks scatter through it, so without this the
   * only sign of what a run will actually cover is a count — and a user who
   * has scrolled past the top cannot see whether "Name" is still on. Falls
   * back to the key for a column whose definition has not arrived yet, so a
   * chip is never blank.
   */
  const selectedFieldChips = useMemo(
    () =>
      selectedFields.map((key) => ({
        key,
        label: enhancementFields.find((field) => field.key === key)?.label ?? key,
      })),
    [selectedFields, enhancementFields]
  );

  const toggleField = (key: string) => {
    setSelectedFields((current) =>
      current.includes(key)
        ? current.filter((selected) => selected !== key)
        : current.length >= MAX_ENHANCEMENT_FIELDS
          ? current
          : [...current, key]
    );
  };

  // Clear the previous result when the panel is reopened, so it never reads as
  // this opening's run. A run still in flight is deliberately kept: closing the
  // panel must not stop the polling, or the grid would never be refreshed and
  // the toolbar would have no progress to show.
  useEffect(() => {
    if (!isOpen) return;

    setError(null);
    setIsStarting(false);
    setJob((current) => (current && !current.isFinished ? current : null));
  }, [isOpen]);

  // Keep the caller's copy of the run in step with ours.
  useEffect(() => {
    onJobChange?.(job);
  }, [job, onJobChange]);

  // ---------- Follow a running job ----------
  const poll = useCallback(
    async (jobId: number) => {
      try {
        const latest = await fetchJob(clientId, jobId);
        setJob(latest);

        if (!latest.isFinished) {
          pollRef.current = setTimeout(() => poll(jobId), POLL_MS);
          return;
        }

        onCompletedRef.current?.(latest);

        if (latest.status === "failed") {
          onShowMessageRef.current?.(
            latest.errorMessage || "The run failed.",
            "error"
          );
        } else if (latest.status === "partial") {
          onShowMessageRef.current?.(
            `${latest.processedCount} of ${latest.contactCount} contacts were processed. ${latest.failedCount} could not be.`,
            "info"
          );
        } else {
          onShowMessageRef.current?.(
            `${latest.processedCount} contact${
              latest.processedCount === 1 ? "" : "s"
            } ${modeRef.current === "enrich" ? "enriched" : "validated"}.`,
            "success"
          );
        }
      } catch (pollError: any) {
        setError(pollError?.message ?? "The run status could not be read.");
      }
    },
    [clientId]
  );

  useEffect(() => {
    return () => {
      if (pollRef.current) clearTimeout(pollRef.current);
    };
  }, []);

  const start = async () => {
    setError(null);
    setIsStarting(true);

    try {
      const started = await runValidation({
        clientId,
        checkType,
        contactIds,
        briefId: selected?.requiresBrief ? briefId : null,
        // Sent only for the check that reads them, so a stale selection left
        // behind by switching checks cannot travel with a different run.
        fields: selected?.requiresFields ? selectedFields : undefined,
        instructions: selected?.requiresFields ? instructions.trim() || null : undefined,
        // Travels with the run rather than with the accept: the copy can only
        // be taken at the moment a value is replaced, which is a click the
        // user makes later, from the grid, where this panel is long closed.
        preserveOriginals: selected?.requiresFields ? preserveOriginals : undefined,
      });

      setJob(started);
      pollRef.current = setTimeout(() => poll(started.id), POLL_MS);
    } catch (startError: any) {
      // The server's refusals are written for the user — no brief chosen, not
      // enough credit — so they are shown as-is inside the panel rather than
      // flashed past in a toast.
      setError(
        startError?.message ??
          `The ${mode === "enrich" ? "enrichment" : "validation"} run could not be started.`
      );
    } finally {
      setIsStarting(false);
    }
  };

  const isRunning = !!job && !job.isFinished;
  const canStart =
    contactIds.length > 0 &&
    !isStarting &&
    !isRunning &&
    (!selected?.requiresBrief || !!briefId) &&
    // A run with no columns has nothing to ask for, and the API refuses it -
    // so the button says so before the click rather than after it.
    (!selected?.requiresFields || selectedFields.length > 0);

  const progress = useMemo(() => {
    if (!job || job.contactCount === 0) return 0;
    return Math.round((job.processedCount / job.contactCount) * 100);
  }, [job]);


  const contactCount = contactIds.length;
  const plural = contactCount === 1 ? "" : "s";
  const needsFields = !!selected?.requiresFields;
  const noFieldsYet = needsFields && selectedFields.length === 0;

  // ---------- The picker, in groups ----------
  //
  // At 520px the column list could only be one flat scroll. The wide panel
  // puts it in its own column beside the settings, which is room enough to
  // sort the rows the way a user thinks of them — the person, their employer,
  // your own attributes — and to tab straight to one of the three.
  const fieldGroups = useMemo(() => {
    const defs: { key: FieldGroupKey; title: string; note: string }[] = [
      { key: "contact", title: "Contact", note: "About the person" },
      { key: "company", title: "Company", note: "About their employer" },
      { key: "custom", title: "Custom attributes", note: "Your own fields" },
    ];

    return defs
      .filter((def) => fieldGroupFilter === "all" || fieldGroupFilter === def.key)
      .map((def) => ({
        ...def,
        items: visibleFields.filter((field) =>
          field.isCustom
            ? def.key === "custom"
            : field.key.startsWith("company") || field.key === "website"
              ? def.key === "company"
              : def.key === "contact"
        ),
      }))
      .filter((group) => group.items.length > 0);
  }, [visibleFields, fieldGroupFilter]);

  /**
   * Only the tabs that have something behind them. A client with no custom
   * attributes should not be offered a "Custom" tab that leads to an empty
   * list — and because the tabs that are not offered cannot be clicked, the
   * filter can never be left pointing at a group that is not there.
   */
  const groupTabs = useMemo(
    () =>
      FIELD_GROUP_TABS.filter(
        (tab) =>
          tab.key === "all" ||
          enhancementFields.some((field) =>
            field.isCustom
              ? tab.key === "custom"
              : field.key.startsWith("company") || field.key === "website"
                ? tab.key === "company"
                : tab.key === "contact"
          )
      ),
    [enhancementFields]
  );

  const renderCheckCard = (type: CheckTypeInfo) => {
    const isSelected = type.key === checkType;
    const pill = creditPillFor(type.key);

    return (
      <label
        key={type.key}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 10,
          height: "100%",
          boxSizing: "border-box",
          // A point less padding under the thicker selected border, so the
          // card does not grow by a pixel as it is picked.
          padding: isSelected ? 15 : 16,
          borderRadius: 12,
          border: `${isSelected ? 2 : 1}px solid ${isSelected ? "#4caf50" : "#dfe6dc"}`,
          background: isSelected ? "#f1f8ee" : "#fff",
          cursor: isRunning ? "not-allowed" : "pointer",
          opacity: isRunning ? 0.6 : 1,
        }}
      >
        {/* Mark, name and radio on one line: the mark is the picture of the
            name beside it, and the same glyph heads this check's column in
            the grid, so the card teaches the heading. */}
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span
            aria-hidden="true"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 36,
              height: 36,
              flexShrink: 0,
              borderRadius: 8,
              background: "#eef6ea",
            }}
          >
            <ValidationCheckGlyph checkType={type.key} size={20} />
          </span>

          <span
            style={{
              flex: "1 1 auto",
              minWidth: 0,
              fontSize: 15,
              fontWeight: 600,
              color: "#1f2a1f",
              lineHeight: 1.35,
            }}
          >
            {VALIDATION_CHECK_LABELS[type.key] || type.label}
          </span>

          {/* A real radio, so the keyboard and screen readers see one choice
              out of a set rather than a row of buttons. */}
          <input
            type="radio"
            name={`validation-check-${mode}`}
            checked={isSelected}
            disabled={isRunning}
            onChange={() => setCheckType(type.key)}
            style={{ width: 18, height: 18, margin: 0, flexShrink: 0, accentColor: "#2e7d32" }}
          />
        </div>

        <span style={{ fontSize: 13, color: "#56625a", lineHeight: 1.5 }}>
          {type.key === "email_verification"
            ? type.description
                .replace(/Prospeo/gi, "Stage 1")
                .replace(/(?:an? AI )?web search/gi, "Stage 2")
                .replace(/Hunter/gi, "Stage 3")
            : type.description}
        </span>

        <span
          style={{
            alignSelf: "flex-start",
            padding: "3px 10px",
            borderRadius: 999,
            background: pill.bg,
            color: pill.fg,
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          {pill.text}
        </span>
      </label>
    );
  };

  const renderFieldTile = (field: EnhancementField) => {
    const isSelected = selectedFields.includes(field.key);
    // At the ceiling the unselected tiles go quiet rather than disappearing,
    // so the limit explains itself instead of the list seeming to break.
    const isBlocked = !isSelected && selectedFields.length >= MAX_ENHANCEMENT_FIELDS;

    return (
      <label
        key={field.key}
        title={field.description || undefined}
        style={{
          display: "flex",
          alignItems: "flex-start",
          gap: 10,
          padding: isSelected ? 11 : 12,
          borderRadius: 10,
          border: `${isSelected ? 2 : 1}px solid ${isSelected ? "#4caf50" : "#dfe6dc"}`,
          background: isSelected ? "#f1f8ee" : "#fff",
          cursor: isRunning || isBlocked ? "not-allowed" : "pointer",
          opacity: isBlocked ? 0.45 : 1,
        }}
      >
        <input
          type="checkbox"
          checked={isSelected}
          disabled={isRunning || isBlocked}
          onChange={() => toggleField(field.key)}
          style={{ width: 18, height: 18, margin: "2px 0 0", flexShrink: 0, accentColor: "#2e7d32" }}
        />

        <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: "#1f2a1f" }}>{field.label}</span>

          {(field.description || field.isCustom) && (
            <span style={{ fontSize: 12, lineHeight: 1.45, color: "#56625a" }}>
              {field.description ||
                (field.options && field.options.length > 0
                  ? `One of: ${field.options.join(", ")}`
                  : `Custom attribute (${field.fieldType || "text"})`)}
            </span>
          )}
        </span>
      </label>
    );
  };

  /** The quiet note that explains a run, used in both columns. */
  const renderNote = (children: React.ReactNode, tone: "plain" | "warn" = "plain") => (
    <div
      style={{
        display: "flex",
        gap: 10,
        padding: 14,
        borderRadius: 10,
        background: tone === "warn" ? "#fff8ec" : "#f6f8f5",
        border: `1px solid ${tone === "warn" ? "#f3dfbd" : "#e3e9e0"}`,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          display: "inline-flex",
          flexShrink: 0,
          marginTop: 1,
          color: tone === "warn" ? "#9a4b00" : "#56625a",
        }}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5M12 8h.01" />
        </svg>
      </span>

      <p
        style={{
          margin: 0,
          fontSize: 12.5,
          lineHeight: 1.55,
          color: tone === "warn" ? "#5c3a10" : "#3d473f",
        }}
      >
        {children}
      </p>
    </div>
  );

  /** The run, once one has been started. Lives in the right-hand column. */
  const renderProgress = () =>
    job ? (
      <div
        style={{
          padding: "14px 16px",
          borderRadius: 10,
          border: "1px solid #dfe6dc",
          background: "#fff",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 8,
            fontSize: 13,
            fontWeight: 600,
            color: "#1f2a1f",
          }}
        >
          <span>
            {job.status === "queued" && "Waiting to start…"}
            {job.status === "running" && (mode === "enrich" ? "Enriching…" : "Validating…")}
            {job.status === "completed" && "Finished"}
            {job.status === "partial" && "Finished with gaps"}
            {job.status === "failed" && "Failed"}
          </span>
          <span style={{ color: "#56625a", fontWeight: 500 }}>
            {job.processedCount} / {job.contactCount}
          </span>
        </div>

        <div
          style={{
            height: 6,
            borderRadius: 999,
            background: "#eef0f3",
            overflow: "hidden",
            marginBottom: 12,
          }}
        >
          <div
            style={{
              height: "100%",
              width: `${progress}%`,
              background: job.status === "failed" ? "#ef4444" : "#2e7d32",
              transition: "width 0.4s ease",
            }}
          />
        </div>

        {job.errorMessage && (
          <div style={{ fontSize: 12.5, color: "#b42318", marginBottom: 10, lineHeight: 1.5 }}>
            {job.errorMessage}
          </div>
        )}

        {/* The real numbers behind the run. Web searches get their own line
            because they, not the contact count, are what drives the bill. */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr auto",
            gap: "6px 16px",
            fontSize: 12.5,
            color: "#56625a",
          }}
        >
          <span>Web searches</span>
          <span style={{ textAlign: "right", color: "#1f2a1f" }}>{job.webSearchCalls}</span>

          {isAdmin && (
            <>
              <span>Tokens</span>
              <span style={{ textAlign: "right", color: "#1f2a1f" }}>
                {job.totalTokens.toLocaleString()}
              </span>

              <span>Estimated cost</span>
              <span style={{ textAlign: "right", color: "#1f2a1f" }}>
                ${job.calculatedCost.toFixed(4)}
              </span>
            </>
          )}

          <span>Credits charged</span>
          <span style={{ textAlign: "right", color: "#1f2a1f" }}>{job.creditsCharged}</span>
        </div>
      </div>
    ) : null;

  /** The "2 · …" heading over the validate panel's settings column. */
  const validateConfigTitle =
    checkType === "contact_fit"
      ? "Choose a brief"
      : checkType === "data_integrity"
        ? "What gets checked"
        : "How it works";

  /** Which columns of the record a check reads, as chips. */
  const renderFieldsUsed = (fields: string[]) => (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        padding: 14,
        borderRadius: 10,
        background: "#f6f8f5",
        border: "1px solid #e3e9e0",
      }}
    >
      <span style={{ fontSize: 13, fontWeight: 600, color: "#1f2a1f" }}>Uses these fields</span>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {fields.map((field) => (
          <span
            key={field}
            style={{
              fontSize: 12,
              color: "#3d473f",
              background: "#fff",
              border: "1px solid #dfe6dc",
              borderRadius: 999,
              padding: "3px 10px",
            }}
          >
            {field}
          </span>
        ))}
      </div>
    </div>
  );

  /**
   * The validate panel's left column: what this particular check needs from
   * the user, or — where it needs nothing — what it is about to look at.
   */
  const renderValidateConfig = () => {
    // Keyed off the check itself rather than off `selected`, which is null
    // for the moment before the check list arrives — long enough to show the
    // wrong check's settings under the right check's heading.
    if (checkType === "contact_fit") {
      return (
        <>
          {briefs.length === 0 ? (
            <div
              style={{
                padding: "12px 14px",
                borderRadius: 10,
                border: "1px solid #fde68a",
                background: "#fefce8",
                fontSize: 13,
                color: "#a16207",
                lineHeight: 1.5,
              }}
            >
              No briefs saved yet. Target Audience Match scores contacts against a brief, so
              write one under Settings &gt; General &gt; Verification first.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <label
                htmlFor="validation-brief"
                style={{ fontSize: 14, fontWeight: 600, color: "#1f2a1f" }}
              >
                Targeting brief <span style={{ color: "#b42318" }}>*</span>
              </label>

              <select
                id="validation-brief"
                value={briefId ?? ""}
                onChange={(e) => setBriefId(Number(e.target.value))}
                disabled={isRunning}
                style={{
                  width: "100%",
                  height: 44,
                  padding: "0 12px",
                  borderRadius: 10,
                  border: "1px solid #cfd9cb",
                  fontSize: 14,
                  fontFamily: "inherit",
                  color: "#1f2a1f",
                  background: "#fff",
                  boxSizing: "border-box",
                }}
              >
                {briefs.map((brief) => (
                  <option key={brief.id} value={brief.id}>
                    {brief.name}
                    {brief.isDefault ? " (default)" : ""}
                  </option>
                ))}
              </select>

              <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: "#56625a" }}>
                Each contact is scored on whether this company, and this job title, is
                someone you want in the audience. Briefs are written under Settings &gt;
                General &gt; Verification.
              </p>
            </div>
          )}

          {renderFieldsUsed(["Company", "Job title"])}
        </>
      );
    }

    if (checkType === "data_integrity") {
      // What "complete, clean and logically consistent" comes down to on a
      // record. Duplicates are the one item not left to the model: they are
      // an exact comparison across the whole selection, made in code.
      const items = [
        "Fields that are missing",
        "Generic or malformed email addresses",
        "Contaminated names and job titles",
        "Website and email domains that disagree",
        "Duplicate records in this selection",
      ];

      return (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            border: "1px solid #dfe6dc",
            borderRadius: 10,
            overflow: "hidden",
          }}
        >
          {items.map((item, index) => (
            <div
              key={item}
              style={{
                display: "flex",
                gap: 10,
                alignItems: "flex-start",
                padding: "12px 14px",
                borderTop: index === 0 ? "none" : "1px solid #eef1ec",
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#2e7d32"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                style={{ flexShrink: 0, marginTop: 2 }}
              >
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>

              <span style={{ fontSize: 13, lineHeight: 1.5, color: "#1f2a1f" }}>{item}</span>
            </div>
          ))}
        </div>
      );
    }

    return (
      <>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: "#1f2a1f" }}>
          Looks for current public evidence that each person still works at the company on
          their record, in that role.
        </p>

        {renderFieldsUsed(["Full name", "Company", "Job title"])}
      </>
    );
  };

  /** The validate panel's right column: what the run leaves behind. */
  const renderValidateContext = () => (
    <>
      <h2 style={sectionHeadingStyle}>What this check writes</h2>

      {renderNote(
        <>
          Each contact is given a score in the{" "}
          {VALIDATION_CHECK_LABELS[checkType] || selected?.label || "check"} column of the
          grid, with the reasoning behind it on the cell. Running the check again replaces
          the scores it wrote before.
        </>
      )}

      {checkType === "data_integrity" &&
        renderNote(
          "Checks the record only. It never uses web search, so it is the fast one — and nothing about these contacts is looked up outside your data."
        )}

      {checkType === "contact_fit" &&
        renderNote(
          "A low score here is about fit, not about the record being wrong — it means this company, or this job title, is not who the brief asks for.",
          "warn"
        )}

      {checkType === "live_contact" &&
        renderNote(
          "A low score means the person may have moved on. Run Enrich afterwards to find where they work now.",
          "warn"
        )}

      {(checkType === "contact_fit" || checkType === "live_contact") &&
        renderNote(
          "This check has to look: an answer that arrives without a single web search is failed rather than reported, so the score always stands on current public evidence."
        )}
    </>
  );

  return (
    <CommonSidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={mode === "enrich" ? "Enrich contacts" : "Validate contacts"}
      subtitle={
        mode === "enrich"
          ? `Choose what to do for the ${contactCount} selected contact${plural}.`
          : `Choose a check to run over the ${contactCount} selected contact${plural}.`
      }
      icon={
        mode === "enrich" ? (
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#2e7d32"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
            <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
          </svg>
        ) : (
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#2e7d32"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z" />
            <path d="M8.5 12l2.5 2.5 4.5-5" />
          </svg>
        )
      }
      // Twice the old 520: the settings and the column picker now stand side
      // by side instead of one below the other, so neither has to be scrolled
      // past to reach the other.
      width="min(1040px, 100vw)"
      bodyPadding="24px 28px"
      footerContent={
        // The cost lives beside the button that spends it, so the figure is
        // still on screen after the column list has been scrolled past.
        <>
          <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            <span style={{ fontWeight: 700, color: "#1f2a1f", fontSize: 15 }}>
              {contactCount} contact{plural} · {credits} credit
              {credits === 1 ? "" : "s"}
            </span>
            <span style={{ color: "#56625a", fontSize: 12, lineHeight: 1.45 }}>
              {creditNoteFor(checkType)}
            </span>
          </div>

          <div style={{ display: "flex", gap: 10, flexShrink: 0 }}>
            <button
              onClick={onClose}
              className="button secondary"
              style={{ ...lessPriorityButtonStyle, height: 46, padding: "0 22px" }}
            >
              {job?.isFinished ? "Close" : "Cancel"}
            </button>

            <button
              className="button primary"
              onClick={start}
              disabled={!canStart}
              style={{
                ...defaultButtonStyle,
                height: 46,
                padding: "0 22px",
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                cursor: canStart ? "pointer" : "not-allowed",
                opacity: canStart ? 1 : 0.5,
              }}
            >
              {mode === "enrich" && (
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7-4.7-1.8 4.7-1.8z"
                  />
                </svg>
              )}
              {isStarting
                ? "Starting…"
                : isRunning
                  ? "Running…"
                  : job?.isFinished
                    ? "Run again"
                    : noFieldsYet
                      ? "Pick at least one column"
                      : `${mode === "enrich" ? "Enrich" : "Validate"} ${contactCount} contact${plural}`}
            </button>
          </div>
        </>
      }
    >
      {error && (
        <div
          style={{
            marginBottom: 20,
            padding: "10px 14px",
            borderRadius: 8,
            border: "1px solid #fecaca",
            background: "#fef2f2",
            color: "#b91c1c",
            fontSize: 13,
            lineHeight: 1.5,
          }}
        >
          {error}
        </div>
      )}

      {mode === "validate" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          {/* The three checks across the top. At this width they fit side by
              side, and which one is picked is what everything below answers
              to — so it reads as the question before the settings, not as a
              column beside them. */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h2 style={sectionHeadingStyle}>1 · Check</h2>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(min(260px, 100%), 1fr))",
                gap: 12,
              }}
            >
              {checkTypes.map(renderCheckCard)}
            </div>
          </div>

          <div className="validation-run-panel-columns" style={columnsStyle}>
            <div
              className="validation-run-panel-left"
              style={{ ...leftColumnStyle, width: 400, gap: 12 }}
            >
              <h2 style={sectionHeadingStyle}>2 · {validateConfigTitle}</h2>

              {renderValidateConfig()}
            </div>

            <div className="validation-run-panel-divider" style={dividerStyle} />

            <div className="validation-run-panel-right" style={rightColumnStyle}>
              {renderValidateContext()}

              {renderProgress()}
            </div>
          </div>
        </div>
      ) : !needsFields ? (
        // Email Verification has nothing to configure, so there is no second
        // column to stand beside the choice: the cards take the width, and
        // the run follows underneath.
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h2 style={sectionHeadingStyle}>1 · What do you want to do?</h2>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(min(320px, 100%), 1fr))",
                gap: 12,
              }}
            >
              {checkTypes.map(renderCheckCard)}
            </div>
          </div>

          {renderNote(
            "Results update the Email Validity score in the grid. No other column is touched."
          )}

          {renderProgress()}
        </div>
      ) : (
      <div className="validation-run-panel-columns" style={columnsStyle}>
        {/* ================= Left: what to run, and how ================= */}
        <div className="validation-run-panel-left" style={leftColumnStyle}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h2 style={sectionHeadingStyle}>1 · What do you want to do?</h2>

            <div style={{ display: "grid", gap: 10, gridTemplateColumns: "1fr" }}>
              {checkTypes.map(renderCheckCard)}
            </div>
          </div>

          {/* ---------- Presets, the shortest route to a run ---------- */}
          {needsFields && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <h2 style={sectionHeadingStyle}>2 · Preset</h2>

                {presetDraftName === null && (
                  <button
                    type="button"
                    onClick={beginPresetDraft}
                    // Always offered, even with nothing ticked: it is the only
                    // route to a first preset, and a button that is dead until
                    // you have already done the work reads as "you cannot make
                    // one". What is still missing is said in the row it opens.
                    disabled={isRunning}
                    title="Start a new preset on an empty form"
                    style={{
                      padding: 0,
                      border: 0,
                      background: "transparent",
                      fontFamily: "inherit",
                      fontSize: 13,
                      fontWeight: 600,
                      color: "#2e7d32",
                      cursor: isRunning ? "not-allowed" : "pointer",
                      opacity: isRunning ? 0.45 : 1,
                    }}
                  >
                    + Add preset
                  </button>
                )}
              </div>

              {isLoadingPresets && presets.length === 0 ? (
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid #e3e9e0",
                    background: "#f6f8f5",
                    fontSize: 12.5,
                    color: "#56625a",
                  }}
                >
                  Loading presets…
                </div>
              ) : presets.length === 0 ? (
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid #e3e9e0",
                    background: "#f6f8f5",
                    fontSize: 12,
                    color: "#56625a",
                    lineHeight: 1.5,
                  }}
                >
                  No presets yet. Pick the columns and write the instruction you use every
                  time, then save them here — they will be waiting the next time you open
                  this panel.
                </div>
              ) : (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {presets.map((preset) => {
                    const isActive = preset.id === activePresetId;

                    return (
                      <span
                        key={preset.id}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          borderRadius: 999,
                          border: `1px solid ${isActive ? "#4caf50" : "#dfe6dc"}`,
                          background: isActive ? "#f1f8ee" : "#fff",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => applyPreset(preset)}
                          disabled={isRunning}
                          title={
                            preset.instructions
                              ? `${preset.fields.length} columns · ${preset.instructions}`
                              : `${preset.fields.length} columns`
                          }
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 7,
                            padding: "6px 4px 6px 13px",
                            border: 0,
                            borderRadius: "999px 0 0 999px",
                            background: "transparent",
                            fontFamily: "inherit",
                            fontSize: 13,
                            fontWeight: isActive ? 600 : 500,
                            color: isActive ? "#1b5e20" : "#1f2a1f",
                            lineHeight: 1.4,
                            cursor: isRunning ? "not-allowed" : "pointer",
                          }}
                        >
                          {preset.isDefault && (
                            <svg
                              width="12"
                              height="12"
                              viewBox="0 0 24 24"
                              fill="#2e7d32"
                              aria-label="Applied by default"
                            >
                              <path d="M12 2.5l2.9 6.1 6.6.9-4.8 4.7 1.2 6.6L12 17.7 6.1 20.8l1.2-6.6L2.5 9.5l6.6-.9z" />
                            </svg>
                          )}

                          {preset.name}

                          <span style={{ color: "#56625a", fontWeight: 400 }}>
                            {preset.fields.length}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => removePreset(preset)}
                          disabled={isRunning}
                          aria-label={`Delete ${preset.name}`}
                          title={`Delete ${preset.name}`}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: 24,
                            height: 24,
                            marginRight: 4,
                            padding: 0,
                            borderRadius: "50%",
                            border: 0,
                            background: "transparent",
                            color: "#56625a",
                            cursor: isRunning ? "not-allowed" : "pointer",
                          }}
                        >
                          <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true">
                            <path
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.6"
                              strokeLinecap="round"
                              d="m6 6 12 12M18 6 6 18"
                            />
                          </svg>
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}

              {/* Naming a new preset. Inline rather than a dialog — what is
                  being saved is the form behind it, which a dialog would hide. */}
              {presetDraftName !== null && (
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 8,
                    padding: "10px 11px",
                    borderRadius: 10,
                    border: "1px solid #dceadd",
                    background: "#f1f8ee",
                  }}
                >
                  <input
                    value={presetDraftName}
                    onChange={(e) => setPresetDraftName(e.target.value.slice(0, 200))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void storePreset(null);
                      }
                      if (e.key === "Escape") closePresetDraft();
                    }}
                    autoFocus
                    placeholder="Name this preset, e.g. Weekly firmographics"
                    aria-label="Preset name"
                    style={{
                      flex: "1 1 190px",
                      minWidth: 0,
                      padding: "8px 11px",
                      borderRadius: 8,
                      border: "1px solid #bcdcbe",
                      fontSize: 13,
                      fontFamily: "inherit",
                      background: "#fff",
                      boxSizing: "border-box",
                    }}
                  />

                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 12.5,
                      color: "#3d473f",
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={presetDraftIsDefault}
                      onChange={(e) => setPresetDraftIsDefault(e.target.checked)}
                      style={{ margin: 0, accentColor: "#2e7d32" }}
                    />
                    Use by default
                  </label>

                  <button
                    type="button"
                    onClick={() => void storePreset(null)}
                    disabled={
                      isSavingPreset || !presetDraftName.trim() || selectedFields.length === 0
                    }
                    style={{
                      ...defaultButtonStyle,
                      padding: "7px 14px",
                      fontSize: 12.5,
                      cursor:
                        isSavingPreset ||
                        !presetDraftName.trim() ||
                        selectedFields.length === 0
                          ? "not-allowed"
                          : "pointer",
                      opacity:
                        isSavingPreset ||
                        !presetDraftName.trim() ||
                        selectedFields.length === 0
                          ? 0.5
                          : 1,
                    }}
                  >
                    {isSavingPreset ? "Saving…" : "Save"}
                  </button>

                  <button
                    type="button"
                    onClick={closePresetDraft}
                    style={{ ...lessPriorityButtonStyle, padding: "7px 14px", fontSize: 12.5 }}
                  >
                    Cancel
                  </button>

                  {/* A preset is the columns plus the instruction, so an empty
                      one would save nothing. Said here, where the Save button
                      that is waiting on it can be seen. */}
                  {selectedFields.length === 0 && (
                    <span
                      style={{
                        flexBasis: "100%",
                        fontSize: 12,
                        lineHeight: 1.5,
                        color: "#8a5a00",
                      }}
                    >
                      Tick the columns this preset should run, then save — the instruction
                      you write is saved with them.
                    </span>
                  )}
                </div>
              )}

              {/* The applied preset no longer matches the form. Said plainly,
                  with both ways out, rather than silently saving over it. */}
              {activePreset && isPresetDirty && presetDraftName === null && (
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 10,
                    fontSize: 12,
                    color: "#56625a",
                  }}
                >
                  <span style={{ flex: "1 1 160px", lineHeight: 1.5 }}>
                    “{activePreset.name}” has been changed.
                  </span>

                  <button
                    type="button"
                    onClick={() => void storePreset(activePreset)}
                    disabled={isSavingPreset || isRunning || selectedFields.length === 0}
                    style={{
                      padding: 0,
                      border: 0,
                      background: "transparent",
                      fontFamily: "inherit",
                      fontSize: 12.5,
                      fontWeight: 600,
                      color: "#2e7d32",
                      cursor: isSavingPreset || isRunning ? "not-allowed" : "pointer",
                    }}
                  >
                    {isSavingPreset ? "Saving…" : "Update preset"}
                  </button>

                  <button
                    type="button"
                    onClick={() => applyPreset(activePreset)}
                    disabled={isRunning}
                    style={{
                      padding: 0,
                      border: 0,
                      background: "transparent",
                      fontFamily: "inherit",
                      fontSize: 12.5,
                      fontWeight: 600,
                      color: "#56625a",
                      cursor: isRunning ? "not-allowed" : "pointer",
                    }}
                  >
                    Undo changes
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ---------- The user's own instruction ---------- */}
          {needsFields && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <label htmlFor="enrich-instructions" style={sectionHeadingStyle}>
                  3 · Instructions{" "}
                  <span style={{ textTransform: "none", letterSpacing: 0, fontWeight: 400 }}>
                    optional
                  </span>
                </label>

                <span style={{ fontSize: 12, color: "#56625a" }}>
                  {instructions.length} / {MAX_INSTRUCTION_LENGTH}
                </span>
              </div>

              <textarea
                id="enrich-instructions"
                value={instructions}
                onChange={(e) =>
                  setInstructions(e.target.value.slice(0, MAX_INSTRUCTION_LENGTH))
                }
                disabled={isRunning}
                rows={9}
                placeholder={
                  "e.g. Use the company's own website as the source wherever you can. " +
                  "For industry, use one or two words. Leave a column alone if you cannot " +
                  "find solid evidence for it."
                }
                style={{
                  width: "100%",
                  padding: "12px 14px",
                  borderRadius: 10,
                  border: "1px solid #cfd9cb",
                  fontSize: 13,
                  lineHeight: 1.6,
                  fontFamily: "inherit",
                  color: "#1f2a1f",
                  boxSizing: "border-box",
                  resize: "vertical",
                }}
              />

              <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: "#56625a" }}>
                Tell the AI how to research, in your own words. It applies to every column
                you pick.
              </p>
            </div>
          )}

          {/* ---------- Keep the values this run replaces ---------- */}
          {needsFields && (
            <label
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 10,
                padding: preserveOriginals ? 11 : 12,
                borderRadius: 10,
                border: `${preserveOriginals ? 2 : 1}px solid ${
                  preserveOriginals ? "#4caf50" : "#dfe6dc"
                }`,
                background: preserveOriginals ? "#f1f8ee" : "#fff",
                cursor: isRunning ? "not-allowed" : "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={preserveOriginals}
                disabled={isRunning}
                onChange={(e) => setPreserveOriginals(e.target.checked)}
                style={{
                  width: 18,
                  height: 18,
                  margin: "2px 0 0",
                  flexShrink: 0,
                  accentColor: "#2e7d32",
                }}
              />

              <span style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                <span style={{ fontSize: 14, fontWeight: 600, color: "#1f2a1f" }}>
                  Keep the original values
                </span>

                <span style={{ fontSize: 12, lineHeight: 1.5, color: "#56625a" }}>
                  When you accept a correction, what the column held before is kept in an
                  “Original …” column — tick it on in the grid’s Columns panel to see them.
                  A column enriched before keeps the copy it already has, so the oldest
                  value is never lost.
                </span>
              </span>
            </label>
          )}

        </div>

        <div className="validation-run-panel-divider" style={dividerStyle} />

        {/* ================= Right: what the run covers ================= */}
        <div className="validation-run-panel-right" style={rightColumnStyle}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
              }}
            >
              <h2 style={sectionHeadingStyle}>4 · Columns to fill or check</h2>

              <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 13 }}>
                <span style={{ color: "#56625a" }}>{selectedFields.length} selected</span>

                {selectedFields.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedFields([])}
                    disabled={isRunning}
                    style={{
                      padding: 0,
                      border: 0,
                      background: "transparent",
                      fontFamily: "inherit",
                      fontSize: 13,
                      fontWeight: 600,
                      color: "#2e7d32",
                      cursor: isRunning ? "not-allowed" : "pointer",
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {/* What is on, at a glance — and a way to take one back off
                without hunting for its tile in the list. */}
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 8,
                minHeight: 36,
                padding: 10,
                borderRadius: 10,
                border: "1px solid #d5e8cd",
                background: "#f1f8ee",
              }}
            >
              {selectedFieldChips.length === 0 ? (
                <span style={{ fontSize: 13, color: "#56625a", padding: "6px 4px" }}>
                  Pick at least one column below.
                </span>
              ) : (
                selectedFieldChips.map((chip) => (
                  <span
                    key={chip.key}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      padding: "2px 4px 2px 12px",
                      borderRadius: 999,
                      border: "1px solid #b9d9ad",
                      background: "#fff",
                      fontSize: 13,
                      fontWeight: 500,
                      color: "#1f2a1f",
                      lineHeight: 1.4,
                    }}
                  >
                    {chip.label}
                    <button
                      type="button"
                      onClick={() => toggleField(chip.key)}
                      disabled={isRunning}
                      aria-label={`Remove ${chip.label}`}
                      title={`Remove ${chip.label}`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        width: 26,
                        height: 26,
                        padding: 0,
                        borderRadius: "50%",
                        border: 0,
                        background: "transparent",
                        color: "#56625a",
                        cursor: isRunning ? "not-allowed" : "pointer",
                      }}
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.6"
                          strokeLinecap="round"
                          d="m6 6 12 12M18 6 6 18"
                        />
                      </svg>
                    </button>
                  </span>
                ))
              )}
            </div>

            {/* Search and the group tabs on one line: both narrow the same
                list, and the tabs are the quick version of the search. */}
            <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              <label
                style={{
                  flex: "1 1 240px",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  height: 42,
                  padding: "0 12px",
                  borderRadius: 10,
                  border: "1px solid #cfd9cb",
                  background: "#fff",
                  boxSizing: "border-box",
                }}
              >
                <span aria-hidden="true" style={{ display: "inline-flex", color: "#56625a" }}>
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                </span>

                <input
                  type="search"
                  value={fieldSearch}
                  onChange={(e) => setFieldSearch(e.target.value)}
                  placeholder="Search columns, including custom attributes…"
                  aria-label="Search columns"
                  disabled={isRunning}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    border: 0,
                    outline: "none",
                    fontFamily: "inherit",
                    fontSize: 13,
                    color: "#1f2a1f",
                    background: "transparent",
                  }}
                />
              </label>

              <div
                style={{
                  display: "flex",
                  gap: 4,
                  padding: 4,
                  borderRadius: 10,
                  background: "#f2f4f1",
                }}
              >
                {groupTabs.map((tab) => {
                  const isActive = fieldGroupFilter === tab.key;

                  return (
                    <button
                      key={tab.key}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setFieldGroupFilter(tab.key)}
                      style={{
                        height: 34,
                        padding: "0 12px",
                        border: 0,
                        borderRadius: 7,
                        fontFamily: "inherit",
                        fontSize: 13,
                        cursor: "pointer",
                        background: isActive ? "#fff" : "transparent",
                        color: isActive ? "#1b5e20" : "#3d473f",
                        fontWeight: isActive ? 600 : 500,
                        boxShadow: isActive ? "0 1px 2px rgba(0,0,0,0.12)" : "none",
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* No inner scroll: the list is as tall as it needs to be and
                the panel is the only thing that scrolls. Two scrollbars one
                inside the other meant the rows a search had matched could
                sit below the fold of a box that itself sat below the fold. */}
            <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              {isLoadingFields && (
                <div style={{ padding: "12px 2px", fontSize: 13, color: "#56625a" }}>
                  Loading columns…
                </div>
              )}

              {!isLoadingFields && fieldGroups.length === 0 && (
                <p
                  style={{
                    margin: 0,
                    padding: 24,
                    textAlign: "center",
                    fontSize: 13,
                    color: "#56625a",
                    border: "1px dashed #cfd9cb",
                    borderRadius: 10,
                  }}
                >
                  No columns match that search.
                </p>
              )}

              {fieldGroups.map((group) => (
                <div key={group.key} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: "#1f2a1f" }}>
                      {group.title}
                    </h3>
                    <span style={{ fontSize: 12, color: "#56625a" }}>{group.note}</span>
                  </div>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fill, minmax(min(240px, 100%), 1fr))",
                      gap: 8,
                    }}
                  >
                    {group.items.map(renderFieldTile)}
                  </div>
                </div>
              ))}
            </div>

            {renderNote(
              <>
                A column that already has a value is checked rather than overwritten — you
                will be shown the old value beside the proposed one, and nothing is written
                until you accept it.
                {selectedFields.length >= MAX_ENHANCEMENT_FIELDS &&
                  ` ${MAX_ENHANCEMENT_FIELDS} columns is the most one run can cover.`}
              </>
            )}

          {renderProgress()}
        </div>
      </div>
      )}
    </CommonSidePanel>
  );
};

export default ValidationRunPanel;
