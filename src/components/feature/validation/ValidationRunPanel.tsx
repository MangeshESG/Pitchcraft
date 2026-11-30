import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CommonSidePanel from "../../common/CommonSidePanel";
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

const labelStyle: React.CSSProperties = {
  display: "block",
  marginBottom: 6,
  fontSize: 13,
  fontWeight: 600,
  color: "#374151",
};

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
  const [isLoadingFields, setIsLoadingFields] = useState(false);
  /** The saved column-and-instruction combinations for this account. */
  const [presets, setPresets] = useState<EnrichmentPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<number | null>(null);
  const [isLoadingPresets, setIsLoadingPresets] = useState(false);
  const [isSavingPreset, setIsSavingPreset] = useState(false);
  /** Null while the name field is closed; a string once "Save as preset" is clicked. */
  const [presetDraftName, setPresetDraftName] = useState<string | null>(null);
  const [presetDraftIsDefault, setPresetDraftIsDefault] = useState(false);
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

  return (
    <CommonSidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={mode === "enrich" ? "Enrich contacts" : "Validate contacts"}
      width={520}
      footerContent={
        // The cost lives beside the button that spends it, so the figure is
        // still on screen after the column list has been scrolled past.
        <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 13 }}>
            <span style={{ fontWeight: 600, color: "#0b1220", fontSize: 13.5 }}>
              {contactCount} contact{plural} · {credits} credit
              {credits === 1 ? "" : "s"}
            </span>
            <span style={{ color: "#6b7280", lineHeight: 1.45 }}>
              {creditNoteFor(checkType)}
            </span>
          </div>

          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <button onClick={onClose} className="button secondary" style={lessPriorityButtonStyle}>
              {job?.isFinished ? "Close" : "Cancel"}
            </button>

            <button
              className="button primary"
              onClick={start}
              disabled={!canStart}
              style={{
                ...defaultButtonStyle,
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                cursor: canStart ? "pointer" : "not-allowed",
                opacity: canStart ? 1 : 0.5,
              }}
            >
              {mode === "enrich" && (
                <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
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
        </div>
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

      <p style={{ margin: "0 0 18px", fontSize: 13, color: "#6b7280", lineHeight: 1.5 }}>
        {mode === "enrich"
          ? `Choose what to do for the ${contactCount} selected contact${plural}.`
          : `Choose a check to run over the ${contactCount} selected contact${plural}.`}
      </p>

      {/* ---------- Which check ---------- */}
      <div style={{ marginBottom: 22 }}>
        <label style={labelStyle}>
          {mode === "enrich" ? "What do you want to do?" : "Check"}
        </label>

        <div
          style={{
            display: "grid",
            gap: 10,
            // Enrich offers two choices that fit side by side; a validate
            // check's description is longer than a half-width card can hold.
            gridTemplateColumns:
              mode === "enrich" ? "repeat(auto-fit, minmax(min(210px, 100%), 1fr))" : "1fr",
          }}
        >
          {checkTypes.map((type) => {
            const isSelected = type.key === checkType;
            const pill = creditPillFor(type.key);

            return (
              <label
                key={type.key}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  padding: "14px",
                  borderRadius: 12,
                  border: `1.5px solid ${isSelected ? "#3f9f42" : "#e8eaee"}`,
                  background: isSelected ? "#f1f8f2" : "#fff",
                  cursor: isRunning ? "not-allowed" : "pointer",
                  opacity: isRunning ? 0.6 : 1,
                }}
              >
                {/* Mark, name and radio on one line: the mark is the picture
                    of the name beside it, and a line of its own only pushed
                    the two apart. The same glyph heads this check's column, so
                    the card teaches the heading. A pale tile behind it keeps
                    the thin strokes from disappearing against the card. */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 38,
                      height: 38,
                      flexShrink: 0,
                      borderRadius: 11,
                      background: "#f1f8f2",
                    }}
                  >
                    <ValidationCheckGlyph checkType={type.key} size={22} />
                  </span>

                  <span
                    style={{
                      flex: "1 1 auto",
                      minWidth: 0,
                      fontSize: 13.5,
                      fontWeight: 600,
                      color: "#0b1220",
                      lineHeight: 1.35,
                    }}
                  >
                    {VALIDATION_CHECK_LABELS[type.key] || type.label}
                  </span>

                  {/* A real radio, so the keyboard and screen readers see one
                      choice out of a set rather than a row of buttons. */}
                  <input
                    type="radio"
                    name={`validation-check-${mode}`}
                    checked={isSelected}
                    disabled={isRunning}
                    onChange={() => setCheckType(type.key)}
                    style={{ width: 16, height: 16, margin: 0, flexShrink: 0, accentColor: "#3f9f42" }}
                  />
                </div>

                <span style={{ fontSize: 12.5, color: "#6b7280", lineHeight: 1.5 }}>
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
                    padding: "2px 9px",
                    borderRadius: 999,
                    background: pill.bg,
                    color: pill.fg,
                    fontSize: 11.5,
                    fontWeight: 500,
                  }}
                >
                  {pill.text}
                </span>
              </label>
            );
          })}
        </div>
      </div>

      {/* ---------- Which brief ---------- */}
      {selected?.requiresBrief && (
        <div style={{ marginBottom: 22 }}>
          <label style={labelStyle}>Targeting brief</label>

          {briefs.length === 0 ? (
            <div
              style={{
                padding: "12px 14px",
                borderRadius: 8,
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
            <select
              value={briefId ?? ""}
              onChange={(e) => setBriefId(Number(e.target.value))}
              disabled={isRunning}
              style={{
                width: "100%",
                padding: "9px 12px",
                borderRadius: 8,
                border: "1px solid #e8eaee",
                fontSize: 13.5,
                background: "#fff",
              }}
            >
              {briefs.map((brief) => (
                <option key={brief.id} value={brief.id}>
                  {brief.name}
                  {brief.isDefault ? " (default)" : ""}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* ---------- Which columns, and what to do with them ---------- */}
      {needsFields && (
        <>
          {/* ---------- Presets ---------- */}
          {/* First under the two cards, because it is the shortest route to a
              run: everything below is what a preset fills in, and someone who
              has the one they use never needs to read any of it. */}
          <div style={{ marginBottom: 22 }}>
            <div
              style={{
                display: "flex",
                alignItems: "baseline",
                justifyContent: "space-between",
                gap: 10,
                marginBottom: 8,
              }}
            >
              <label style={{ ...labelStyle, marginBottom: 0 }}>Presets</label>

              {presetDraftName === null && (
                <button
                  type="button"
                  onClick={() => {
                    setPresetDraftName("");
                    setPresetDraftIsDefault(false);
                  }}
                  disabled={isRunning || selectedFields.length === 0}
                  title={
                    selectedFields.length === 0
                      ? "Pick the columns you want to keep first"
                      : "Save these columns and this instruction under a name"
                  }
                  style={{
                    padding: 0,
                    border: 0,
                    background: "transparent",
                    fontFamily: "inherit",
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: "#3f9f42",
                    cursor:
                      isRunning || selectedFields.length === 0 ? "not-allowed" : "pointer",
                    opacity: isRunning || selectedFields.length === 0 ? 0.45 : 1,
                  }}
                >
                  Save as preset
                </button>
              )}
            </div>

            {isLoadingPresets && presets.length === 0 ? (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid #eef0f3",
                  background: "#f8f9fa",
                  fontSize: 12.5,
                  color: "#6b7280",
                }}
              >
                Loading presets…
              </div>
            ) : presets.length === 0 ? (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid #eef0f3",
                  background: "#f8f9fa",
                  fontSize: 12,
                  color: "#6b7280",
                  lineHeight: 1.5,
                }}
              >
                No presets yet. Pick the columns and write the instruction you use every
                time, then save them here — they will be waiting the next time you open
                this panel.
              </div>
            ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {presets.map((preset) => {
                  const isActive = preset.id === activePresetId;

                  return (
                    <span
                      key={preset.id}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        borderRadius: 999,
                        border: `1px solid ${isActive ? "#3f9f42" : "#e8eaee"}`,
                        background: isActive ? "#f1f8f2" : "#fff",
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
                          gap: 6,
                          padding: "5px 4px 5px 11px",
                          border: 0,
                          borderRadius: "999px 0 0 999px",
                          background: "transparent",
                          fontFamily: "inherit",
                          fontSize: 12.5,
                          fontWeight: isActive ? 600 : 500,
                          color: "#0b1220",
                          lineHeight: 1.4,
                          cursor: isRunning ? "not-allowed" : "pointer",
                        }}
                      >
                        {preset.isDefault && (
                          <svg
                            width="11"
                            height="11"
                            viewBox="0 0 24 24"
                            fill="#3f9f42"
                            aria-label="Applied by default"
                          >
                            <path d="M12 2.5l2.9 6.1 6.6.9-4.8 4.7 1.2 6.6L12 17.7 6.1 20.8l1.2-6.6L2.5 9.5l6.6-.9z" />
                          </svg>
                        )}

                        {preset.name}

                        <span style={{ color: "#6b7280", fontWeight: 500 }}>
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
                          width: 22,
                          height: 22,
                          marginRight: 4,
                          padding: 0,
                          borderRadius: "50%",
                          border: 0,
                          background: "transparent",
                          color: "#9ca3af",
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
                  marginTop: 8,
                  padding: "10px 11px",
                  borderRadius: 10,
                  border: "1px solid #dceadd",
                  background: "#f1f8f2",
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
                    if (e.key === "Escape") setPresetDraftName(null);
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
                    color: "#374151",
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={presetDraftIsDefault}
                    onChange={(e) => setPresetDraftIsDefault(e.target.checked)}
                    style={{ margin: 0, accentColor: "#3f9f42" }}
                  />
                  Use by default
                </label>

                <button
                  type="button"
                  onClick={() => void storePreset(null)}
                  disabled={isSavingPreset || !presetDraftName.trim()}
                  style={{
                    ...defaultButtonStyle,
                    padding: "7px 14px",
                    fontSize: 12.5,
                    cursor:
                      isSavingPreset || !presetDraftName.trim() ? "not-allowed" : "pointer",
                    opacity: isSavingPreset || !presetDraftName.trim() ? 0.5 : 1,
                  }}
                >
                  {isSavingPreset ? "Saving…" : "Save"}
                </button>

                <button
                  type="button"
                  onClick={() => setPresetDraftName(null)}
                  style={{
                    ...lessPriorityButtonStyle,
                    padding: "7px 14px",
                    fontSize: 12.5,
                  }}
                >
                  Cancel
                </button>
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
                  marginTop: 8,
                  fontSize: 12,
                  color: "#6b7280",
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
                    color: "#3f9f42",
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
                    color: "#6b7280",
                    cursor: isRunning ? "not-allowed" : "pointer",
                  }}
                >
                  Undo changes
                </button>
              </div>
            )}
          </div>

          {/* ---------- The user's own instruction ---------- */}
          <div style={{ marginBottom: 22 }}>
            <label style={labelStyle}>
              Instructions
              <span style={{ marginLeft: 8, fontWeight: 500, color: "#6b7280" }}>
                optional
              </span>
            </label>

            <textarea
              value={instructions}
              onChange={(e) =>
                setInstructions(e.target.value.slice(0, MAX_INSTRUCTION_LENGTH))
              }
              disabled={isRunning}
              rows={4}
              placeholder={
                "e.g. Use the company's own website as the source wherever you can. " +
                "For industry, use one or two words. Leave a column alone if you cannot " +
                "find solid evidence for it."
              }
              style={{
                width: "100%",
                padding: "10px 12px",
                borderRadius: 8,
                border: "1px solid #e8eaee",
                fontSize: 13,
                lineHeight: 1.5,
                fontFamily: "inherit",
                boxSizing: "border-box",
                resize: "vertical",
              }}
            />

            <div style={{ marginTop: 4, fontSize: 11.5, color: "#9ca3af", textAlign: "right" }}>
              {instructions.length} / {MAX_INSTRUCTION_LENGTH}
            </div>
          </div>

          <div style={{ marginBottom: 22 }}>
            <div
              style={{
                display: "flex",
                alignItems: "baseline",
                justifyContent: "space-between",
                gap: 10,
              }}
            >
              <label style={{ ...labelStyle, marginBottom: 6 }}>Columns to fill or check</label>

              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
                <span style={{ color: "#6b7280" }}>{selectedFields.length} selected</span>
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
                      fontSize: 12.5,
                      fontWeight: 600,
                      color: "#3f9f42",
                      cursor: isRunning ? "not-allowed" : "pointer",
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {/* What is on, at a glance — and a way to take one back off
                without hunting for its row in the list. */}
            {selectedFieldChips.length > 0 && (
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 6,
                  marginBottom: 8,
                  padding: "8px 9px",
                  borderRadius: 10,
                  border: "1px solid #dceadd",
                  background: "#f1f8f2",
                }}
              >
                {selectedFieldChips.map((chip) => (
                  <span
                    key={chip.key}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      padding: "4px 4px 4px 10px",
                      borderRadius: 999,
                      border: "1px solid #bcdcbe",
                      background: "#fff",
                      fontSize: 12.5,
                      fontWeight: 500,
                      color: "#0b1220",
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
                        width: 18,
                        height: 18,
                        padding: 0,
                        borderRadius: "50%",
                        border: 0,
                        background: "transparent",
                        color: "#6b7280",
                        fontSize: 14,
                        lineHeight: 1,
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
                ))}
              </div>
            )}

            <label style={{ position: "relative", display: "flex", alignItems: "center" }}>
              <span
                aria-hidden="true"
                style={{
                  position: "absolute",
                  left: 11,
                  display: "inline-flex",
                  color: "#9ca3af",
                  pointerEvents: "none",
                }}
              >
                <svg
                  width="15"
                  height="15"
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
                value={fieldSearch}
                onChange={(e) => setFieldSearch(e.target.value)}
                placeholder="Search columns, including custom attributes…"
                aria-label="Search columns"
                disabled={isRunning}
                style={{
                  width: "100%",
                  padding: "8px 12px 8px 34px",
                  marginBottom: 8,
                  borderRadius: 8,
                  border: "1px solid #e8eaee",
                  fontSize: 13,
                  boxSizing: "border-box",
                }}
              />
            </label>

            {/* No inner scroll: the list is as tall as it needs to be and
                the panel is the only thing that scrolls. Two scrollbars one
                inside the other meant the rows a search had matched could sit
                below the fold of a box that itself sat below the fold. */}
            <div
              style={{
                border: "1px solid #e8eaee",
                borderRadius: 10,
                padding: "6px 4px",
                background: "#fff",
              }}
            >
              {isLoadingFields && (
                <div style={{ padding: "12px 10px", fontSize: 13, color: "#6b7280" }}>
                  Loading columns…
                </div>
              )}

              {!isLoadingFields && visibleFields.length === 0 && (
                <div style={{ padding: "12px 10px", fontSize: 13, color: "#6b7280" }}>
                  No columns match that search.
                </div>
              )}

              {visibleFields.map((field) => {
                const isSelected = selectedFields.includes(field.key);
                // At the ceiling the unselected rows go quiet rather than
                // disappearing, so the limit explains itself instead of the
                // list seeming to break.
                const isBlocked =
                  !isSelected && selectedFields.length >= MAX_ENHANCEMENT_FIELDS;

                return (
                  <label
                    key={field.key}
                    title={field.description || undefined}
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 9,
                      padding: "7px 10px",
                      borderRadius: 8,
                      cursor: isRunning || isBlocked ? "not-allowed" : "pointer",
                      background: isSelected ? "#f1f8f2" : "transparent",
                      opacity: isBlocked ? 0.45 : 1,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      disabled={isRunning || isBlocked}
                      onChange={() => toggleField(field.key)}
                      style={{ marginTop: 2, accentColor: "#3f9f42" }}
                    />

                    <span style={{ minWidth: 0 }}>
                      <span
                        style={{
                          display: "block",
                          fontSize: 13,
                          fontWeight: isSelected ? 600 : 500,
                          color: "#0b1220",
                        }}
                      >
                        {field.label}
                      </span>

                      {(field.description || field.isCustom) && (
                        <span
                          style={{
                            display: "block",
                            marginTop: 2,
                            fontSize: 11.5,
                            lineHeight: 1.45,
                            color: "#6b7280",
                          }}
                        >
                          {field.description ||
                            (field.options && field.options.length > 0
                              ? `One of: ${field.options.join(", ")}`
                              : `Custom attribute (${field.fieldType || "text"})`)}
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 9,
                marginTop: 8,
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid #eef0f3",
                background: "#f8f9fa",
                fontSize: 12,
                color: "#6b7280",
                lineHeight: 1.5,
              }}
            >
              <span aria-hidden="true" style={{ display: "inline-flex", marginTop: 1, flexShrink: 0 }}>
                <svg
                  width="15"
                  height="15"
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

              <span>
                A column that already has a value is checked rather than overwritten — you
                will be shown the old value beside the proposed one, and nothing is written
                until you accept it.
                {selectedFields.length >= MAX_ENHANCEMENT_FIELDS &&
                  ` ${MAX_ENHANCEMENT_FIELDS} columns is the most one run can cover.`}
              </span>
            </div>

            {/* ---------- Keep the values this run replaces ---------- */}
            <label
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 9,
                marginTop: 8,
                padding: "10px 12px",
                borderRadius: 10,
                border: `1px solid ${preserveOriginals ? "#cfe6d0" : "#eef0f3"}`,
                background: preserveOriginals ? "#f1f8f2" : "#fff",
                cursor: isRunning ? "not-allowed" : "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={preserveOriginals}
                disabled={isRunning}
                onChange={(e) => setPreserveOriginals(e.target.checked)}
                style={{ marginTop: 2, accentColor: "#3f9f42" }}
              />

              <span style={{ minWidth: 0 }}>
                <span
                  style={{
                    display: "block",
                    fontSize: 13,
                    fontWeight: 600,
                    color: "#0b1220",
                  }}
                >
                  Keep the original values
                </span>

                <span
                  style={{
                    display: "block",
                    marginTop: 2,
                    fontSize: 11.5,
                    lineHeight: 1.45,
                    color: "#6b7280",
                  }}
                >
                  When you accept a correction, what the column held before is kept in an
                  “Original …” column — tick it on in the grid’s Columns panel to see them.
                  A column enriched before keeps the copy it already has, so the oldest
                  value is never lost.
                </span>
              </span>
            </label>
          </div>

        </>
      )}

      {/* ---------- Progress ---------- */}
      {job && (
        <div
          style={{
            padding: "14px 16px",
            borderRadius: 10,
            border: "1px solid #e8eaee",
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
              color: "#0b1220",
            }}
          >
            <span>
              {job.status === "queued" && "Waiting to start…"}
              {job.status === "running" && (mode === "enrich" ? "Enriching…" : "Validating…")}
              {job.status === "completed" && "Finished"}
              {job.status === "partial" && "Finished with gaps"}
              {job.status === "failed" && "Failed"}
            </span>
            <span style={{ color: "#6b7280", fontWeight: 500 }}>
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
                background: job.status === "failed" ? "#ef4444" : "#3f9f42",
                transition: "width 0.4s ease",
              }}
            />
          </div>

          {job.errorMessage && (
            <div style={{ fontSize: 12.5, color: "#b91c1c", marginBottom: 10, lineHeight: 1.5 }}>
              {job.errorMessage}
            </div>
          )}

          {/* The real numbers behind the run. Web searches get their own line
              because they, not the contact count, are what drives the bill. */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "6px 16px",
              fontSize: 12.5,
              color: "#6b7280",
            }}
          >
            <span>Web searches</span>
            <span style={{ textAlign: "right", color: "#0b1220" }}>{job.webSearchCalls}</span>

            {isAdmin && (
              <>
                <span>Tokens</span>
                <span style={{ textAlign: "right", color: "#0b1220" }}>
                  {job.totalTokens.toLocaleString()}
                </span>

                <span>Estimated cost</span>
                <span style={{ textAlign: "right", color: "#0b1220" }}>
                  ${job.calculatedCost.toFixed(4)}
                </span>
              </>
            )}

            <span>Credits charged</span>
            <span style={{ textAlign: "right", color: "#0b1220" }}>{job.creditsCharged}</span>
          </div>
        </div>
      )}
    </CommonSidePanel>
  );
};

export default ValidationRunPanel;
