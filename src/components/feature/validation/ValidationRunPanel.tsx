import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CommonSidePanel from "../../common/CommonSidePanel";
import AppModal from "../../common/AppModal";
import API_BASE_URL from "../../../config";
import { readStoredToken } from "../../../utils/session";
import InsightsTraceView, { InsightsTraceBatch } from "./InsightsTraceView";
import InsightsSincePicker from "./InsightsSincePicker";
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
  deleteBrief,
  deleteEnrichmentPreset,
  fetchBriefs,
  fetchCheckTypes,
  fetchEnhancementFields,
  fetchEnrichmentPresets,
  fetchJob,
  runValidation,
  saveBrief,
  stopJob,
  saveEnrichmentPreset,
  setDefaultBrief,
} from "../../../api/contactValidation";
import {
  EmailEnrichmentPreset,
  EmailFlow,
  EmailStage,
  deleteEmailPreset,
  fetchEmailPresets,
  fetchEmailStages,
  saveEmailPreset,
  setDefaultEmailPreset,
} from "../../../api/emailEnrichment";
import { DEFAULT_CHECK_BY_MODE, RUN_WORDS, RunMode, modeForCheck } from "./checkGroups";
import EmailFlowEditor from "./EmailFlowEditor";
import FlowResultsView from "./FlowResultsView";
import {
  checkFlow,
  flowFromStages,
  flowStageKeys,
  flowVerifyEachFind,
  horizontalLayout,
  syncFlowWithStages,
} from "./emailFlow";


interface ValidationRunPanelProps {
  insights?: boolean;
  onInsightsSaved?: () => void;
  isOpen: boolean;
  isAdmin?: boolean;
  /**
   * Which of the checks this panel offers. "validate" scores what is already
   * on the record; "emails" goes and finds an address; "enrich" fills the
   * columns it is pointed at. See `checkGroups` for why they are three panels
   * and not one.
   */
  mode?: RunMode;
  /**
   * The check to open on, for a caller that already knows which one it wants —
   * the quick tasks under the action bar. Null leaves the panel on whatever
   * was last chosen, which is what the bar's own buttons want: a person who
   * opened Validate without saying more is going back to the check they ran
   * last, not to the first one in the list.
   */
  initialCheck?: ValidationCheckType | null;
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

/** A number, a date or a pick list cannot hold a written answer. */
const holdsInsight = (field: EnhancementField) =>
  ["", "text", "longtext"].includes((field.fieldType ?? "").trim().toLowerCase());

/**
 * A numbered step heading — "1 · What do you want to do?".
 *
 * The panel is wide enough that the eye no longer reads it as one column from
 * top to bottom, so each step says where it comes in the order rather than
 * relying on its position to say it.
 */
/**
 * The score at or above which a result reads as a pass in the progress tiles.
 * The grid's colour bands change at the same number, and the server buckets on
 * it too — if this moves, `PassingScoreFloor` in ContactValidationController
 * has to move with it or the tiles will disagree with the cells they count.
 */
const PASSING_SCORE_FLOOR = 70;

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

const dividerStyle: React.CSSProperties = {
  width: 1,
  flex: "none",
  background: "#e3e9e0",
};

/** Which part of the record a column belongs to. */
type FieldGroupKey = "contact" | "company" | "custom";

/**
 * Which face a saved-item section is showing: the one a run will use, the
 * list of all of them, or one open for editing. Both the enrich panel's
 * presets and the validate panel's targeting briefs work this way.
 *
 * They share the panel rather than opening a dialog over it, because every
 * one of them is about the run being set up behind it — a dialog would hide
 * the thing it is describing.
 */
type SavedItemView = "choose" | "manage" | "editor";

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
  insights = false,
  onInsightsSaved,
  isOpen,
  isAdmin = false,
  mode = "validate",
  onClose,
  clientId,
  contactIds,
  initialCheck,
  onCompleted,
  onJobChange,
  onShowMessage,
}) => {
  const [checkTypes, setCheckTypes] = useState<CheckTypeInfo[]>([]);
  const [briefs, setBriefs] = useState<ContactFitBrief[]>([]);
  const [checkType, setCheckType] = useState<ValidationCheckType>(
    DEFAULT_CHECK_BY_MODE[mode]
  );
  /**
   * A quick task names the check it wants, and the panel is mounted all the
   * time — so the check is applied when it opens, not when it mounts.
   */
  useEffect(() => {
    if (!isOpen || !initialCheck) return;
    if (modeForCheck(initialCheck) !== mode) return;
    setCheckType(initialCheck);
  }, [isOpen, initialCheck, mode]);

  /**
   * The chosen check, folded shut.
   *
   * Only ever the chosen one: the others are shut already, because their
   * settings belong to a run that is not about to happen. Held as the check's
   * own key rather than as a flag so that picking a different check cannot
   * leave the new one collapsed because the old one was.
   */
  const [collapsedCheck, setCollapsedCheck] = useState<ValidationCheckType | null>(null);

  const [briefId, setBriefId] = useState<number | null>(null);
  /** The columns a Customisable Data Enhancement run can be pointed at. */
  const [enhancementFields, setEnhancementFields] = useState<EnhancementField[]>([]);
  const [selectedFields, setSelectedFields] = useState<string[]>([]);
  // One panel serves both Enrich and Insights, and it stays mounted while the
  // user moves between them. Each keeps its own text and its own preset, or an
  // enrichment instruction would be sent as the Insights research question.
  const [enrichInstructions, setEnrichInstructions] = useState("");
  const [insightsQuestion, setInsightsQuestion] = useState("");
  const instructions = insights ? insightsQuestion : enrichInstructions;
  const setInstructions = insights ? setInsightsQuestion : setEnrichInstructions;
  const [researchScope, setResearchScope] = useState("organisation");
  /** "2026", "2026-03" or "2026-03-12": an Insights run looks no further back. */
  const [insightsSince, setInsightsSince] = useState("");
  /** The name as typed, while a new Insights preset is being written. Null when none is. */
  const [newInsightsPresetName, setNewInsightsPresetName] = useState<string | null>(null);
  const [newInsightsPresetIsSystem, setNewInsightsPresetIsSystem] = useState(false);
  const [insightsPresetError, setInsightsPresetError] = useState<string | null>(null);
  const [insightsPresetNotice, setInsightsPresetNotice] = useState<string | null>(null);
  /** The attribute picked by hand; empty follows the active preset's own. */
  const [pickedAnswerKey, setPickedAnswerKey] = useState("");

  // ---------- What the Data Integrity check is pointed at ----------
  //
  // The same two things the enrichment check saves — a column list and a
  // sentence — but they mean something close to the opposite: these are the
  // columns the check *judges*, not the columns it fills. Kept in their own
  // state for exactly that reason. Both checks live in the same panel, and a
  // selection carried from one into the other would quietly change what a run
  // does rather than only which columns it covers.
  //
  // Every column ticked is the starting point, which is the run the check has
  // always done. Unticking is how it is narrowed.
  const [integrityFields, setIntegrityFields] = useState<string[]>([]);
  const [integrityInstructions, setIntegrityInstructions] = useState("");
  const [integrityPresets, setIntegrityPresets] = useState<EnrichmentPreset[]>([]);
  const [integrityPresetId, setIntegrityPresetId] = useState<number | null>(null);
  const [isSavingIntegrityPreset, setIsSavingIntegrityPreset] = useState(false);
  const [integrityPresetError, setIntegrityPresetError] = useState<string | null>(null);
  const [integrityNotice, setIntegrityNotice] = useState<string | null>(null);
  /** The name as typed, while a new preset is being written. Null when none is. */
  const [newIntegrityPresetName, setNewIntegrityPresetName] = useState<string | null>(null);
  const [newIntegrityPresetIsSystem, setNewIntegrityPresetIsSystem] = useState(false);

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
  const [enrichPresetId, setEnrichPresetId] = useState<number | null>(null);
  const [insightsPresetId, setInsightsPresetId] = useState<number | null>(null);
  const activePresetId = insights ? insightsPresetId : enrichPresetId;
  const setActivePresetId = insights ? setInsightsPresetId : setEnrichPresetId;
  const [isLoadingPresets, setIsLoadingPresets] = useState(false);
  const [isSavingPreset, setIsSavingPreset] = useState(false);
  const [presetView, setPresetView] = useState<SavedItemView>("choose");
  /** What the last save or delete did, shown over the list it changed. */
  const [presetNotice, setPresetNotice] = useState<string | null>(null);

  // ---------- The preset being edited ----------
  //
  // A copy, not the preset itself: an edit that is abandoned must leave both
  // the stored preset and the run form exactly as they were.

  /** Null while creating; the id of the preset being overwritten otherwise. */
  const [editorPresetId, setEditorPresetId] = useState<number | null>(null);
  const [editorName, setEditorName] = useState("");
  const [editorDescription, setEditorDescription] = useState("");
  const [editorIsSystem, setEditorIsSystem] = useState(false);
  const [editorFields, setEditorFields] = useState<string[]>([]);
  const [editorInstructions, setEditorInstructions] = useState("");
  const [editorKeepOriginal, setEditorKeepOriginal] = useState(true);
  const [editorSearch, setEditorSearch] = useState("");
  const [editorGroupFilter, setEditorGroupFilter] = useState<FieldGroupKey | "all">("all");
  const [editorError, setEditorError] = useState<string | null>(null);
  /** Where Cancel and a finished save go back to. */
  const [editorReturn, setEditorReturn] = useState<"choose" | "manage">("manage");

  // ---------- The targeting briefs ----------
  //
  // The same three faces as the presets, for the same reason: a brief is
  // written, edited and chosen in the middle of setting up the run it is
  // for, which is why this lives here rather than in Settings.

  const [briefView, setBriefView] = useState<SavedItemView>("choose");
  const [briefNotice, setBriefNotice] = useState<string | null>(null);
  const [isSavingBrief, setIsSavingBrief] = useState(false);
  /** Null while writing a new brief; the id of the one being overwritten otherwise. */
  const [briefEditorId, setBriefEditorId] = useState<number | null>(null);
  const [briefEditorName, setBriefEditorName] = useState("");
  const [briefEditorDescription, setBriefEditorDescription] = useState("");
  const [briefEditorIsSystem, setBriefEditorIsSystem] = useState(false);
  const [briefEditorText, setBriefEditorText] = useState("");
  const [briefEditorError, setBriefEditorError] = useState<string | null>(null);
  const [briefEditorReturn, setBriefEditorReturn] = useState<"choose" | "manage">("manage");

  // ---------- The email search's stage presets ----------

  // The same three faces as the other two saved things, for the same reason:
  // a preset is chosen, written and reworded while the run it is for is being
  // set up, not on a settings page two clicks away.
  const [emailStages, setEmailStages] = useState<EmailStage[]>([]);
  // A flow run's results: drawn on its flow, or as the per-box tiles.
  const [resultsView, setResultsView] = useState<"flow" | "tiles">("flow");
  const [emailPresets, setEmailPresets] = useState<EmailEnrichmentPreset[]>([]);
  const [emailPresetId, setEmailPresetId] = useState<number | null>(null);
  const [emailPresetView, setEmailPresetView] = useState<SavedItemView>("choose");
  const [emailPresetNotice, setEmailPresetNotice] = useState<string | null>(null);
  const [isSavingEmailPreset, setIsSavingEmailPreset] = useState(false);
  /** Null while writing a new preset; the id of the one being overwritten otherwise. */
  const [emailEditorId, setEmailEditorId] = useState<number | null>(null);
  const [emailEditorName, setEmailEditorName] = useState("");
  const [emailEditorDescription, setEmailEditorDescription] = useState("");
  const [emailEditorIsSystem, setEmailEditorIsSystem] = useState(false);
  const [emailEditorStages, setEmailEditorStages] = useState<string[]>([]);
  /**
   * "flow" edits the preset as a branching flow of boxes and arrows; "list"
   * as the plain ordered list. Saving in list mode saves no flow, so a preset
   * switched back to a list runs as one.
   */
  const [emailEditorMode, setEmailEditorMode] = useState<"flow" | "list">("flow");
  const [emailEditorFlow, setEmailEditorFlow] = useState<EmailFlow | null>(null);

  // Dragging a stage to a new place in the pipeline. Two keys rather than
  // indices: the rows are keyed by stage and the list is re-derived on every
  // render, so an index would go stale the moment the order changed under it.
  const [stageDragKey, setStageDragKey] = useState<string | null>(null);
  const [stageDragOverKey, setStageDragOverKey] = useState<string | null>(null);
  const [emailEditorError, setEmailEditorError] = useState<string | null>(null);
  const [emailEditorReturn, setEmailEditorReturn] = useState<"choose" | "manage">("manage");

  const [isStarting, setIsStarting] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [job, setJob] = useState<ValidationJob | null>(null);
  const [error, setError] = useState<string | null>(null);

  /**
   * The admin view of the run: every query that was sent, every page that came
   * back, and the model's reply. Loaded on demand — it is the largest thing
   * this panel can fetch, and almost nobody opens it.
   */
  const [isTraceOpen, setIsTraceOpen] = useState(false);
  const [traceBatches, setTraceBatches] = useState<InsightsTraceBatch[]>([]);
  const [traceCount, setTraceCount] = useState(0);
  const [isLoadingTrace, setIsLoadingTrace] = useState(false);
  const [traceError, setTraceError] = useState<string | null>(null);

  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A run outlives the panel being open and the grid being switched, so the
  // poll loop reads the callers' latest callbacks rather than the ones that
  // existed when the run was started.
  const onCompletedRef = useRef(onCompleted);
  const onInsightsSavedRef = useRef(onInsightsSaved);
  const onShowMessageRef = useRef(onShowMessage);
  const modeRef = useRef(mode);
  useEffect(() => {
    onCompletedRef.current = onCompleted;
    onInsightsSavedRef.current = onInsightsSaved;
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
        const [types, savedBriefs, stages, savedEmailPresets] = await Promise.all([
          fetchCheckTypes(),
          fetchBriefs(clientId),
          // Loaded for both panels rather than only the enrich one: the panel
          // is one component and the user switches between them without it
          // remounting, so fetching on switch would show an empty stage list
          // for as long as the request took.
          fetchEmailStages(),
          fetchEmailPresets(clientId),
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
        setEmailStages(stages);
        setEmailPresets(savedEmailPresets);
        setEmailPresetId(
          savedEmailPresets.find((preset) => preset.isDefault && !preset.isSystem)?.id ??
            savedEmailPresets.find((preset) => preset.isDefault)?.id ??
            savedEmailPresets[0]?.id ??
            null
        );

        setBriefs(savedBriefs);
        // The account's own default wins over the shared one, which stands in
        // only for an account that has not chosen a default of its own.
        setBriefId(
          savedBriefs.find((brief) => brief.isDefault && !brief.isSystem)?.id ??
            savedBriefs.find((brief) => brief.isDefault)?.id ??
            savedBriefs[0]?.id ??
            null
        );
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
    // Both column-driven checks read this list. The integrity check shows
    // only the contact's own columns out of it, but it is the same fetch and
    // the same keys, so asking twice would be two requests for one answer.
    if (checkType !== "data_enhancement" && checkType !== "data_integrity") return;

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

  // Enrich and Insights each have their own default and their own list, so
  // neither may show the other's while its own is loading.
  useEffect(() => {
    appliedDefaultRef.current = false;
    setPresets([]);
  }, [insights]);

  useEffect(() => {
    if (!isOpen || !clientId) return;
    if (checkType !== "data_enhancement") return;

    const requestId = ++presetsRequestRef.current;
    setIsLoadingPresets(true);

    (async () => {
      try {
        const saved = await fetchEnrichmentPresets(
          clientId,
          "data_enhancement",
          insights ? "insights" : "enrichment"
        );

        if (presetsRequestRef.current !== requestId) return;

        setPresets(saved);

        // The usual run, ready to start. Applied only over an untouched form:
        // a user who has already ticked three columns must not watch the
        // selection be replaced by a late reply.
        // The account's own default wins over the shared one, which stands
        // in only for an account that has not chosen a default of its own.
        // Falling through to the first shared task matters now that the cards
        // are the panel's front page: with nothing applied the panel would
        // open on the column picker, which is the one place a user who came
        // to run the usual task did not ask to be.
        const fallback =
          saved.find((preset) => preset.isDefault && !preset.isSystem) ??
          saved.find((preset) => preset.isDefault) ??
          saved.find((preset) => preset.isSystem) ??
          saved[0];

        if (
          fallback &&
          !appliedDefaultRef.current &&
          // The ticked columns are Enrich's alone.
          (insights || selectionRef.current.fields.length === 0) &&
          !selectionRef.current.instructions.trim()
        ) {
          appliedDefaultRef.current = true;
          if (insights) {
            setResearchScope(fallback.researchScope ?? "organisation");
            setInsightsQuestion(fallback.instructions ?? "");
            setInsightsPresetId(fallback.id);
          } else {
            lastPresetRef.current = fallback.id;
            setSelectedFields(fallback.fields.slice(0, MAX_ENHANCEMENT_FIELDS));
            setEnrichInstructions(fallback.instructions ?? "");
            setPreserveOriginals(fallback.keepOriginal);
            setEnrichPresetId(fallback.id);
          }
        }
      } catch (loadError: any) {
        if (presetsRequestRef.current === requestId) {
          setError(loadError?.message ?? "The presets could not be loaded.");
        }
      } finally {
        if (presetsRequestRef.current === requestId) setIsLoadingPresets(false);
      }
    })();
  }, [isOpen, clientId, checkType, insights]);

  // ---------- The Data Integrity check's presets ----------
  //
  // A separate list from the enrichment presets, fetched separately, because
  // the server keeps them apart: a column list saved for one check would be
  // nonsense read as the other's.

  const integrityPresetsRequestRef = useRef(0);

  /** The default is applied once per opening, as the enrichment one is. */
  const appliedIntegrityDefaultRef = useRef(false);
  /**
   * Whether the user has touched this check's form in this opening.
   *
   * Two things arrive late and both want to fill the form in — the column
   * list, which seeds it with the whole record, and the default preset. Either
   * landing on top of a selection someone has already made would undo a
   * decision they watched themselves make, so both ask this first.
   */
  const integrityTouchedRef = useRef(false);
  useEffect(() => {
    if (!isOpen) {
      appliedIntegrityDefaultRef.current = false;
      integrityTouchedRef.current = false;
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !clientId) return;
    if (checkType !== "data_integrity") return;

    const requestId = ++integrityPresetsRequestRef.current;

    (async () => {
      try {
        const saved = await fetchEnrichmentPresets(clientId, "data_integrity");

        if (integrityPresetsRequestRef.current !== requestId) return;

        setIntegrityPresets(saved);

        // The account's own default wins over the shared one, which stands in
        // only for an account that has not chosen a default of its own.
        const fallback =
          saved.find((preset) => preset.isDefault && !preset.isSystem) ??
          saved.find((preset) => preset.isDefault);

        // Only over an untouched form: a user who has already unticked three
        // columns must not watch the selection be replaced by a late reply.
        if (fallback && !appliedIntegrityDefaultRef.current && !integrityTouchedRef.current) {
          appliedIntegrityDefaultRef.current = true;
          setIntegrityPresetId(fallback.id);
          setIntegrityFields(fallback.fields);
          setIntegrityInstructions(fallback.instructions ?? "");
        }
      } catch (loadError: any) {
        if (integrityPresetsRequestRef.current === requestId) {
          setError(loadError?.message ?? "The presets could not be loaded.");
        }
      }
    })();
  }, [isOpen, clientId, checkType]);

  const activePreset = useMemo(
    () => presets.find((preset) => preset.id === activePresetId) ?? null,
    [presets, activePresetId]
  );

  /**
   * Whether this account may change a preset: its own always, a system one
   * only as an admin. The server checks the same thing — this decides what is
   * worth putting on screen, not what is allowed.
   */
  const canEditPreset = (preset: EnrichmentPreset) => !preset.isSystem || isAdmin;

  // ---------- The Data Integrity check's columns ----------

  /**
   * The columns this check can be pointed at: the contact's own, never the
   * account's custom attributes.
   *
   * It judges the standard record — whether a name is contaminated, whether an
   * email and a website disagree — and an attribute an account invented is not
   * something it has a rule for. The server drops them from this check too, so
   * offering them here would be offering a run that quietly did less than the
   * panel said it would.
   */
  const integrityColumns = useMemo(
    () => enhancementFields.filter((field) => !field.isCustom),
    [enhancementFields]
  );

  /** The two boxes the picker draws: the person, then their employer. */
  const integrityGroups = useMemo(() => {
    // The same split the enrichment picker makes, and deliberately the same
    // rule: a column belongs to the employer if it is named for the company
    // or is the website, which is the company's.
    const isCompany = (key: string) => key.startsWith("company") || key === "website";

    return [
      {
        key: "contact" as const,
        title: "Contact",
        note: "About the person",
        items: integrityColumns.filter((field) => !isCompany(field.key)),
      },
      {
        key: "company" as const,
        title: "Company",
        note: "About their employer",
        items: integrityColumns.filter((field) => isCompany(field.key)),
      },
    ].filter((group) => group.items.length > 0);
  }, [integrityColumns]);

  /**
   * Starts the form on the whole record.
   *
   * The check's own history is the reason: before it could be narrowed it read
   * every column, so that — not an empty picker — is what "I have not chosen
   * anything" has always meant here. A default preset, when there is one,
   * lands on top of this.
   */
  useEffect(() => {
    if (integrityColumns.length === 0) return;
    if (integrityTouchedRef.current) return;
    if (integrityFields.length > 0) return;

    setIntegrityFields(integrityColumns.map((field) => field.key));
  }, [integrityColumns, integrityFields.length]);

  const toggleIntegrityField = (key: string) => {
    integrityTouchedRef.current = true;
    setIntegrityNotice(null);

    setIntegrityFields((current) =>
      current.includes(key)
        ? current.filter((chosen) => chosen !== key)
        : [...current, key]
    );
  };

  /** Ticks or clears a whole box at once, from its heading. */
  const toggleIntegrityGroup = (keys: string[], on: boolean) => {
    integrityTouchedRef.current = true;
    setIntegrityNotice(null);

    setIntegrityFields((current) =>
      on
        ? [...current, ...keys.filter((key) => !current.includes(key))]
        : current.filter((chosen) => !keys.includes(chosen))
    );
  };

  const activeIntegrityPreset = useMemo(
    () => integrityPresets.find((preset) => preset.id === integrityPresetId) ?? null,
    [integrityPresets, integrityPresetId]
  );

  /**
   * Whether the form still matches the preset it was filled from. A preset
   * that has been edited on screen is no longer the thing it names, so the
   * picker says "Custom" rather than going on claiming to be it.
   */
  const integrityMatchesPreset = useMemo(() => {
    if (!activeIntegrityPreset) return false;

    const saved = [...activeIntegrityPreset.fields].sort();
    const now = [...integrityFields].sort();

    return (
      saved.length === now.length &&
      saved.every((key, index) => key === now[index]) &&
      (activeIntegrityPreset.instructions ?? "").trim() === integrityInstructions.trim()
    );
  }, [activeIntegrityPreset, integrityFields, integrityInstructions]);

  /** Fills the form from a preset. Nothing is run — that is still a click away. */
  const applyIntegrityPreset = (preset: EnrichmentPreset | null) => {
    integrityTouchedRef.current = true;
    setIntegrityPresetError(null);
    setIntegrityNotice(null);
    setNewIntegrityPresetName(null);
    setIntegrityPresetId(preset?.id ?? null);

    if (!preset) return;

    setIntegrityFields(
      preset.fields.length > 0
        ? preset.fields
        : integrityColumns.map((field) => field.key)
    );
    setIntegrityInstructions(preset.instructions ?? "");
  };

  /**
   * Saves the columns and the sentence on screen, either as a new preset or
   * over the one they came from.
   */
  const saveIntegrityPreset = async (asNew: boolean) => {
    const existing = asNew ? null : activeIntegrityPreset;
    const name = asNew ? (newIntegrityPresetName ?? "").trim() : existing?.name.trim() ?? "";

    if (!name) {
      setIntegrityPresetError("Give the preset a name.");
      return;
    }

    if (integrityFields.length === 0) {
      setIntegrityPresetError("Tick at least one column for this preset to check.");
      return;
    }

    setIntegrityPresetError(null);
    setIsSavingIntegrityPreset(true);

    try {
      const saved = await saveEnrichmentPreset(clientId, {
        id: existing?.id ?? undefined,
        checkType: "data_integrity",
        name,
        description: existing?.description ?? null,
        // Refused by the server for anyone but an admin, so the flag is sent
        // as what it is — a request — rather than as the decision.
        isSystem: isAdmin ? (asNew ? newIntegrityPresetIsSystem : !!existing?.isSystem) : false,
        fields: integrityFields,
        instructions: integrityInstructions.trim() || null,
        // Which preset is the default is a separate decision, and editing the
        // columns of the default one must not quietly demote it.
        isDefault: existing?.isDefault ?? false,
        updatedBy: String(clientId),
      });

      setIntegrityPresets((current) => {
        const without = current.filter((preset) => preset.id !== saved.id);

        const rest = saved.isDefault
          ? without.map((preset) => ({ ...preset, isDefault: false }))
          : without;

        return [...rest, saved].sort(
          (a, b) =>
            Number(b.isDefault) - Number(a.isDefault) ||
            Number(b.isSystem) - Number(a.isSystem) ||
            a.name.localeCompare(b.name)
        );
      });

      setIntegrityPresetId(saved.id);
      setNewIntegrityPresetName(null);
      setNewIntegrityPresetIsSystem(false);
      setIntegrityNotice(asNew ? `“${saved.name}” created.` : `“${saved.name}” updated.`);
    } catch (saveError: any) {
      setIntegrityPresetError(saveError?.message ?? "The preset could not be saved.");
    } finally {
      setIsSavingIntegrityPreset(false);
    }
  };

  /** No preset applied: the columns and instruction belong to this run alone. */
  const isCustomSelection = activePresetId === null;

  /**
   * The task the panel goes back to when the column picker is left. Without
   * it "Back to tasks" would land on whichever preset happens to be first,
   * which is rarely the one the user was on when they went to pick columns.
   */
  const lastPresetRef = useRef<number | null>(null);

  /** Fills the form from a preset. Nothing is run — that is still a click away. */
  const applyPreset = (preset: EnrichmentPreset) => {
    setActivePresetId(preset.id);
    setPickedAnswerKey("");
    if (!insights) {
      lastPresetRef.current = preset.id;
      setSelectedFields(preset.fields.slice(0, MAX_ENHANCEMENT_FIELDS));
      setPreserveOriginals(preset.keepOriginal);
    } else {
      setResearchScope(preset.researchScope ?? "organisation");
      setNewInsightsPresetName(null);
      setInsightsPresetError(null);
      setInsightsPresetNotice(null);
    }
    setInstructions(preset.instructions ?? "");
  };

  /**
   * "Custom — choose your own columns". The form empties: what was on screen
   * was the preset's, and keeping it would leave a selection nobody chose
   * under a heading that says the user chose it.
   */
  const chooseCustomSelection = () => {
    setActivePresetId(null);
    setSelectedFields([]);
    setInstructions("");
    setPreserveOriginals(true);
    setFieldSearch("");
    setFieldGroupFilter("all");
  };

  /** Opens the editor on a copy of a preset, or on a blank one. */
  const openPresetEditor = (
    preset: EnrichmentPreset | null,
    from: "choose" | "manage"
  ) => {
    if (preset && !canEditPreset(preset)) return;

    setEditorPresetId(preset?.id ?? null);
    setEditorName(preset?.name ?? "");
    setEditorDescription(preset?.description ?? "");
    setEditorIsSystem(!!preset?.isSystem);
    setEditorFields(preset ? preset.fields.slice(0, MAX_ENHANCEMENT_FIELDS) : []);
    setEditorInstructions(preset?.instructions ?? "");
    setEditorKeepOriginal(preset ? preset.keepOriginal : true);
    setEditorSearch("");
    setEditorGroupFilter("all");
    setEditorError(null);
    setEditorReturn(from);
    setPresetNotice(null);
    setPresetView("editor");
  };

  const toggleEditorField = (key: string) => {
    setEditorFields((current) =>
      current.includes(key)
        ? current.filter((selected) => selected !== key)
        : current.length >= MAX_ENHANCEMENT_FIELDS
          ? current
          : [...current, key]
    );
  };

  /** Stores the editor, then puts the panel back where the editor was opened from. */
  const savePresetEditor = async () => {
    const name = editorName.trim();
    const description = editorDescription.trim();

    if (!name) {
      setEditorError("Give the preset a name.");
      return;
    }

    if (!description) {
      setEditorError("Describe what this preset does — the description is what users read.");
      return;
    }

    if (editorFields.length === 0) {
      setEditorError("Pick at least one column for this preset to fill or check.");
      return;
    }

    setEditorError(null);
    setIsSavingPreset(true);

    const edited = presets.find((preset) => preset.id === editorPresetId) ?? null;

    try {
      const saved = await saveEnrichmentPreset(clientId, {
        presetType: "enrichment",
        id: editorPresetId ?? undefined,
        name,
        description,
        // Refused by the server for anyone but an admin, so the flag is sent
        // as what it is — a request — rather than as the decision.
        isSystem: isAdmin ? editorIsSystem : false,
        fields: editorFields,
        instructions: editorInstructions.trim() || null,
        keepOriginal: editorKeepOriginal,
        // Which preset is the default is a separate decision, and editing the
        // columns of the default one must not quietly demote it.
        isDefault: edited?.isDefault ?? false,
        updatedBy: String(clientId),
      });

      setPresets((current) => {
        const without = current.filter((preset) => preset.id !== saved.id);

        // The server clears the flag on whatever else held it, so this list
        // has to as well — otherwise two rows would wear the default mark.
        const rest = saved.isDefault
          ? without.map((preset) => ({ ...preset, isDefault: false }))
          : without;

        return [...rest, saved].sort(
          (a, b) =>
            Number(b.isDefault) - Number(a.isDefault) ||
            Number(b.isSystem) - Number(a.isSystem) ||
            a.name.localeCompare(b.name)
        );
      });

      // The run is set up from this preset, so it follows the edit rather
      // than running the version that was on screen before it.
      if (activePresetId === saved.id) applyPreset(saved);

      setPresetNotice(
        editorPresetId ? `“${saved.name}” updated.` : `“${saved.name}” created.`
      );
      setPresetView(editorReturn);
    } catch (saveError: any) {
      setEditorError(saveError?.message ?? "The preset could not be saved.");
    } finally {
      setIsSavingPreset(false);
    }
  };

  const removePreset = async (preset: EnrichmentPreset) => {
    if (!canEditPreset(preset)) return;

    const confirmed = window.confirm(
      `Delete the preset "${preset.name}"? This does not change any contact data.`
    );

    if (!confirmed) return;

    setError(null);

    try {
      await deleteEnrichmentPreset(clientId, preset.id, insights ? "insights" : "enrichment");
      setPresets((current) => current.filter((row) => row.id !== preset.id));
      // The run keeps the columns the preset put there — they are a selection
      // now, not a preset — but nothing claims to be running the preset.
      setActivePresetId((current) => (current === preset.id ? null : current));
      setPresetNotice(`“${preset.name}” deleted.`);
    } catch (deleteError: any) {
      setError(deleteError?.message ?? "The preset could not be deleted.");
    }
  };

  // ---------- Briefs ----------

  const activeBrief = useMemo(
    () => briefs.find((brief) => brief.id === briefId) ?? null,
    [briefs, briefId]
  );

  /**
   * Whether this account may change a brief: its own always, a system one
   * only as an admin. The server checks the same thing — this decides what is
   * worth putting on screen, not what is allowed.
   */
  const canEditBrief = (brief: ContactFitBrief) => !brief.isSystem || isAdmin;

  /**
   * A system brief is the admin's wording rather than the user's. It still
   * scores every contact; it is simply not shown to someone who could not
   * change a word of it, who has the description to tell the briefs apart.
   */
  const briefTextIsHidden = !!activeBrief?.isSystem && !isAdmin;

  // ---------- The brief, written where it is chosen ----------
  //
  // The card holds the brief itself rather than its name and a paragraph
  // nobody can touch: the wording *is* the check, so the place to fix a line
  // of it is the place it is about to be run from.
  //
  // The draft is state of its own rather than the brief object. A brief is
  // shared by every run that uses it, so an edit abandoned halfway — by
  // switching briefs, switching checks or closing the panel — has to leave
  // the saved one exactly as it was.

  const [briefDraftName, setBriefDraftName] = useState("");
  const [briefDraftDescription, setBriefDraftDescription] = useState("");
  const [briefDraftText, setBriefDraftText] = useState("");
  /** True while the card is writing a brief that does not exist yet. */
  const [isWritingNewBrief, setIsWritingNewBrief] = useState(false);
  const [briefDraftError, setBriefDraftError] = useState<string | null>(null);

  // Refilled from whichever brief is chosen, and from a save's reply, which
  // is what puts the server's trimming on screen rather than what was typed.
  useEffect(() => {
    if (isWritingNewBrief) return;

    setBriefDraftName(activeBrief?.name ?? "");
    setBriefDraftDescription(activeBrief?.description ?? "");
    setBriefDraftText(activeBrief?.briefText ?? "");
    setBriefDraftError(null);
  }, [activeBrief, isWritingNewBrief]);

  /** Whether there is anything to save: a new brief, or an edited one. */
  const briefDraftIsDirty =
    isWritingNewBrief ||
    (!!activeBrief &&
      (briefDraftName.trim() !== activeBrief.name.trim() ||
        briefDraftDescription.trim() !== (activeBrief.description ?? "").trim() ||
        briefDraftText.trim() !== activeBrief.briefText.trim()));

  /** Empties the card's fields for a brief that does not exist yet. */
  const startNewBrief = () => {
    setIsWritingNewBrief(true);
    setBriefDraftName("");
    setBriefDraftDescription("");
    setBriefDraftText("");
    setBriefDraftError(null);
    setBriefNotice(null);
  };

  /** Back to whichever brief is chosen, losing whatever was typed over it. */
  const cancelBriefDraft = () => {
    setIsWritingNewBrief(false);
    setBriefDraftName(activeBrief?.name ?? "");
    setBriefDraftDescription(activeBrief?.description ?? "");
    setBriefDraftText(activeBrief?.briefText ?? "");
    setBriefDraftError(null);
  };

  /**
   * Stores the card's brief: a new one, or an edit to the one being run.
   *
   * An edit reaches every run that uses the brief, which is the point of a
   * brief and also the reason a system one is admin-only — the server refuses
   * either way, and the card hides the fields rather than offering a save it
   * knows will come back a 403.
   */
  const saveBriefDraft = async () => {
    const name = briefDraftName.trim();
    const description = briefDraftDescription.trim();
    const text = briefDraftText.trim();

    if (!name) {
      setBriefDraftError("Give the brief a name.");
      return;
    }

    if (!description) {
      setBriefDraftError(
        "Describe what this brief is for — the description is what users read when they pick it."
      );
      return;
    }

    if (!text) {
      setBriefDraftError(
        "Write the criteria themselves: who belongs in the audience, and who does not."
      );
      return;
    }

    const edited = isWritingNewBrief ? null : activeBrief;

    setBriefDraftError(null);
    setIsSavingBrief(true);

    try {
      const saved = await saveBrief(clientId, {
        id: edited?.id ?? undefined,
        name,
        description,
        // A brief written from this card belongs to the account. Promoting one
        // to a system brief is a decision with its own tick box, under Manage
        // briefs, rather than something a quick edit can do by accident.
        isSystem: isAdmin ? !!edited?.isSystem : false,
        briefText: text,
        isDefault: edited?.isDefault ?? false,
        updatedBy: String(clientId),
      });

      setBriefs((current) => {
        const without = current.filter((brief) => brief.id !== saved.id);

        // The server clears the flag on whatever else held it, so this list
        // has to as well — otherwise two rows would wear the default mark.
        const rest = saved.isDefault
          ? without.map((brief) => ({ ...brief, isDefault: false }))
          : without;

        return [...rest, saved].sort(
          (a, b) =>
            Number(b.isDefault) - Number(a.isDefault) ||
            Number(b.isSystem) - Number(a.isSystem) ||
            a.name.localeCompare(b.name)
        );
      });

      // A new brief is the one the run will use: writing one and then having
      // to find it in the dropdown is a step with no decision in it.
      setIsWritingNewBrief(false);
      setBriefId(saved.id);
      setBriefNotice(edited ? `“${saved.name}” updated.` : `“${saved.name}” created.`);
    } catch (saveError: any) {
      setBriefDraftError(saveError?.message ?? "The brief could not be saved.");
    } finally {
      setIsSavingBrief(false);
    }
  };

  /** Opens the editor on a copy of a brief, or on a blank one. */
  const openBriefEditor = (brief: ContactFitBrief | null, from: "choose" | "manage") => {
    if (brief && !canEditBrief(brief)) return;

    setBriefEditorId(brief?.id ?? null);
    setBriefEditorName(brief?.name ?? "");
    setBriefEditorDescription(brief?.description ?? "");
    setBriefEditorIsSystem(!!brief?.isSystem);
    setBriefEditorText(brief?.briefText ?? "");
    setBriefEditorError(null);
    setBriefEditorReturn(from);
    setBriefNotice(null);
    setBriefView("editor");
  };

  /** Stores the editor, then puts the panel back where the editor was opened from. */
  const saveBriefEditor = async () => {
    const name = briefEditorName.trim();
    const description = briefEditorDescription.trim();

    if (!name) {
      setBriefEditorError("Give the brief a name.");
      return;
    }

    if (!description) {
      setBriefEditorError(
        "Describe what this brief is for — the description is what users read when they pick it."
      );
      return;
    }

    if (!briefEditorText.trim()) {
      setBriefEditorError("Write the brief itself: who belongs in the audience, and who does not.");
      return;
    }

    setBriefEditorError(null);
    setIsSavingBrief(true);

    const edited = briefs.find((brief) => brief.id === briefEditorId) ?? null;

    try {
      const saved = await saveBrief(clientId, {
        id: briefEditorId ?? undefined,
        name,
        description,
        // Refused by the server for anyone but an admin, so the flag is sent
        // as what it is — a request — rather than as the decision.
        isSystem: isAdmin ? briefEditorIsSystem : false,
        briefText: briefEditorText,
        // Which brief is the default is a separate decision, and rewording
        // the default one must not quietly demote it.
        isDefault: edited?.isDefault ?? false,
        updatedBy: String(clientId),
      });

      setBriefs((current) => {
        const without = current.filter((brief) => brief.id !== saved.id);

        // The server clears the flag on whatever else held it, so this list
        // has to as well — otherwise two rows would wear the default mark.
        const rest = saved.isDefault
          ? without.map((brief) => ({ ...brief, isDefault: false }))
          : without;

        return [...rest, saved].sort(
          (a, b) =>
            Number(b.isDefault) - Number(a.isDefault) ||
            Number(b.isSystem) - Number(a.isSystem) ||
            a.name.localeCompare(b.name)
        );
      });

      // A brief written from an empty list is the one the run will use: with
      // nothing else saved there is no other answer, and leaving the picker
      // empty after writing one reads as the save having failed.
      setBriefId((current) => current ?? saved.id);

      setBriefNotice(briefEditorId ? `“${saved.name}” updated.` : `“${saved.name}” created.`);
      setBriefView(briefEditorReturn);
    } catch (saveError: any) {
      setBriefEditorError(saveError?.message ?? "The brief could not be saved.");
    } finally {
      setIsSavingBrief(false);
    }
  };

  const removeBrief = async (brief: ContactFitBrief) => {
    if (!canEditBrief(brief)) return;

    // Scores already written against this brief survive it, so this is a
    // smaller decision than it looks — say so rather than warning vaguely.
    const confirmed = window.confirm(
      `Delete the brief "${brief.name}"? Contacts already scored against it keep their scores.`
    );

    if (!confirmed) return;

    setError(null);

    try {
      await deleteBrief(clientId, brief.id);

      const left = briefs.filter((row) => row.id !== brief.id);
      setBriefs(left);
      // A run cannot be started without one, so the picker falls to whatever
      // is left rather than to nothing.
      setBriefId((current) =>
        current === brief.id
          ? left.find((row) => row.isDefault)?.id ?? left[0]?.id ?? null
          : current
      );
      setBriefNotice(`“${brief.name}” deleted. Existing scores were kept.`);
    } catch (deleteError: any) {
      setError(deleteError?.message ?? "The brief could not be deleted.");
    }
  };

  /** Marks a brief as the one the panel preselects from now on. */
  const makeBriefDefault = async (brief: ContactFitBrief) => {
    if (brief.isSystem && !isAdmin) return;

    try {
      await setDefaultBrief(clientId, brief.id);

      setBriefs((current) =>
        current
          .map((row) => ({ ...row, isDefault: row.id === brief.id }))
          .sort(
            (a, b) =>
              Number(b.isDefault) - Number(a.isDefault) ||
              Number(b.isSystem) - Number(a.isSystem) ||
              a.name.localeCompare(b.name)
          )
      );

      setBriefNotice(`“${brief.name}” is now the default.`);
    } catch (defaultError: any) {
      setError(defaultError?.message ?? "The default could not be changed.");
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
  const matchingFields = (search: string) => {
    const needle = search.trim().toLowerCase();
    if (!needle) return enhancementFields;

    return enhancementFields.filter(
      (field) =>
        field.label.toLowerCase().includes(needle) ||
        field.key.toLowerCase().includes(needle)
    );
  };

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
  const chipsFor = (keys: string[]) =>
    keys.map((key) => ({
      key,
      label: enhancementFields.find((field) => field.key === key)?.label ?? key,
    }));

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
    // A half-finished edit from last time is not what the next run is about.
    setPresetView("choose");
    setPresetNotice(null);
    setEditorError(null);
    setBriefView("choose");
    setBriefNotice(null);
    setBriefEditorError(null);
  }, [isOpen]);

  // Keep the caller's copy of the run in step with ours.
  useEffect(() => {
    onJobChange?.(job);
  }, [job, onJobChange]);

  /**
   * What the run sent and received, for an admin looking into an answer.
   * The endpoint refuses a non-admin, so this does not rely on the button
   * being hidden.
   */
  const loadTrace = useCallback(
    async (jobId: number) => {
      setIsLoadingTrace(true);
      setTraceError(null);

      try {
        const response = await fetch(
          `${API_BASE_URL}/api/insights-search/job/${jobId}/trace?clientId=${clientId}`,
          { headers: { Authorization: `Bearer ${readStoredToken()}` } }
        );

        const body = await response.json().catch(() => null);

        if (!response.ok || !body?.success) {
          throw new Error(
            response.status === 403
              ? "This view is for admin accounts."
              : body?.message ?? "The run's detail could not be loaded."
          );
        }

        setTraceBatches(body.batches ?? []);
        setTraceCount(body.batchCount ?? 0);
      } catch (loadError) {
        setTraceError(
          loadError instanceof Error ? loadError.message : "The run's detail could not be loaded."
        );
      } finally {
        setIsLoadingTrace(false);
      }
    },
    [clientId]
  );

  const openTrace = useCallback(() => {
    if (!job) return;

    setIsTraceOpen(true);
    void loadTrace(job.id);
  }, [job, loadTrace]);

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

        if (latest.checkType === "insights") {
          // The answers are in a custom attribute, not in a check's column.
          if (latest.processedCount > 0) onInsightsSavedRef.current?.();
        } else {
          onCompletedRef.current?.(latest);
        }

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
            } ${
              latest.checkType === "insights"
                ? "researched"
                : modeRef.current === "enrich"
                  ? "enriched"
                  : "validated"
            }.`,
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

  const customAttributes = useMemo(
    () => enhancementFields.filter((field) => field.isCustom),
    [enhancementFields]
  );

  /** The attribute name the active Insights preset saves into. */
  const presetDestination = insights
    ? presets.find((preset) => preset.id === activePresetId)?.destinationAttribute?.trim() ?? ""
    : "";

  const answerField =
    customAttributes.find((field) => field.key === pickedAnswerKey) ??
    customAttributes.find(
      (field) =>
        holdsInsight(field) &&
        !!presetDestination &&
        field.label.trim().toLowerCase() === presetDestination.toLowerCase()
    ) ??
    null;

  // ---------- Managing Insights presets ----------
  //
  // In place, as the Data Integrity check does it: the form on screen is the
  // preset, so it is edited there and saved from there.

  const activeInsightsPreset = insights
    ? presets.find((preset) => preset.id === activePresetId) ?? null
    : null;

  const insightsMatchesPreset =
    !!activeInsightsPreset &&
    (activeInsightsPreset.instructions ?? "").trim() === instructions.trim() &&
    (activeInsightsPreset.researchScope ?? "organisation") === researchScope &&
    // No attribute resolved means this account lacks the preset's own one,
    // which is not an edit.
    (!answerField ||
      answerField.label.trim().toLowerCase() === presetDestination.toLowerCase());

  /** Saves the form on screen, as a new preset or over the one it came from. */
  const saveInsightsPreset = async (asNew: boolean) => {
    const existing = asNew ? null : activeInsightsPreset;
    const name = asNew ? (newInsightsPresetName ?? "").trim() : existing?.name.trim() ?? "";
    const destination = answerField?.label.trim() || presetDestination;

    if (!name) {
      setInsightsPresetError("Give the preset a name.");
      return;
    }

    if (!instructions.trim() || !destination) {
      setInsightsPresetError("Add a research question and an answer attribute below first.");
      return;
    }

    setInsightsPresetError(null);
    setInsightsPresetNotice(null);
    setIsSavingPreset(true);

    try {
      const saved = await saveEnrichmentPreset(clientId, {
        presetType: "insights",
        id: existing?.id ?? undefined,
        name,
        description: existing?.description ?? null,
        // Refused by the server for anyone but an admin.
        isSystem: isAdmin ? (asNew ? newInsightsPresetIsSystem : !!existing?.isSystem) : false,
        fields: [],
        researchScope: researchScope === "contact" ? "contact" : "organisation",
        destinationAttribute: destination,
        instructions: instructions.trim(),
        keepOriginal: existing?.keepOriginal ?? true,
        isDefault: existing?.isDefault ?? false,
        updatedBy: String(clientId),
      });

      setPresets((current) =>
        asNew
          ? [...current, saved]
          : current.map((preset) => (preset.id === saved.id ? saved : preset))
      );
      applyPreset(saved);
      setNewInsightsPresetIsSystem(false);
      setInsightsPresetNotice(asNew ? `“${saved.name}” created.` : `“${saved.name}” updated.`);
    } catch (saveError: any) {
      setInsightsPresetError(saveError?.message ?? "The preset could not be saved.");
    } finally {
      setIsSavingPreset(false);
    }
  };

  const runInsights = async () => {
    if (!answerField) return;

    setError(null);
    setIsStarting(true);
    try {
      const token = readStoredToken();
      if (!token) throw new Error("Sign in before running Insights.");

      const response = await fetch(`${API_BASE_URL}/api/insights-search/run`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          clientId,
          contactIds,
          answerAttribute: answerField.key,
          // A run always replaces the answer that is there.
          updateExisting: true,

          // The question goes over on its own. It is sent to DeepSeek's search
          // API as ori_question, which the engine reads to interpret the
          // query — so an instruction appended here would be read as part of
          // what the user asked. The scope is a field of its own below, and
          // the backend acts on it by grouping the searches rather than by
          // asking a model to honour a sentence.
          userInstructions: instructions.trim(),
          researchScope,
          sinceDate: insightsSince || null,
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result) {
        throw new Error(result?.message ?? "Insights could not be started.");
      }

      if (!result.job) throw new Error(result.message ?? "Insights could not be started.");

      setJob(result.job);
      pollRef.current = setTimeout(() => poll(result.job.id), POLL_MS);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Insights could not be started.");
    } finally {
      setIsStarting(false);
    }
  };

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
        // behind by switching checks cannot travel with a different run. The
        // two column-driven checks keep separate state for exactly this
        // reason, and each run carries its own.
        fields: selected?.requiresFields
          ? selectedFields
          : checkType === "data_integrity"
            ? integrityFields
            : undefined,
        instructions: selected?.requiresFields
          ? instructions.trim() || null
          : checkType === "data_integrity"
            ? integrityInstructions.trim() || null
            : undefined,
        // Travels with the run rather than with the accept: the copy can only
        // be taken at the moment a value is replaced, which is a click the
        // user makes later, from the grid, where this panel is long closed.
        preserveOriginals: selected?.requiresFields ? preserveOriginals : undefined,
        // Only the email check has stages. Sending them with any other run
        // would be recorded against a check that never reads them.
        stages: checkType === "email_verification" ? stagesForRun : undefined,
        // A flow preset's branches travel with the run, copied like the list.
        flow: checkType === "email_verification" ? activeEmailPreset?.flow ?? null : undefined,
        // And the preset itself, so the server runs what is saved, not what
        // this panel happened to have loaded.
        emailPresetId: checkType === "email_verification" ? activeEmailPreset?.id ?? null : undefined,
      });

      setJob(started);
      pollRef.current = setTimeout(() => poll(started.id), POLL_MS);
    } catch (startError: any) {
      // The server's refusals are written for the user — no brief chosen, not
      // enough credit — so they are shown as-is inside the panel rather than
      // flashed past in a toast.
      setError(
        startError?.message ??
          `The ${RUN_WORDS[mode].noun} run could not be started.`
      );
    } finally {
      setIsStarting(false);
    }
  };

  // ---------- Email stage presets ----------

  const activeEmailPreset = useMemo(
    () => emailPresets.find((preset) => preset.id === emailPresetId) ?? null,
    [emailPresets, emailPresetId]
  );

  /** Its own always, a system one only as an admin. */
  const canEditEmailPreset = (preset: EmailEnrichmentPreset) => !preset.isSystem || isAdmin;

  /** The stages the next run will use: the chosen preset's, or all of them. */
  const stagesForRun = useMemo(
    () => activeEmailPreset?.stages ?? emailStages.map((stage) => stage.key),
    [activeEmailPreset, emailStages]
  );

  const sortEmailPresets = (rows: EmailEnrichmentPreset[]) =>
    [...rows].sort(
      (a, b) =>
        Number(b.isDefault) - Number(a.isDefault) ||
        Number(b.isSystem) - Number(a.isSystem) ||
        a.name.localeCompare(b.name)
    );

  const openEmailPresetEditor = (
    preset: EmailEnrichmentPreset | null,
    from: "choose" | "manage"
  ) => {
    if (preset && !canEditEmailPreset(preset)) return;

    setEmailEditorId(preset?.id ?? null);
    setEmailEditorName(preset?.name ?? "");
    setEmailEditorDescription(preset?.description ?? "");
    setEmailEditorIsSystem(!!preset?.isSystem);
    // A new preset starts with every stage on: that is the search at its most
    // thorough, and switching stages off is the deliberate act.
    setEmailEditorStages(preset?.stages ?? emailStages.map((stage) => stage.key));

    // A preset saved as a flow opens as one. A new preset starts as a flow
    // that tries each source in turn and verifies every find; an existing list preset
    // opens as its list, and the Flow switch turns it into a flow.
    setEmailEditorFlow(
      (preset?.flow ? horizontalLayout(preset.flow) : null) ??
        (preset
          ? null
          : flowVerifyEachFind(
              emailStages.filter((stage) => stage.kind === "finder").map((stage) => stage.key),
              emailStages
            ))
    );
    setEmailEditorMode(preset && !preset.flow ? "list" : "flow");
    setEmailEditorError(null);
    setEmailEditorReturn(from);
    setEmailPresetNotice(null);
    setEmailPresetView("editor");
  };

  /**
   * Switching a stage on puts it at the end of the pipeline, not back in its
   * catalogue position: the user can then move it where they want, and a stage
   * silently inserting itself into the middle of an order somebody arranged
   * would be the more surprising of the two.
   */
  const toggleEmailEditorStage = (key: string) =>
    setEmailEditorStages((current) =>
      current.includes(key) ? current.filter((stage) => stage !== key) : [...current, key]
    );

  /** Moves one stage a place earlier or later in the pipeline. */
  const moveEmailEditorStage = (key: string, by: -1 | 1) =>
    setEmailEditorStages((current) => {
      const from = current.indexOf(key);
      const to = from + by;

      if (from < 0 || to < 0 || to >= current.length) return current;

      const next = [...current];
      next.splice(to, 0, ...next.splice(from, 1));

      return next;
    });

  /**
   * Drops `fromKey` into the slot `toKey` currently holds, which is what a
   * drag means: everything between the two shuffles up or down by one.
   */
  const moveEmailEditorStageTo = (fromKey: string, toKey: string) =>
    setEmailEditorStages((current) => {
      if (!fromKey || !toKey || fromKey === toKey) return current;

      const from = current.indexOf(fromKey);
      const to = current.indexOf(toKey);

      // Only within the pipeline. A stage not in the preset has no slot to be
      // dropped into, and the checkbox is how it gets one.
      if (from < 0 || to < 0) return current;

      const next = [...current];
      next.splice(to, 0, ...next.splice(from, 1));

      return next;
    });

  const endStageDrag = () => {
    setStageDragKey(null);
    setStageDragOverKey(null);
  };

  const saveEmailPresetEditor = async () => {
    const name = emailEditorName.trim();
    const description = emailEditorDescription.trim();

    if (!name) {
      setEmailEditorError("Give the preset a name.");
      return;
    }

    if (!description) {
      setEmailEditorError(
        "Describe what this preset is for — the description is what users read when they pick it."
      );
      return;
    }

    const savingFlow = emailEditorMode === "flow" ? emailEditorFlow : null;

    if (savingFlow) {
      const flowCheck = checkFlow(savingFlow, emailStages);

      if (flowCheck.errors.length > 0) {
        setEmailEditorError(flowCheck.errors.join(" "));
        return;
      }
    } else if (emailEditorStages.length === 0) {
      setEmailEditorError("Choose at least one stage. A preset with none could never find an address.");
      return;
    }

    setEmailEditorError(null);
    setIsSavingEmailPreset(true);

    const edited = emailPresets.find((preset) => preset.id === emailEditorId) ?? null;

    try {
      const saved = await saveEmailPreset(clientId, {
        id: emailEditorId ?? undefined,
        name,
        description,
        isSystem: isAdmin ? emailEditorIsSystem : false,
        // A flow's stage list is whatever its boxes use; the server works it
        // out again and keeps the two in step.
        stages: savingFlow ? flowStageKeys(savingFlow) : emailEditorStages,
        flow: savingFlow,
        // Which preset is the default is a separate decision, and saving a
        // reworded one must not quietly take it away.
        isDefault: edited?.isDefault ?? false,
      });

      setEmailPresets((current) => {
        const without = current.filter((preset) => preset.id !== saved.id);
        return sortEmailPresets(
          [...(saved.isDefault ? without.map((p) => ({ ...p, isDefault: false })) : without), saved]
        );
      });

      // A preset written from an empty list is the one the run will use.
      setEmailPresetId((current) => current ?? saved.id);

      setEmailPresetNotice(
        emailEditorId ? `“${saved.name}” updated.` : `“${saved.name}” created.`
      );
      setEmailPresetView(emailEditorReturn);
    } catch (saveError: any) {
      setEmailEditorError(saveError?.message ?? "The preset could not be saved.");
    } finally {
      setIsSavingEmailPreset(false);
    }
  };

  const removeEmailPreset = async (preset: EmailEnrichmentPreset) => {
    if (!canEditEmailPreset(preset)) return;

    if (!window.confirm(`Delete the preset "${preset.name}"? Runs already finished are unaffected.`)) {
      return;
    }

    try {
      await deleteEmailPreset(clientId, preset.id);

      const left = emailPresets.filter((row) => row.id !== preset.id);
      setEmailPresets(left);
      setEmailPresetId((current) => (current === preset.id ? left[0]?.id ?? null : current));
      setEmailPresetNotice(`“${preset.name}” deleted.`);
    } catch (deleteError: any) {
      setError(deleteError?.message ?? "The preset could not be deleted.");
    }
  };

  const makeEmailPresetDefault = async (preset: EmailEnrichmentPreset) => {
    if (preset.isSystem && !isAdmin) return;

    try {
      await setDefaultEmailPreset(clientId, preset.id);

      setEmailPresets((current) =>
        sortEmailPresets(current.map((row) => ({ ...row, isDefault: row.id === preset.id })))
      );

      setEmailPresetNotice(`“${preset.name}” is now the default.`);
    } catch (defaultError: any) {
      setError(defaultError?.message ?? "The default could not be changed.");
    }
  };

  /**
   * Asks the run to stop.
   *
   * Nothing is torn down here: the job keeps polling until the server says it
   * has stopped, because batches already with the provider are paid for and
   * still writing scores. The button goes quiet, the status says "Stopping…",
   * and the tiles carry on climbing until they don't.
   */
  const stop = async () => {
    if (!job || job.isFinished) return;

    setError(null);
    setIsStopping(true);

    try {
      await stopJob(clientId, job.id);
    } catch (stopError: any) {
      setError(stopError?.message ?? "The run could not be stopped.");
    } finally {
      setIsStopping(false);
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
    (!selected?.requiresFields || selectedFields.length > 0) &&
    // The integrity check is never sent an empty list: the server reads one
    // as "the whole record", so a user who had just cleared every box would
    // get the widest run of all back from the narrowest selection.
    (checkType !== "data_integrity" || integrityFields.length > 0);

  const progress = useMemo(() => {
    if (!job || job.contactCount === 0) return 0;
    return Math.round((job.processedCount / job.contactCount) * 100);
  }, [job]);


  const contactCount = contactIds.length;
  const plural = contactCount === 1 ? "" : "s";
  const needsFields = !!selected?.requiresFields;
  const noFieldsYet =
    (needsFields && selectedFields.length === 0) ||
    (checkType === "data_integrity" && integrityFields.length === 0);

  /**
   * The preset section only exists for the check that has presets, so every
   * other check keeps the plain run footer whatever the section was last
   * left showing.
   */
  const presetSection: SavedItemView =
    mode !== "validate" && needsFields ? presetView : "choose";

  /** The email search is the only check with stages, and so with stage presets. */
  const needsEmailPreset = mode !== "validate" && checkType === "email_verification";
  const emailPresetSection: SavedItemView = needsEmailPreset ? emailPresetView : "choose";

  /**
   * The Find emails panel in its narrow form: one question with its answer
   * under it. Only managing the workflows or editing one takes the full
   * width, because only those two are working on the workflows themselves
   * rather than on the run being set up.
   */
  const compactEmailPanel = needsEmailPreset && emailPresetSection === "choose";

  /**
   * The Enrich panel in the same narrow form. It widens for the same two
   * faces, and for the column picker, which is the only part of choosing a
   * run that needs two columns of its own.
   */
  const compactEnrichPanel =
    needsFields && presetSection === "choose" && !isCustomSelection;


  // The flow editor needs room to draw, so the panel goes full screen while it is open.
  const flowEditorOpen =
    emailPresetSection === "editor" && emailEditorMode === "flow" && !!emailEditorFlow;

  /** Target Audience Match is the only check that scores against a brief. */
  const needsBrief = mode === "validate" && checkType === "contact_fit";
  const briefSection: SavedItemView = needsBrief ? briefView : "choose";

  /** And Validate, which widens only for the brief manager and the editor. */
  const compactValidatePanel = mode === "validate" && briefSection === "choose";

  // Only one section can be open at a time — they belong to different checks,
  // and only one check runs — so the footer follows whichever is not on its
  // chooser.
  const managedKind: "preset" | "email" | "brief" =
    presetSection !== "choose"
      ? "preset"
      : emailPresetSection !== "choose"
        ? "email"
        : "brief";

  const managedView: SavedItemView =
    presetSection !== "choose"
      ? presetSection
      : emailPresetSection !== "choose"
        ? emailPresetSection
        : briefSection;

  const isSavingManaged =
    managedKind === "preset"
      ? isSavingPreset
      : managedKind === "email"
        ? isSavingEmailPreset
        : isSavingBrief;

  // ---------- The picker, in groups ----------
  //
  // At 520px the column list could only be one flat scroll. The wide panel
  // puts it in its own column beside the settings, which is room enough to
  // sort the rows the way a user thinks of them — the person, their employer,
  // your own attributes — and to tab straight to one of the three.
  const groupedFields = (search: string, filter: FieldGroupKey | "all") => {
    const defs: { key: FieldGroupKey; title: string; note: string }[] = [
      { key: "contact", title: "Contact", note: "About the person" },
      { key: "company", title: "Company", note: "About their employer" },
      { key: "custom", title: "Custom attributes", note: "Your own fields" },
    ];

    const rows = matchingFields(search);

    return defs
      .filter((def) => filter === "all" || filter === def.key)
      .map((def) => ({
        ...def,
        items: rows.filter((field) =>
          field.isCustom
            ? def.key === "custom"
            : field.key.startsWith("company") || field.key === "website"
              ? def.key === "company"
              : def.key === "contact"
        ),
      }))
      .filter((group) => group.items.length > 0);
  };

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

        {/* Printed as the server wrote it. This used to rewrite "Prospeo" to
            "Stage 1" and "Hunter" to "Stage 3" on the way past, because the
            description named our suppliers; the description no longer does,
            and the hard-coded numbers would be wrong anyway now that a preset
            decides what order the stages run in. */}
        <span style={{ fontSize: 13, color: "#56625a", lineHeight: 1.5 }}>
          {type.description}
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

  const renderFieldTile = (
    field: EnhancementField,
    chosen: string[],
    onToggle: (key: string) => void,
    locked: boolean
  ) => {
    const isSelected = chosen.includes(field.key);
    // At the ceiling the unselected tiles go quiet rather than disappearing,
    // so the limit explains itself instead of the list seeming to break.
    const isBlocked = !isSelected && chosen.length >= MAX_ENHANCEMENT_FIELDS;
    const isLocked = locked || isBlocked;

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
          cursor: isLocked ? "not-allowed" : "pointer",
          opacity: isBlocked ? 0.45 : 1,
        }}
      >
        <input
          type="checkbox"
          checked={isSelected}
          disabled={isLocked}
          onChange={() => onToggle(field.key)}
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

  /**
   * What a selection holds, at a glance — and, where the selection is the
   * user's own to change, a way to take one back off without hunting for its
   * tile in the list below.
   */
  const renderChipTray = (
    keys: string[],
    onRemove: ((key: string) => void) | null,
    empty: string
  ) => (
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
      {keys.length === 0 ? (
        <span style={{ fontSize: 13, color: "#56625a", padding: "6px 4px" }}>{empty}</span>
      ) : (
        chipsFor(keys).map((chip) => (
          <span
            key={chip.key}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: onRemove ? "2px 4px 2px 12px" : "6px 12px",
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

            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(chip.key)}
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
            )}
          </span>
        ))
      )}
    </div>
  );

  /**
   * Search, the group tabs and the grouped tiles: the same picker whether the
   * columns are being chosen for one run or saved into a preset, so the two
   * cannot drift into behaving differently.
   */
  const renderColumnPicker = (opts: {
    chosen: string[];
    onToggle: (key: string) => void;
    search: string;
    onSearch: (value: string) => void;
    group: FieldGroupKey | "all";
    onGroup: (group: FieldGroupKey | "all") => void;
    locked: boolean;
  }) => {
    const groups = groupedFields(opts.search, opts.group);

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {/* Search and the group tabs on one line: both narrow the same list,
            and the tabs are the quick version of the search. */}
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <label
            style={{
              flex: "1 1 200px",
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
              value={opts.search}
              onChange={(e) => opts.onSearch(e.target.value)}
              placeholder="Search columns, including custom attributes…"
              aria-label="Search columns"
              disabled={opts.locked}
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
              const isActive = opts.group === tab.key;

              return (
                <button
                  key={tab.key}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => opts.onGroup(tab.key)}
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

        {/* No inner scroll: the list is as tall as it needs to be and the
            panel is the only thing that scrolls. Two scrollbars one inside
            the other meant the rows a search had matched could sit below the
            fold of a box that itself sat below the fold. */}
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {isLoadingFields && (
            <div style={{ padding: "12px 2px", fontSize: 13, color: "#56625a" }}>
              Loading columns…
            </div>
          )}

          {!isLoadingFields && groups.length === 0 && (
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

          {groups.map((group) => (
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
                  gridTemplateColumns: "repeat(auto-fill, minmax(min(220px, 100%), 1fr))",
                  gap: 8,
                }}
              >
                {group.items.map((field) =>
                  renderFieldTile(field, opts.chosen, opts.onToggle, opts.locked)
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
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

  // ---------- The preset section ----------
  //
  // Three faces of the same box: the preset this run will use, the list of
  // all of them, and one open for editing. They take over the box rather
  // than opening a dialog over it, because each of them is about the run
  // being set up behind it, which a dialog would cover.

  /** A small green-outlined button, for the actions beside a saved item. */
  const actionButtonStyle = (disabled: boolean): React.CSSProperties => ({
    height: 38,
    padding: "0 14px",
    borderRadius: 9,
    border: "1px solid #cfd9cb",
    background: "#fff",
    fontFamily: "inherit",
    fontSize: 13,
    fontWeight: 600,
    color: "#2e7d32",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.45 : 1,
  });

  /** A plain green text button, for the small actions beside a heading. */
  const linkButtonStyle = (disabled: boolean): React.CSSProperties => ({
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    padding: 0,
    border: "none",
    background: "transparent",
    fontFamily: "inherit",
    fontSize: 12.5,
    fontWeight: 600,
    color: "#2e7d32",
    whiteSpace: "nowrap",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.45 : 1,
  });

  /** The "System" / "Default" marks on a preset's or a brief's name. */
  const renderTag = (text: string, system: boolean) => (
    <span
      key={text}
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "2px 8px",
        borderRadius: 999,
        border: `1px solid ${system ? "#bcdcbe" : "#dfe6dc"}`,
        background: system ? "#eef6ea" : "#f6f8f5",
        fontSize: 11.5,
        fontWeight: 600,
        color: system ? "#2b6c2e" : "#56625a",
        whiteSpace: "nowrap",
      }}
    >
      {text}
    </span>
  );

  /** The keep-originals tick. Locked to whatever the preset was saved with. */
  const renderKeepOriginals = (
    checked: boolean,
    onChange: ((value: boolean) => void) | null
  ) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <label
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          fontSize: 13,
          color: "#1f2a1f",
          cursor: onChange ? "pointer" : "default",
        }}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={!onChange}
          onChange={(e) => onChange?.(e.target.checked)}
          style={{ width: 16, height: 16, margin: 0, accentColor: "#2e7d32" }}
        />
        <span style={{ fontWeight: 600 }}>Keep the original values</span>
      </label>

      <span style={{ fontSize: 12, lineHeight: 1.5, color: "#56625a" }}>
        When you accept a correction, what the column held before is kept in an “Original
        …” column — tick it on in the grid’s Columns panel to see them. A column enriched
        before keeps the copy it already has, so the oldest value is never lost.
      </span>
    </div>
  );

  /**
   * The "choose / manage" tabs, and the box they sit on.
   *
   * Both halves of the panel keep their saved things this way: the active tab
   * merges into the box below it, so choosing one for this run and keeping
   * the list of them read as one surface rather than as two steps.
   */
  const renderManagedSection = (opts: {
    chooseLabel: string;
    manageLabel: string;
    ariaLabel: string;
    view: SavedItemView;
    /** Which tab an open editor belongs under. */
    editorFrom: "choose" | "manage";
    onPick: (view: "choose" | "manage") => void;
    children: React.ReactNode;
  }) => (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div
        role="tablist"
        aria-label={opts.ariaLabel}
        style={{ display: "flex", alignItems: "flex-end", gap: 4 }}
      >
        {[
          { key: "choose" as const, label: opts.chooseLabel },
          { key: "manage" as const, label: opts.manageLabel },
        ].map((tab) => {
          const isActive =
            opts.view === "editor" ? opts.editorFrom === tab.key : opts.view === tab.key;

          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              disabled={isRunning}
              onClick={() => opts.onPick(tab.key)}
              style={{
                position: "relative",
                zIndex: 1,
                marginBottom: -1,
                padding: "10px 16px",
                border: `1px solid ${isActive ? "#dfe6dc" : "transparent"}`,
                borderBottomColor: isActive ? "#fff" : "transparent",
                borderRadius: "10px 10px 0 0",
                background: isActive ? "#fff" : "transparent",
                fontFamily: "inherit",
                fontSize: 13,
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: "0.06em",
                color: isActive ? "#1b5e20" : "#56625a",
                cursor: isRunning ? "not-allowed" : "pointer",
                opacity: isRunning ? 0.5 : 1,
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div
        style={{
          padding: 18,
          border: "1px solid #dfe6dc",
          borderRadius: "0 10px 10px 10px",
          background: "#fff",
        }}
      >
        {opts.children}
      </div>
    </div>
  );

  /** The preset a run will use, and what it is about to do. */
  /**
   * One saved enrichment task as a card.
   *
   * Same shape as the email workflows, for the same reason: what a task
   * covers is the decision, and a name in a dropdown does not say what gets
   * written. `radio` is off for the account's own presets, which are picked
   * from the dropdown under the cards.
   */
  const renderEnrichTaskCard = (preset: EnrichmentPreset, opts?: { radio?: boolean }) => {
    const withRadio = opts?.radio !== false;
    const isSelected = preset.id === activePresetId;
    const editable = canEditPreset(preset);

    return (
      <div
        key={preset.id}
        role={withRadio ? "presentation" : undefined}
        onClick={withRadio && !isRunning ? () => applyPreset(preset) : undefined}
        style={{
          // A point less padding under the thicker selected border, so the
          // card does not grow by a pixel as it is picked.
          padding: isSelected ? 13 : 14,
          borderRadius: 12,
          border: `${isSelected ? 2 : 1}px solid ${isSelected ? "#4caf50" : "#dfe6dc"}`,
          background: isSelected ? "#f1f8ee" : "#fff",
          cursor: withRadio ? (isRunning ? "not-allowed" : "pointer") : "default",
          opacity: isRunning ? 0.7 : 1,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          {withRadio && (
            <input
              type="radio"
              name="enrich-task"
              aria-label={preset.name}
              checked={isSelected}
              disabled={isRunning}
              onChange={() => applyPreset(preset)}
              style={{
                width: 16,
                height: 16,
                margin: "3px 0 0",
                flexShrink: 0,
                accentColor: "#2e7d32",
              }}
            />
          )}

          <div style={{ flex: "1 1 auto", minWidth: 0 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
                marginBottom: 4,
              }}
            >
              <span style={{ fontSize: 14.5, fontWeight: 600, color: "#1f2a1f" }}>
                {preset.name}
              </span>

              {preset.isDefault && renderTag("Default", false)}
            </div>

            <span style={{ fontSize: 12.5, lineHeight: 1.5, color: "#56625a" }}>
              {preset.description ||
                `${preset.fields.length} column${
                  preset.fields.length === 1 ? "" : "s"
                } · no description was saved for this task.`}
            </span>
          </div>

          {editable && (
            <button
              type="button"
              disabled={isRunning}
              onClick={(e) => {
                e.stopPropagation();
                openPresetEditor(preset, "choose");
              }}
              style={{ ...linkButtonStyle(isRunning), flexShrink: 0, marginTop: 1 }}
            >
              ✎ Edit
            </button>
          )}
        </div>

        {/* What the picked one will actually write. Only on the picked one:
            on the rest it is a column list for a run nobody asked for. */}
        {isSelected && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 10,
              marginTop: 10,
              paddingTop: 10,
              borderTop: "1px solid #dceadd",
              fontSize: 12.5,
              color: "#2b6c2e",
            }}
          >
            <span>{includedSummary(preset.fields)}</span>

            {editable && (
              <button
                type="button"
                disabled={isRunning}
                onClick={(e) => {
                  e.stopPropagation();
                  openPresetEditor(preset, "choose");
                }}
                style={linkButtonStyle(isRunning)}
              >
                ⇄ Edit columns
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  /**
   * The columns a task covers, named: "Included · Name, Job title …".
   *
   * Four of them and a count for the rest — the whole list of twelve would
   * wrap to three lines inside a card and bury the name it belongs to.
   */
  const includedSummary = (keys: string[]) => {
    const shown = chipsFor(keys.slice(0, 4)).map((chip) => chip.label);
    const extra = keys.length - shown.length;

    if (keys.length === 0) return "No columns saved for this task.";

    return `Included · ${shown.join(", ")}${extra > 0 ? ` +${extra} more` : ""}`;
  };

  /**
   * The task this run will do.
   *
   * Compact on purpose: picking a task is one question, and the column
   * picker — which needs two columns of its own — is a click away behind
   * "Choose your own columns", which is also what takes the panel to full
   * width.
   */
  const renderEnrichTaskChooser = () => {
    const systemPresets = presets.filter((preset) => preset.isSystem);
    const accountPresets = presets.filter((preset) => !preset.isSystem);
    const accountSelected = activePreset && !activePreset.isSystem ? activePreset : null;

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {presetNotice && (
          <div
            style={{
              padding: "9px 12px",
              borderRadius: 9,
              border: "1px solid #dceadd",
              background: "#f1f8ee",
              fontSize: 12.5,
              color: "#2b6c2e",
            }}
          >
            {presetNotice}
          </div>
        )}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 600, color: "#1f2a1f" }}>
            Choose a task
          </h3>

          <button
            type="button"
            disabled={isRunning}
            onClick={() => {
              setPresetNotice(null);
              setPresetView("manage");
            }}
            style={linkButtonStyle(isRunning)}
          >
            Manage presets
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {systemPresets.map((preset) => renderEnrichTaskCard(preset))}

          {systemPresets.length === 0 && (
            <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "#56625a" }}>
              {isLoadingPresets
                ? "Loading tasks…"
                : "No shared tasks are set up for this account yet. Pick one of your own below, or choose your own columns."}
            </p>
          )}
        </div>

        {/* The way out of the presets: it empties the form and opens the
            column picker, which is the one face of this panel that needs the
            full width. */}
        <button
          type="button"
          disabled={isRunning}
          onClick={chooseCustomSelection}
          style={{ ...linkButtonStyle(isRunning), alignSelf: "flex-start", fontSize: 13 }}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 7h10M3 12h7M3 17h10" />
            <path d="M16 9l3 3-3 3" />
          </svg>
          Choose your own columns
        </button>

        {/* The account's own, in a dropdown: there can be any number of them,
            and a list that grows without a ceiling would push the shared
            tasks off the top of the panel. */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: "#56625a" }}>
            Account presets
          </span>

          <select
            value={accountSelected ? String(accountSelected.id) : ""}
            aria-label="Account presets"
            disabled={isRunning || accountPresets.length === 0}
            onChange={(e) => {
              const chosen = accountPresets.find(
                (preset) => String(preset.id) === e.target.value
              );
              // Clearing it falls back to a shared task rather than to an
              // empty form: emptying the form is what the link above is for.
              if (chosen) applyPreset(chosen);
              else {
                const fallback =
                  systemPresets.find((preset) => preset.isDefault) ?? systemPresets[0];
                if (fallback) applyPreset(fallback);
                else chooseCustomSelection();
              }
            }}
            style={{
              height: 42,
              padding: "0 10px",
              borderRadius: 10,
              border: "1px solid #cfd9cb",
              background: isRunning || accountPresets.length === 0 ? "#f6f8f5" : "#fff",
              fontFamily: "inherit",
              fontSize: 13.5,
              color: "#1f2a1f",
              cursor: isRunning || accountPresets.length === 0 ? "not-allowed" : "pointer",
            }}
          >
            <option value="">
              {accountPresets.length === 0
                ? "No saved presets yet"
                : "Choose a saved preset"}
            </option>

            {accountPresets.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.name} · {preset.fields.length} column
                {preset.fields.length === 1 ? "" : "s"}
                {preset.isDefault ? " · default" : ""}
              </option>
            ))}
          </select>

          {accountSelected && renderEnrichTaskCard(accountSelected, { radio: false })}
        </div>

        {renderNote(
          <>
            <strong style={{ color: "#1f2a1f" }}>
              {contactCount} contact{plural} selected
            </strong>
            <br />
            A column that already has a value is checked rather than overwritten — you
            will see each proposal beside the value it would replace, and nothing is
            written until you accept it.
          </>
        )}
      </div>
    );
  };

  /**
   * The custom column picker, at full width: the columns on the left, the
   * instruction that goes with them on the right.
   *
   * Reached from "Choose your own columns" rather than being the panel's
   * front page, because a run from a saved task is the common one and a
   * picker of every column in the account is not a thing to land on.
   */
  const renderCustomColumns = () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 600, color: "#1f2a1f" }}>
          Your own columns
        </h3>

        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          {selectedFields.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedFields([])}
              disabled={isRunning}
              style={linkButtonStyle(isRunning)}
            >
              Clear selection
            </button>
          )}

          {presets.length > 0 && (
            <button
              type="button"
              disabled={isRunning}
              onClick={() => {
                const back =
                  presets.find((preset) => preset.id === lastPresetRef.current) ??
                  presets.find((preset) => preset.isDefault) ??
                  presets[0];
                if (back) applyPreset(back);
              }}
              style={linkButtonStyle(isRunning)}
            >
              ← Back to tasks
            </button>
          )}
        </div>
      </div>

      <div className="validation-run-panel-columns" style={columnsStyle}>
        {/* ---------- What the run covers ---------- */}
        <div
          className="validation-run-panel-left"
          style={{ flex: "1 1 0", minWidth: 0, display: "flex", flexDirection: "column", gap: 12 }}
        >
          <h3 style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: "#26392b" }}>
            Columns to fill or check{" "}
            <span style={{ fontWeight: 400, color: "#56625a" }}>
              ({selectedFields.length} selected)
            </span>
          </h3>

          {renderChipTray(
            selectedFields,
            isRunning ? null : toggleField,
            "Pick at least one column below."
          )}

          {renderColumnPicker({
            chosen: selectedFields,
            onToggle: toggleField,
            search: fieldSearch,
            onSearch: setFieldSearch,
            group: fieldGroupFilter,
            onGroup: setFieldGroupFilter,
            locked: isRunning,
          })}

          {renderKeepOriginals(preserveOriginals, isRunning ? null : setPreserveOriginals)}
        </div>

        <div className="validation-run-panel-divider" style={dividerStyle} />

        {/* ---------- What it is for, in words ---------- */}
        <div
          className="validation-run-panel-right"
          style={{ flex: "1 1 0", minWidth: 0, display: "flex", flexDirection: "column", gap: 14 }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div
              style={{
                display: "flex",
                alignItems: "baseline",
                justifyContent: "space-between",
                gap: 10,
              }}
            >
              <label
                htmlFor="enrich-instructions"
                style={{ fontSize: 13.5, fontWeight: 600, color: "#26392b" }}
              >
                Additional instructions{" "}
                <span style={{ fontWeight: 400, color: "#56625a" }}>— optional</span>
              </label>
            </div>

            <textarea
              id="enrich-instructions"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              disabled={isRunning}
              rows={7}
              placeholder={
                "e.g. Use the company's own website as the source wherever you can. " +
                "For industry, use one or two words. Leave a column alone if you " +
                "cannot find solid evidence for it."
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
                background: "#fff",
                boxSizing: "border-box",
                resize: "vertical",
              }}
            />

            <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: "#56625a" }}>
              Tell the AI how to research, in your own words. It applies to every column
              you pick.
            </p>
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
        </div>
      </div>
    </div>
  );

  /** The tasks, or the column picker a run of your own columns needs. */
  const renderPresetChooser = () =>
    isCustomSelection ? renderCustomColumns() : renderEnrichTaskChooser();

  /** Every preset this account can run, and what may be done to each. */
  const renderPresetManager = () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 600, color: "#1f2a1f" }}>
            Enrichment presets
          </h3>
          <span style={{ fontSize: 12, color: "#56625a" }}>
            A preset saves a set of columns and an instruction so you can reuse it.
            {isAdmin
              ? " A system preset is shared with every account."
              : " System presets are maintained by an admin."}
          </span>
        </div>

        <button
          type="button"
          onClick={() => openPresetEditor(null, "manage")}
          disabled={isRunning}
          style={{
            ...defaultButtonStyle,
            height: 40,
            padding: "0 16px",
            cursor: isRunning ? "not-allowed" : "pointer",
            opacity: isRunning ? 0.5 : 1,
          }}
        >
          + New preset
        </button>
      </div>

      {presetNotice && (
        <div
          style={{
            padding: "9px 12px",
            borderRadius: 9,
            border: "1px solid #dceadd",
            background: "#f1f8ee",
            fontSize: 12.5,
            color: "#2b6c2e",
          }}
        >
          {presetNotice}
        </div>
      )}

      {isLoadingPresets && presets.length === 0 ? (
        <div style={{ fontSize: 13, color: "#56625a" }}>Loading presets…</div>
      ) : presets.length === 0 ? (
        <div
          style={{
            padding: 18,
            borderRadius: 10,
            border: "1px dashed #cfd9cb",
            fontSize: 13,
            lineHeight: 1.55,
            color: "#56625a",
          }}
        >
          No presets yet. Create one from the columns you find yourself picking every time.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {presets.map((preset) => {
            const editable = canEditPreset(preset);

            return (
              <div
                key={preset.id}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: 14,
                  flexWrap: "wrap",
                  padding: 14,
                  borderRadius: 10,
                  border: "1px solid #dfe6dc",
                  background: "#fff",
                }}
              >
                <div style={{ flex: "1 1 260px", minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <strong style={{ fontSize: 14, color: "#1f2a1f" }}>{preset.name}</strong>
                    {preset.isSystem && renderTag("System", true)}
                    {preset.isDefault && renderTag("Default", false)}
                  </div>

                  <span style={{ fontSize: 12.5, lineHeight: 1.5, color: "#3d473f" }}>
                    {preset.description || "No description."}
                  </span>

                  <span style={{ fontSize: 12, color: "#56625a" }}>
                    {preset.fields.length} column{preset.fields.length === 1 ? "" : "s"}
                    {preset.keepOriginal ? " · keeps the original values" : ""}
                  </span>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                  {editable ? (
                    <>
                      <button
                        type="button"
                        onClick={() => openPresetEditor(preset, "manage")}
                        disabled={isRunning}
                        style={actionButtonStyle(isRunning)}
                      >
                        Edit
                      </button>

                      <button
                        type="button"
                        onClick={() => void removePreset(preset)}
                        disabled={isRunning}
                        style={{
                          ...actionButtonStyle(isRunning),
                          color: "#b3261e",
                          borderColor: "#eccfcc",
                        }}
                      >
                        Delete
                      </button>
                    </>
                  ) : (
                    <span style={{ fontSize: 12, color: "#56625a" }}>Managed by admin</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  /** One preset, open for editing. The run behind it is left alone until it is saved. */
  const renderPresetEditor = () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 600, color: "#1f2a1f" }}>
          {editorPresetId ? "Edit preset" : "Create preset"}
        </h3>
        <span style={{ fontSize: 12, color: "#56625a" }}>
          Save the columns and instructions you want to use again.
        </span>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(280px, 100%), 1fr))",
          gap: 18,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label
            htmlFor="preset-editor-name"
            style={{ fontSize: 13.5, fontWeight: 600, color: "#26392b" }}
          >
            Preset name
          </label>

          <input
            id="preset-editor-name"
            value={editorName}
            onChange={(e) => setEditorName(e.target.value.slice(0, 80))}
            maxLength={80}
            placeholder="e.g. Employment research"
            style={{
              height: 42,
              padding: "0 12px",
              borderRadius: 10,
              border: "1px solid #cfd9cb",
              fontFamily: "inherit",
              fontSize: 13.5,
              color: "#1f2a1f",
              background: "#fff",
              boxSizing: "border-box",
            }}
          />

          {/* Only an admin is offered this, and only an admin may save it —
              the server refuses the flag from anybody else. */}
          {isAdmin && (
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 13,
                color: "#1f2a1f",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={editorIsSystem}
                onChange={(e) => setEditorIsSystem(e.target.checked)}
                style={{ width: 16, height: 16, margin: 0, accentColor: "#2e7d32" }}
              />
              <span style={{ fontWeight: 600 }}>System preset</span>
              <span style={{ fontSize: 12, color: "#56625a" }}>
                Shared with every account. Only admins can edit.
              </span>
            </label>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label
            htmlFor="preset-editor-description"
            style={{ fontSize: 13.5, fontWeight: 600, color: "#26392b" }}
          >
            Description{" "}
            <span style={{ fontWeight: 400, color: "#56625a" }}>— visible to users</span>
          </label>

          <textarea
            id="preset-editor-description"
            value={editorDescription}
            onChange={(e) => setEditorDescription(e.target.value.slice(0, 500))}
            maxLength={500}
            rows={3}
            placeholder="Describe what this preset does, in a sentence."
            style={{
              width: "100%",
              padding: "10px 12px",
              borderRadius: 10,
              border: "1px solid #cfd9cb",
              fontFamily: "inherit",
              fontSize: 13,
              lineHeight: 1.55,
              color: "#1f2a1f",
              background: "#fff",
              boxSizing: "border-box",
              resize: "vertical",
            }}
          />
        </div>
      </div>

      <div className="validation-run-panel-columns" style={columnsStyle}>
        <div
          className="validation-run-panel-left"
          style={{ flex: "1 1 0", minWidth: 0, display: "flex", flexDirection: "column", gap: 12 }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <h4 style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: "#26392b" }}>
              Columns to fill or check{" "}
              <span style={{ fontWeight: 400, color: "#56625a" }}>
                ({editorFields.length} selected)
              </span>
            </h4>

            {editorFields.length > 0 && (
              <button
                type="button"
                onClick={() => setEditorFields([])}
                style={{
                  padding: 0,
                  border: 0,
                  background: "transparent",
                  fontFamily: "inherit",
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#2e7d32",
                  cursor: "pointer",
                }}
              >
                Clear selection
              </button>
            )}
          </div>

          {renderChipTray(editorFields, toggleEditorField, "Pick the columns this preset runs.")}

          {renderColumnPicker({
            chosen: editorFields,
            onToggle: toggleEditorField,
            search: editorSearch,
            onSearch: setEditorSearch,
            group: editorGroupFilter,
            onGroup: setEditorGroupFilter,
            locked: false,
          })}
        </div>

        <div className="validation-run-panel-divider" style={dividerStyle} />

        <div
          className="validation-run-panel-right"
          style={{ flex: "1 1 0", minWidth: 0, display: "flex", flexDirection: "column", gap: 12 }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <label
              htmlFor="preset-editor-instructions"
              style={{ fontSize: 13.5, fontWeight: 600, color: "#26392b" }}
            >
              Additional instructions{" "}
              <span style={{ fontWeight: 400, color: "#56625a" }}>— optional</span>
            </label>
          </div>

          <textarea
            id="preset-editor-instructions"
            value={editorInstructions}
            onChange={(e) => setEditorInstructions(e.target.value)}
            rows={9}
            placeholder="Tell the AI how to research these columns."
            style={{
              width: "100%",
              padding: "12px 14px",
              borderRadius: 10,
              border: "1px solid #cfd9cb",
              fontSize: 13,
              lineHeight: 1.6,
              fontFamily: "inherit",
              color: "#1f2a1f",
              background: "#fff",
              boxSizing: "border-box",
              resize: "vertical",
            }}
          />

          <span style={{ fontSize: 12, color: "#56625a" }}>
            Saved together with the selected columns. Without one, the run goes only on the
            column names.
          </span>

          {renderKeepOriginals(editorKeepOriginal, setEditorKeepOriginal)}
        </div>
      </div>

      {editorError && (
        <div
          style={{
            padding: "10px 14px",
            borderRadius: 8,
            border: "1px solid #fecaca",
            background: "#fef2f2",
            color: "#b91c1c",
            fontSize: 13,
            lineHeight: 1.5,
          }}
        >
          {editorError}
        </div>
      )}
    </div>
  );

  // ---------- The brief section ----------
  //
  // The same three faces as the presets. A brief used to be written under
  // Settings, two pages away from the check that scores against it — which
  // meant finding out mid-run that the audience was never described.

  /** The brief this run will score against, and what it says. */
  /** Every brief this account can score against, and what may be done to each. */
  const renderBriefManager = () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 600, color: "#1f2a1f" }}>
            Targeting briefs
          </h3>
          <span style={{ fontSize: 12, color: "#56625a" }}>
            A brief says which companies belong in the audience and which job titles. The
            more precisely it says what should <em>fail</em>, the more useful the scores are.
            {isAdmin
              ? " A system brief is shared with every account."
              : " System briefs are maintained by an admin."}
          </span>
        </div>

        <button
          type="button"
          onClick={() => openBriefEditor(null, "manage")}
          disabled={isRunning}
          style={{
            ...defaultButtonStyle,
            height: 40,
            padding: "0 16px",
            cursor: isRunning ? "not-allowed" : "pointer",
            opacity: isRunning ? 0.5 : 1,
          }}
        >
          + New brief
        </button>
      </div>

      {briefNotice && (
        <div
          style={{
            padding: "9px 12px",
            borderRadius: 9,
            border: "1px solid #dceadd",
            background: "#f1f8ee",
            fontSize: 12.5,
            color: "#2b6c2e",
          }}
        >
          {briefNotice}
        </div>
      )}

      {briefs.length === 0 ? (
        <div
          style={{
            padding: 18,
            borderRadius: 10,
            border: "1px dashed #cfd9cb",
            fontSize: 13,
            lineHeight: 1.55,
            color: "#56625a",
          }}
        >
          No briefs yet. Write one describing the audience you are buying this data for.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {briefs.map((brief) => {
            const editable = canEditBrief(brief);

            return (
              <div
                key={brief.id}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: 14,
                  flexWrap: "wrap",
                  padding: 14,
                  borderRadius: 10,
                  border: "1px solid #dfe6dc",
                  background: "#fff",
                }}
              >
                <div
                  style={{
                    flex: "1 1 260px",
                    minWidth: 0,
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <strong style={{ fontSize: 14, color: "#1f2a1f" }}>{brief.name}</strong>
                    {renderTag(brief.isSystem ? "System brief" : "User brief", brief.isSystem)}
                    {brief.isDefault && renderTag("Default", false)}
                  </div>

                  <span style={{ fontSize: 12.5, lineHeight: 1.5, color: "#3d473f" }}>
                    {brief.description || "No description."}
                  </span>

                  {/* The opening of the brief itself, so two briefs with
                      similar names can still be told apart at a glance. */}
                  {editable && (
                    <span
                      style={{
                        fontSize: 12,
                        lineHeight: 1.5,
                        color: "#56625a",
                        overflow: "hidden",
                        display: "-webkit-box",
                        WebkitBoxOrient: "vertical",
                        WebkitLineClamp: 2,
                      }}
                    >
                      {brief.briefText.slice(0, 220)}
                      {brief.briefText.length > 220 ? "…" : ""}
                    </span>
                  )}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                  {editable ? (
                    <>
                      {!brief.isDefault && (
                        <button
                          type="button"
                          onClick={() => void makeBriefDefault(brief)}
                          disabled={isRunning}
                          style={{ ...actionButtonStyle(isRunning), color: "#56625a" }}
                        >
                          Make default
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => openBriefEditor(brief, "manage")}
                        disabled={isRunning}
                        style={actionButtonStyle(isRunning)}
                      >
                        Edit
                      </button>

                      <button
                        type="button"
                        onClick={() => void removeBrief(brief)}
                        disabled={isRunning}
                        style={{
                          ...actionButtonStyle(isRunning),
                          color: "#b3261e",
                          borderColor: "#eccfcc",
                        }}
                      >
                        Delete
                      </button>
                    </>
                  ) : (
                    <span style={{ fontSize: 12, color: "#56625a" }}>Managed by admin</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  /** One brief, open for editing. The run behind it is left alone until it is saved. */
  const renderBriefEditor = () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 600, color: "#1f2a1f" }}>
          {briefEditorId ? "Edit brief" : "New brief"}
        </h3>
        <span style={{ fontSize: 12, color: "#56625a" }}>
          Write it as instructions to a researcher. Listing what should fail — agencies,
          suppliers, venues, companies that merely attend — is what stops everything scoring
          80 and above.
        </span>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(280px, 100%), 1fr))",
          gap: 18,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label
            htmlFor="brief-editor-name"
            style={{ fontSize: 13.5, fontWeight: 600, color: "#26392b" }}
          >
            Brief name
          </label>

          <input
            id="brief-editor-name"
            value={briefEditorName}
            onChange={(e) => setBriefEditorName(e.target.value.slice(0, 200))}
            maxLength={200}
            placeholder="e.g. Event organisers — attendee data"
            style={{
              height: 42,
              padding: "0 12px",
              borderRadius: 10,
              border: "1px solid #cfd9cb",
              fontFamily: "inherit",
              fontSize: 13.5,
              color: "#1f2a1f",
              background: "#fff",
              boxSizing: "border-box",
            }}
          />

          {/* Only an admin is offered this, and only an admin may save it —
              the server refuses the flag from anybody else. */}
          {isAdmin && (
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 13,
                color: "#1f2a1f",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={briefEditorIsSystem}
                onChange={(e) => setBriefEditorIsSystem(e.target.checked)}
                style={{ width: 16, height: 16, margin: 0, accentColor: "#2e7d32" }}
              />
              <span style={{ fontWeight: 600 }}>System brief</span>
              <span style={{ fontSize: 12, color: "#56625a" }}>
                Shared with every account. Only admins can edit.
              </span>
            </label>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label
            htmlFor="brief-editor-description"
            style={{ fontSize: 13.5, fontWeight: 600, color: "#26392b" }}
          >
            Description{" "}
            <span style={{ fontWeight: 400, color: "#56625a" }}>— visible to users</span>
          </label>

          <textarea
            id="brief-editor-description"
            value={briefEditorDescription}
            onChange={(e) => setBriefEditorDescription(e.target.value.slice(0, 500))}
            maxLength={500}
            rows={3}
            placeholder="Say which audience this brief describes, in a sentence."
            style={{
              width: "100%",
              padding: "10px 12px",
              borderRadius: 10,
              border: "1px solid #cfd9cb",
              fontFamily: "inherit",
              fontSize: 13,
              lineHeight: 1.55,
              color: "#1f2a1f",
              background: "#fff",
              boxSizing: "border-box",
              resize: "vertical",
            }}
          />
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <label
          htmlFor="brief-editor-text"
          style={{ fontSize: 13.5, fontWeight: 600, color: "#26392b" }}
        >
          Targeting instructions
        </label>

        <textarea
          id="brief-editor-text"
          value={briefEditorText}
          onChange={(e) => setBriefEditorText(e.target.value)}
          rows={14}
          placeholder={
            "Describe the audience.\n\n" +
            "COMPANY FIT\nThe company must be…\nExamples which should FAIL include…\n\n" +
            "JOB TITLE FIT\nThe role must be one which might reasonably…"
          }
          style={{
            width: "100%",
            padding: "12px 14px",
            borderRadius: 10,
            border: "1px solid #cfd9cb",
            fontFamily:
              "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
            fontSize: 12.5,
            lineHeight: 1.65,
            color: "#1f2a1f",
            background: "#fff",
            boxSizing: "border-box",
            resize: "vertical",
          }}
        />

        <span style={{ fontSize: 12, lineHeight: 1.5, color: "#56625a" }}>
          Every contact in a Target Audience Match run is scored against this, on whether
          the company and the job title are who you are asking for.
        </span>
      </div>

      {briefEditorError && (
        <div
          style={{
            padding: "10px 14px",
            borderRadius: 8,
            border: "1px solid #fecaca",
            background: "#fef2f2",
            color: "#b91c1c",
            fontSize: 13,
            lineHeight: 1.5,
          }}
        >
          {briefEditorError}
        </div>
      )}
    </div>
  );

  // ---------- The email preset's three faces ----------

  /** A stage looked up by key, for a list that only has keys. */
  const emailStageByKey = (key: string) => emailStages.find((stage) => stage.key === key) ?? null;

  /**
   * The stages a selection runs, in its own order, followed by the ones it
   * leaves out.
   *
   * Order is the selection's, which is the whole point: the editor has to show
   * the pipeline as it will run rather than as the catalogue happens to list
   * it. The stages left out come after, so switching one on is still one click
   * away from the list you are looking at.
   */
  const orderedStages = (selection: string[]) => {
    const chosen = selection
      .map((key) => emailStageByKey(key))
      .filter((stage): stage is EmailStage => !!stage);

    const rest = emailStages.filter((stage) => !selection.includes(stage.key));

    return { chosen, rest };
  };

  /**
   * Whether a verifier has nothing in front of it that could find an address.
   *
   * Not an error: a preset that only verifies the addresses already on the
   * contacts is a perfectly reasonable thing to want, and is exactly what
   * "verify my list" means. It is a warning because the same preset run over
   * contacts with no address can do nothing at all, and the user is the only
   * one who can tell which they meant.
   */
  const verifierWithoutSearch = (selection: string[]) => {
    const firstVerifier = selection.findIndex(
      (key) => emailStageByKey(key)?.kind === "verifier"
    );

    if (firstVerifier < 0) return null;

    const searchBefore = selection
      .slice(0, firstVerifier)
      .some((key) => emailStageByKey(key)?.kind === "finder");

    return searchBefore ? null : emailStageByKey(selection[firstVerifier]);
  };

  /**
   * One stage as a row. Read-only unless a toggle is given.
   *
   * `position` is where it runs in this pipeline, which is the number worth
   * showing — with presets able to reorder, the stage's own place in the
   * catalogue describes the catalogue rather than the run.
   *
   * Reordering comes in two forms and both are passed in, because neither
   * covers everybody: `draggable` adds the grip and the HTML5 drag events,
   * which is the quickest way to rearrange a list with a mouse and does not
   * work at all from the keyboard or on a touch screen, and `move` adds the
   * arrows, which do.
   */
  const renderStageRow = (
    stage: EmailStage,
    enabled: boolean,
    onToggle: ((key: string) => void) | null,
    position?: number,
    move?: { up: (() => void) | null; down: (() => void) | null },
    draggable?: boolean
  ) => {
    const interactive = !!onToggle;
    const isVerifier = stage.kind === "verifier";

    const isDragging = draggable && stageDragKey === stage.key;

    const isDropTarget =
      draggable &&
      stageDragOverKey === stage.key &&
      !!stageDragKey &&
      stageDragKey !== stage.key;

    // Which edge the dragged stage will land on, so the line appears where the
    // row is actually going rather than merely on the row it is over.
    const dropsBelow =
      isDropTarget &&
      emailEditorStages.indexOf(stageDragKey!) < emailEditorStages.indexOf(stage.key);

    const moveButtonStyle = (disabled: boolean): React.CSSProperties => ({
      width: 22,
      height: 20,
      padding: 0,
      borderRadius: 5,
      border: "1px solid #dfe6dc",
      background: disabled ? "#f6f8f5" : "#fff",
      color: disabled ? "#c3ccc4" : "#3d473f",
      fontSize: 10,
      lineHeight: 1,
      cursor: disabled ? "default" : "pointer",
    });

    return (
      <div
        key={stage.key}
        draggable={draggable}
        onDragStart={
          draggable
            ? (event) => {
                setStageDragKey(stage.key);
                event.dataTransfer.effectAllowed = "move";
                // Firefox only starts a drag once data has been set.
                event.dataTransfer.setData("text/plain", stage.key);
              }
            : undefined
        }
        onDragOver={
          draggable
            ? (event) => {
                if (!stageDragKey) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                if (stageDragOverKey !== stage.key) setStageDragOverKey(stage.key);
              }
            : undefined
        }
        onDrop={
          draggable
            ? (event) => {
                event.preventDefault();
                moveEmailEditorStageTo(
                  stageDragKey || event.dataTransfer.getData("text/plain"),
                  stage.key
                );
                endStageDrag();
              }
            : undefined
        }
        onDragEnd={draggable ? endStageDrag : undefined}
        style={{
          display: "flex",
          alignItems: "flex-start",
          gap: 8,
          padding: "10px 12px",
          borderRadius: 9,
          border: `1px solid ${
            isDropTarget ? "#9ac79b" : enabled ? "#cfe3cd" : "#e3e9e0"
          }`,
          background: enabled ? "#f4faf2" : "#fff",
          minWidth: 0,
          opacity: isDragging ? 0.45 : 1,
          boxShadow: isDropTarget
            ? dropsBelow
              ? "inset 0 -3px 0 #2e7d32"
              : "inset 0 3px 0 #2e7d32"
            : "none",
          cursor: draggable ? "grab" : undefined,
        }}
      >
        {draggable && (
          <span
            aria-hidden="true"
            title="Drag to change where this stage runs"
            style={{
              display: "flex",
              alignItems: "center",
              marginTop: 1,
              color: "#9aa79c",
              cursor: "grab",
            }}
          >
            <svg viewBox="0 0 16 16" width="12" height="12">
              <circle cx="5.5" cy="3" r="1.35" fill="currentColor" />
              <circle cx="10.5" cy="3" r="1.35" fill="currentColor" />
              <circle cx="5.5" cy="8" r="1.35" fill="currentColor" />
              <circle cx="10.5" cy="8" r="1.35" fill="currentColor" />
              <circle cx="5.5" cy="13" r="1.35" fill="currentColor" />
              <circle cx="10.5" cy="13" r="1.35" fill="currentColor" />
            </svg>
          </span>
        )}

        <label
          title={stage.description}
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 10,
            flex: 1,
            minWidth: 0,
            cursor: interactive ? "pointer" : "default",
          }}
        >
          {interactive ? (
            <input
              type="checkbox"
              checked={enabled}
              onChange={() => onToggle!(stage.key)}
              style={{ width: 16, height: 16, margin: "2px 0 0", accentColor: "#2e7d32" }}
            />
          ) : (
            <span
              aria-hidden="true"
              style={{
                fontSize: 13,
                lineHeight: 1.3,
                color: enabled ? "#2b6c2e" : "#b6bfb6",
                marginTop: 1,
              }}
            >
              {enabled ? "✓" : "–"}
            </span>
          )}

          <span style={{ minWidth: 0 }}>
            <span
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: enabled ? "#1f2a1f" : "#8a948b",
              }}
            >
              {enabled && position ? `Stage ${position} · ` : ""}
              {stage.label}
            </span>

            {/* Said on the row rather than only in the description, because it
                is the one fact that decides where the stage belongs in the
                order. */}
            {isVerifier && (
              <span
                style={{
                  marginLeft: 6,
                  padding: "1px 6px",
                  borderRadius: 999,
                  border: "1px solid #dfe6dc",
                  background: "#fff",
                  fontSize: 10,
                  fontWeight: 600,
                  color: "#56625a",
                  whiteSpace: "nowrap",
                }}
              >
                checks, does not search
              </span>
            )}

            <span
              style={{
                display: "block",
                marginTop: 2,
                fontSize: 11.5,
                lineHeight: 1.45,
                color: "#56625a",
              }}
            >
              {stage.description}
            </span>
          </span>
        </label>

        {move && enabled && (
          <span style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <button
              type="button"
              aria-label={`Run ${stage.label} earlier`}
              title="Run this stage earlier"
              onClick={move.up ?? undefined}
              disabled={!move.up}
              style={moveButtonStyle(!move.up)}
            >
              ▲
            </button>

            <button
              type="button"
              aria-label={`Run ${stage.label} later`}
              title="Run this stage later"
              onClick={move.down ?? undefined}
              disabled={!move.down}
              style={moveButtonStyle(!move.down)}
            >
              ▼
            </button>
          </span>
        )}
      </div>
    );
  };

  /**
   * The pipeline as "2 → 3 → 1", for a preset in a list.
   *
   * The numbers are each stage's place in the catalogue, listed in the order
   * this preset runs them, so a reordered preset reads as out of sequence —
   * which is exactly what it is, and the quickest way to see it at a glance.
   */
  const stageTrail = (stages: string[]) =>
    stages
      .map((key) => emailStageByKey(key)?.number)
      .filter((number): number is number => !!number)
      .join(" → ");

  /**
   * One saved workflow as a card.
   *
   * The shared workflows are cards rather than rows in a dropdown because
   * which one is picked is the only real decision in this panel: a search
   * that tries every source costs several times what a quick one does, and a
   * name on its own in a list does not say that. The card carries the
   * description, and the picked one also carries what it will actually run.
   *
   * `radio` is off for the account's own workflows, which are picked from the
   * dropdown under the cards — a second radio group answering the same
   * question would read as a second question.
   */
  const renderEmailWorkflowCard = (
    preset: EmailEnrichmentPreset,
    opts?: { radio?: boolean }
  ) => {
    const withRadio = opts?.radio !== false;
    const isSelected = preset.id === emailPresetId;
    const editable = canEditEmailPreset(preset);
    const stageCount = preset.stages.length;
    const summary = `${preset.flow ? "Branching · " : ""}${stageCount} of ${
      emailStages.length
    } stage${emailStages.length === 1 ? "" : "s"}`;

    return (
      <div
        key={preset.id}
        role={withRadio ? "presentation" : undefined}
        onClick={withRadio && !isRunning ? () => setEmailPresetId(preset.id) : undefined}
        style={{
          // A point less padding under the thicker selected border, so the
          // card does not grow by a pixel as it is picked.
          padding: isSelected ? 13 : 14,
          borderRadius: 12,
          border: `${isSelected ? 2 : 1}px solid ${isSelected ? "#4caf50" : "#dfe6dc"}`,
          background: isSelected ? "#f1f8ee" : "#fff",
          cursor: withRadio ? (isRunning ? "not-allowed" : "pointer") : "default",
          opacity: isRunning ? 0.7 : 1,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          {withRadio && (
            // A real radio, so the keyboard and screen readers see one choice
            // out of a set rather than a row of boxes.
            <input
              type="radio"
              name="email-workflow"
              aria-label={preset.name}
              checked={isSelected}
              disabled={isRunning}
              onChange={() => setEmailPresetId(preset.id)}
              style={{
                width: 16,
                height: 16,
                margin: "3px 0 0",
                flexShrink: 0,
                accentColor: "#2e7d32",
              }}
            />
          )}

          <div style={{ flex: "1 1 auto", minWidth: 0 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
                marginBottom: 4,
              }}
            >
              <span style={{ fontSize: 14.5, fontWeight: 600, color: "#1f2a1f" }}>
                {preset.name}
              </span>

              {preset.isDefault && renderTag("Default", false)}
            </div>

            <span style={{ fontSize: 12.5, lineHeight: 1.5, color: "#56625a" }}>
              {preset.description || "No description was saved for this workflow."}
            </span>
          </div>

          {editable && (
            <button
              type="button"
              disabled={isRunning}
              onClick={(e) => {
                e.stopPropagation();
                openEmailPresetEditor(preset, "choose");
              }}
              style={{ ...linkButtonStyle(isRunning), flexShrink: 0, marginTop: 1 }}
            >
              ✎ Edit
            </button>
          )}
        </div>

        {/* What the picked one will actually run. Only on the picked one:
            on the rest it is a number about a search nobody asked for. */}
        {isSelected && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 10,
              marginTop: 10,
              paddingTop: 10,
              borderTop: "1px solid #dceadd",
              fontSize: 12.5,
              color: "#2b6c2e",
            }}
          >
            <span>{summary}</span>

            {editable && (
              <button
                type="button"
                disabled={isRunning}
                onClick={(e) => {
                  e.stopPropagation();
                  openEmailPresetEditor(preset, "choose");
                }}
                style={linkButtonStyle(isRunning)}
              >
                ⇄ {preset.flow ? "Edit workflow" : "Edit stages"}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  /**
   * The workflow this run will use.
   *
   * Compact on purpose: at this width the panel is a question with an answer
   * under it, and the stage-by-stage detail belongs to the preset rather than
   * to the run — which is why the editor, and the manager, are the only two
   * faces that take the panel to full width.
   */
  const renderEmailPresetChooser = () => {
    const systemPresets = emailPresets.filter((preset) => preset.isSystem);
    const accountPresets = emailPresets.filter((preset) => !preset.isSystem);
    const accountSelected =
      activeEmailPreset && !activeEmailPreset.isSystem ? activeEmailPreset : null;
    const strandedVerifier = verifierWithoutSearch(stagesForRun);

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {emailPresetNotice && (
          <div
            style={{
              padding: "9px 12px",
              borderRadius: 9,
              border: "1px solid #dceadd",
              background: "#f1f8ee",
              fontSize: 12.5,
              color: "#2b6c2e",
            }}
          >
            {emailPresetNotice}
          </div>
        )}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 600, color: "#1f2a1f" }}>
            Search workflow
          </h3>

          <button
            type="button"
            disabled={isRunning}
            onClick={() => {
              setEmailPresetNotice(null);
              setEmailPresetView("manage");
            }}
            style={linkButtonStyle(isRunning)}
          >
            Manage presets
          </button>
        </div>

        {emailPresets.length === 0 ? (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-start",
              gap: 12,
              padding: 16,
              borderRadius: 10,
              border: "1px dashed #cfd9cb",
            }}
          >
            <span style={{ fontSize: 13, lineHeight: 1.55, color: "#56625a" }}>
              No workflows yet. Without one every search runs every stage in its
              default order, which is the most thorough and the most expensive. A
              workflow is how you run fewer, or run them in a different order.
            </span>

            <button
              type="button"
              onClick={() => openEmailPresetEditor(null, "choose")}
              disabled={isRunning}
              style={{
                ...defaultButtonStyle,
                height: 40,
                padding: "0 16px",
                cursor: isRunning ? "not-allowed" : "pointer",
                opacity: isRunning ? 0.5 : 1,
              }}
            >
              + New workflow
            </button>
          </div>
        ) : (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {systemPresets.map((preset) => renderEmailWorkflowCard(preset))}

              {systemPresets.length === 0 && (
                <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "#56625a" }}>
                  No shared workflows are set up for this account yet. Pick one of your
                  own below, or write one in Manage presets.
                </p>
              )}
            </div>

            {/* The account's own, in a dropdown: there can be any number of
                them, and a list that grows without a ceiling would push the
                shared three off the top of the panel. */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: "#56625a" }}>
                Account presets
              </span>

              <select
                value={accountSelected ? String(accountSelected.id) : ""}
                aria-label="Account presets"
                disabled={isRunning || accountPresets.length === 0}
                onChange={(e) => {
                  const chosen = Number(e.target.value);
                  // Clearing it falls back to a shared workflow rather than to
                  // nothing: a run with no workflow runs every stage, which is
                  // never what clearing a dropdown is asking for.
                  setEmailPresetId(
                    chosen ||
                      systemPresets.find((preset) => preset.isDefault)?.id ||
                      systemPresets[0]?.id ||
                      null
                  );
                }}
                style={{
                  height: 42,
                  padding: "0 10px",
                  borderRadius: 10,
                  border: "1px solid #cfd9cb",
                  background: isRunning || accountPresets.length === 0 ? "#f6f8f5" : "#fff",
                  fontFamily: "inherit",
                  fontSize: 13.5,
                  color: "#1f2a1f",
                  cursor:
                    isRunning || accountPresets.length === 0 ? "not-allowed" : "pointer",
                }}
              >
                <option value="">
                  {accountPresets.length === 0
                    ? "No saved workflows yet"
                    : "Choose a saved workflow"}
                </option>

                {accountPresets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name} · {preset.stages.length} stage
                    {preset.stages.length === 1 ? "" : "s"}
                    {preset.isDefault ? " · default" : ""}
                  </option>
                ))}
              </select>

              {accountSelected && renderEmailWorkflowCard(accountSelected, { radio: false })}
            </div>

            <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: "#56625a" }}>
              Each address found is proposed for review. One credit is charged per
              address found; a search that finds nothing is free, and checking an
              address already on file costs no credit of its own.
            </p>

            {strandedVerifier && (
              <p
                style={{
                  margin: 0,
                  padding: "9px 12px",
                  borderRadius: 9,
                  border: "1px solid #f3dfc0",
                  background: "#fdf8ef",
                  fontSize: 12,
                  lineHeight: 1.5,
                  color: "#7a5a16",
                }}
              >
                This workflow runs <strong>{strandedVerifier.label}</strong> before any
                search stage, so it will check the address each contact already has.
                Contacts with no address on file will be reported as having nothing to
                check.
              </p>
            )}
          </>
        )}
      </div>
    );
  };

  const renderEmailPresetManager = () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 600, color: "#1f2a1f" }}>
            Enrichment presets
          </h3>
          <span style={{ fontSize: 12, color: "#56625a" }}>
            A preset says which of the four search stages to run.
            {isAdmin
              ? " A system preset is shared with every account."
              : " System presets are maintained by an admin."}
          </span>
        </div>

        <button
          type="button"
          onClick={() => openEmailPresetEditor(null, "manage")}
          disabled={isRunning}
          style={{
            ...defaultButtonStyle,
            height: 40,
            padding: "0 16px",
            cursor: isRunning ? "not-allowed" : "pointer",
            opacity: isRunning ? 0.5 : 1,
          }}
        >
          + New preset
        </button>
      </div>

      {emailPresetNotice && (
        <div
          style={{
            padding: "9px 12px",
            borderRadius: 9,
            border: "1px solid #dceadd",
            background: "#f1f8ee",
            fontSize: 12.5,
            color: "#2b6c2e",
          }}
        >
          {emailPresetNotice}
        </div>
      )}

      {emailPresets.length === 0 ? (
        <div
          style={{
            padding: 18,
            borderRadius: 10,
            border: "1px dashed #cfd9cb",
            fontSize: 13,
            lineHeight: 1.55,
            color: "#56625a",
          }}
        >
          No presets yet. Write one describing which stages a search should run, and
          in what order.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {emailPresets.map((preset) => {
            const editable = canEditEmailPreset(preset);

            return (
              <div
                key={preset.id}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: 14,
                  flexWrap: "wrap",
                  padding: 14,
                  borderRadius: 10,
                  border: "1px solid #dfe6dc",
                  background: "#fff",
                }}
              >
                <div
                  style={{
                    flex: "1 1 260px",
                    minWidth: 0,
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <strong style={{ fontSize: 14, color: "#1f2a1f" }}>{preset.name}</strong>
                    {renderTag(preset.isSystem ? "System" : "User", preset.isSystem)}
                    {preset.isDefault && renderTag("Default", false)}
                  </div>

                  <span style={{ fontSize: 12.5, lineHeight: 1.5, color: "#3d473f" }}>
                    {preset.description || "No description."}
                  </span>

                  <span style={{ fontSize: 12, color: "#56625a" }}>
                    {preset.stages.length} stage{preset.stages.length === 1 ? "" : "s"} ·{" "}
                    {stageTrail(preset.stages) || "none"}
                  </span>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                  {editable ? (
                    <>
                      {!preset.isDefault && (
                        <button
                          type="button"
                          onClick={() => void makeEmailPresetDefault(preset)}
                          disabled={isRunning}
                          style={{ ...actionButtonStyle(isRunning), color: "#56625a" }}
                        >
                          Make default
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => openEmailPresetEditor(preset, "manage")}
                        disabled={isRunning}
                        style={actionButtonStyle(isRunning)}
                      >
                        Edit
                      </button>

                      <button
                        type="button"
                        onClick={() => void removeEmailPreset(preset)}
                        disabled={isRunning}
                        style={{
                          ...actionButtonStyle(isRunning),
                          color: "#b3261e",
                          borderColor: "#eccfcc",
                        }}
                      >
                        Delete
                      </button>
                    </>
                  ) : (
                    <span style={{ fontSize: 12, color: "#56625a" }}>Managed by admin</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const renderEmailPresetEditor = () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 600, color: "#1f2a1f" }}>
          {emailEditorId ? "Edit preset" : "New preset"}
        </h3>
        <span style={{ fontSize: 12, color: "#56625a" }}>
          {emailEditorMode === "flow"
            ? "Each stage has two exits: one for when it finds an address and one for when it does not. Point each exit at the next stage, or at an ending."
            : "The stages always run in order and stop at the first that finds an address. Switching one off is how you trade thoroughness for cost."}
        </span>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(280px, 100%), 1fr))",
          gap: 18,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label
            htmlFor="email-preset-name"
            style={{ fontSize: 13.5, fontWeight: 600, color: "#26392b" }}
          >
            Name
          </label>

          <input
            id="email-preset-name"
            value={emailEditorName}
            onChange={(e) => setEmailEditorName(e.target.value.slice(0, 200))}
            maxLength={200}
            placeholder="Primary sources only"
            style={{
              height: 42,
              padding: "0 12px",
              borderRadius: 10,
              border: "1px solid #cfd9cb",
              fontFamily: "inherit",
              fontSize: 13.5,
              color: "#1f2a1f",
              background: "#fff",
              boxSizing: "border-box",
            }}
          />

          {/* Only an admin is offered this, and only an admin may save it —
              the server refuses the flag from anybody else. */}
          {isAdmin && (
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 13,
                color: "#1f2a1f",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={emailEditorIsSystem}
                onChange={(e) => setEmailEditorIsSystem(e.target.checked)}
                style={{ width: 16, height: 16, margin: 0, accentColor: "#2e7d32" }}
              />
              <span style={{ fontWeight: 600 }}>System preset</span>
              <span style={{ fontSize: 12, color: "#56625a" }}>
                Shared with every account. Only admins can edit.
              </span>
            </label>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label
            htmlFor="email-preset-description"
            style={{ fontSize: 13.5, fontWeight: 600, color: "#26392b" }}
          >
            Description{" "}
            <span style={{ fontWeight: 400, color: "#56625a" }}>— visible to users</span>
          </label>

          <textarea
            id="email-preset-description"
            value={emailEditorDescription}
            onChange={(e) => setEmailEditorDescription(e.target.value.slice(0, 500))}
            maxLength={500}
            rows={3}
            placeholder="Say which stages this preset runs, and when to reach for it."
            style={{
              width: "100%",
              padding: "10px 12px",
              borderRadius: 10,
              border: "1px solid #cfd9cb",
              fontFamily: "inherit",
              fontSize: 13,
              lineHeight: 1.55,
              color: "#1f2a1f",
              background: "#fff",
              boxSizing: "border-box",
              resize: "vertical",
            }}
          />
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div
          role="group"
          aria-label="How to edit the stages"
          style={{ display: "flex", padding: 3, background: "#eef2ec", borderRadius: 10 }}
        >
          {(["flow", "list"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={emailEditorMode === mode}
              onClick={() => {
                if (mode === emailEditorMode) return;

                if (mode === "flow") {
                  // Drawn from the list as it stands, unless a flow was already
                  // being edited in this session.
                  // A flow already drawn keeps its shape, but follows the
                  // ticks made in the List view: unticked stages leave it and
                  // newly ticked ones are added, ready to be connected.
                  setEmailEditorFlow((current) =>
                    current
                      ? syncFlowWithStages(current, emailEditorStages)
                      : flowFromStages(emailEditorStages, emailStages)
                  );
                } else if (emailEditorFlow) {
                  setEmailEditorStages(flowStageKeys(emailEditorFlow));
                }

                setEmailEditorMode(mode);
              }}
              style={{
                height: 32,
                padding: "0 14px",
                border: "none",
                borderRadius: 8,
                background: emailEditorMode === mode ? "#ffffff" : "transparent",
                boxShadow: emailEditorMode === mode ? "0 1px 2px rgba(0,0,0,0.08)" : "none",
                fontFamily: "inherit",
                fontSize: 13,
                fontWeight: emailEditorMode === mode ? 600 : 400,
                color: emailEditorMode === mode ? "#1f2a1f" : "#4c5a4f",
                cursor: "pointer",
              }}
            >
              {mode === "flow" ? "Flow" : "List"}
            </button>
          ))}
        </div>

        <span style={{ fontSize: 12, color: "#56625a" }}>
          {emailEditorMode === "flow"
            ? "Saved as a flow: each stage's result decides what runs next."
            : emailEditorFlow
              ? "Saving as a list drops the flow's branches and runs its stages in order."
              : "Saved as a list: stages run in order."}
        </span>
      </div>

      {emailEditorMode === "flow" && emailEditorFlow && (
        <EmailFlowEditor
          flow={emailEditorFlow}
          stages={emailStages}
          onChange={setEmailEditorFlow}
          disabled={isSavingEmailPreset}
          canvasHeight="max(560px, calc(100vh - 330px))"
        />
      )}

      {emailEditorMode === "list" && (
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div
          style={{
            display: "flex",
            alignItems: "baseline",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: 13.5, fontWeight: 600, color: "#26392b" }}>
            Stages this preset runs, in order
          </span>

          <span style={{ fontSize: 12, color: "#56625a" }}>
            {emailEditorStages.length} of {emailStages.length} selected
            {emailEditorStages.length > 0 && ` · ${stageTrail(emailEditorStages)}`}
          </span>
        </div>

        <span style={{ fontSize: 11.5, lineHeight: 1.45, color: "#56625a" }}>
          Drag a stage by its handle to change where it runs — or use the arrows,
          which also work from the keyboard and on a touch screen.
        </span>

        {/* A single column rather than the grid the read-only view uses: the
            order is the point here, and an order that wraps across two columns
            is an order nobody can read — or drag. */}
        <div
          style={{ display: "flex", flexDirection: "column", gap: 8 }}
          // A drag that ends outside every row still has to clear the
          // highlight, or the last row dragged over keeps its drop line.
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node))
              setStageDragOverKey(null);
          }}
        >
          {orderedStages(emailEditorStages).chosen.map((stage, index, chosen) =>
            renderStageRow(
              stage,
              true,
              toggleEmailEditorStage,
              index + 1,
              {
                up: index === 0 ? null : () => moveEmailEditorStage(stage.key, -1),
                down:
                  index === chosen.length - 1
                    ? null
                    : () => moveEmailEditorStage(stage.key, 1),
              },
              true
            )
          )}
        </div>

        {orderedStages(emailEditorStages).rest.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 2 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: "#56625a" }}>
              Not in this preset
            </span>

            {orderedStages(emailEditorStages).rest.map((stage) =>
              renderStageRow(stage, false, toggleEmailEditorStage)
            )}
          </div>
        )}

        {verifierWithoutSearch(emailEditorStages) && (
          <p
            style={{
              margin: 0,
              padding: "9px 12px",
              borderRadius: 9,
              border: "1px solid #f3dfc0",
              background: "#fdf8ef",
              fontSize: 12,
              lineHeight: 1.5,
              color: "#7a5a16",
            }}
          >
            <strong>{verifierWithoutSearch(emailEditorStages)!.label}</strong> runs before
            any search stage, so it will check the address each contact already has.
            That is fine for verifying a list you already have — but a contact with no
            address on file will have nothing to check. Move a search stage above it if
            you wanted the addresses found first.
          </p>
        )}
      </div>
      )}

      {emailEditorError && (
        <div
          style={{
            padding: "10px 12px",
            borderRadius: 9,
            border: "1px solid #f3c9c4",
            background: "#fdf3f2",
            color: "#b42318",
            fontSize: 13,
            lineHeight: 1.5,
          }}
        >
          {emailEditorError}
        </div>
      )}
    </div>
  );

  /**
   * What the two score tiles are called for the check being run. Every check
   * scores 0-100, but "70 and above" means a different thing in each, and a
   * tile that said "Higher scores" for all of them would make the reader do
   * the translation every time.
   */
  const scoreTileLabels = (): { high: string; low: string } => {
    switch (checkType) {
      case "contact_fit":
        return { high: "Higher match scores", low: "Lower match scores" };
      case "data_integrity":
        return { high: "Higher data quality", low: "Lower data quality" };
      case "live_contact":
        return { high: "Likely still in role", low: "Likely moved on" };
      case "email_verification":
        return { high: "Likely deliverable", low: "Risky or undeliverable" };
      default:
        return { high: "Higher confidence", low: "Lower confidence" };
    }
  };

  /**
   * One figure from the run, with what it counts underneath.
   *
   * Sized small, because these live in the sticky footer: the footer is the
   * one part of the panel that is on screen whatever the body is scrolled to,
   * which is the point of putting them there, but every pixel it grows is a
   * pixel taken off the body above it.
   */
  const renderRunStat = (value: React.ReactNode, label: string, tone?: "muted") => (
    <div
      key={label}
      style={{
        flex: "1 1 108px",
        minWidth: 0,
        padding: "7px 10px",
        borderRadius: 8,
        border: "1px solid #e3e9e0",
        background: "#fff",
      }}
    >
      <div
        style={{
          fontSize: 17,
          fontWeight: 600,
          lineHeight: 1.2,
          color: tone === "muted" ? "#56625a" : "#2b6c2e",
        }}
      >
        {value}
      </div>

      <div style={{ marginTop: 1, fontSize: 10.5, lineHeight: 1.35, color: "#56625a" }}>
        {label}
      </div>
    </div>
  );

  /**
   * The run, once one has been started.
   *
   * Lives in the panel's sticky footer rather than in the body, so a run that
   * is still going is readable while the check cards and the brief are
   * scrolled through — the numbers are the thing worth watching, and they
   * used to sit at the bottom of a column nobody was looking at.
   */
  const renderProgress = () =>
    job ? (
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 6,
            fontSize: 12.5,
            fontWeight: 600,
            color: "#1f2a1f",
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <span>
              {job.checkType === "insights" ? "Research" : RUN_WORDS[mode].Noun}
              {job.status === "cancelled"
                ? " stopped"
                : job.isFinished
                  ? " results"
                  : " in progress"}
            </span>

            <span
              style={{
                padding: "2px 8px",
                borderRadius: 999,
                fontSize: 11.5,
                fontWeight: 600,
                // A stopped run is neither a success nor a failure, so it gets
                // neither colour: green would congratulate the user for
                // stopping, red would report a fault that did not happen.
                border: `1px solid ${
                  job.status === "failed"
                    ? "#eccfcc"
                    : job.status === "cancelled" || job.status === "cancelling"
                      ? "#e0e4de"
                      : "#dcebdd"
                }`,
                background:
                  job.status === "failed"
                    ? "#fdf3f2"
                    : job.status === "cancelled" || job.status === "cancelling"
                      ? "#f5f7f4"
                      : "#f1f8ee",
                color:
                  job.status === "failed"
                    ? "#b42318"
                    : job.status === "cancelled" || job.status === "cancelling"
                      ? "#56625a"
                      : "#2b6c2e",
              }}
            >
              {job.status === "queued" && "Queued"}
              {job.status === "running" && "Running"}
              {job.status === "cancelling" && "Stopping…"}
              {job.status === "cancelled" && "Stopped"}
              {job.status === "completed" && "Finished"}
              {job.status === "partial" && "Finished with gaps"}
              {job.status === "failed" && "Failed"}
            </span>
          </span>
          <span style={{ display: "inline-flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ color: "#2b6c2e", fontWeight: 600, fontSize: 15 }}>
              {job.processedCount} / {job.contactCount}
            </span>
            <span style={{ color: "#56625a", fontWeight: 500 }}>{progress}%</span>
          </span>
        </div>

        <div
          style={{
            height: 4,
            borderRadius: 999,
            background: "#eef0f3",
            overflow: "hidden",
            marginBottom: 8,
          }}
        >
          <div
            style={{
              height: "100%",
              width: `${progress}%`,
              background:
                job.status === "failed"
                  ? "#ef4444"
                  : job.status === "cancelled"
                    ? "#9aa69c"
                    : "#2e7d32",
              transition: "width 0.4s ease",
            }}
          />
        </div>

        {job.errorMessage && (
          <div style={{ fontSize: 12.5, color: "#b42318", marginBottom: 10, lineHeight: 1.5 }}>
            {job.errorMessage}
          </div>
        )}

        {/* The run as it stands, rather than only how far along it is. The
            tiles climb with the bar, so a run that is finding nothing is
            visible at 10% instead of at the end. Web searches get a tile of
            their own because they, not the contact count, drive the bill.

            The two panels count the same run differently because they are
            asking different questions of it: validate scores what is there,
            enrich proposes what is missing, and "70 and above" means nothing
            to a column that has just been filled in for the first time. */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {job.checkType === "insights" ? (
            <>
              {renderRunStat(job.proposedUpdateCount, "Answers found")}

              {renderRunStat(job.inconclusiveCount, "Nothing found", "muted")}

              {renderRunStat(job.webSearchCalls, "Web searches", "muted")}

              {renderRunStat(
                job.creditsCharged,
                job.isFinished ? "Credits charged" : "Estimated credits",
                "muted"
              )}
            </>
          ) : job.checkType === "email_verification" ? (
            // The email search is read by what it did to the address column,
            // not by a score: an address for somebody who had none is a
            // different result from a different address for somebody who did.
            <>
              {renderRunStat(job.newEmailCount, "New emails found")}

              {renderRunStat(job.updatedEmailCount, "Updated email addresses")}

              {renderRunStat(job.confirmedEmailCount, "Existing emails confirmed")}

              {renderRunStat(job.notFoundCount, "No email found", "muted")}

              {renderRunStat(
                job.creditsCharged,
                job.isFinished ? "Credits charged" : "Estimated credits",
                "muted"
              )}
            </>
          ) : mode !== "validate" ? (
            <>
              {renderRunStat(job.webSearchCalls, "Web searches", "muted")}

              {renderRunStat(
                job.creditsCharged,
                job.isFinished ? "Credits charged" : "Estimated credits",
                "muted"
              )}

              {renderRunStat(job.proposedUpdateCount, "Contacts with proposed updates")}

              {renderRunStat(job.confirmedCount, "Existing data confirmed")}

              {renderRunStat(job.inconclusiveCount, "No conclusive result", "muted")}
            </>
          ) : (
            <>
              {renderRunStat(
                job.highScoreCount,
                `${scoreTileLabels().high} (${PASSING_SCORE_FLOOR}-100)`
              )}

              {renderRunStat(
                job.lowScoreCount,
                `${scoreTileLabels().low} (0-${PASSING_SCORE_FLOOR - 1})`
              )}

              {renderRunStat(job.inconclusiveCount, "No conclusive result", "muted")}

              {renderRunStat(job.webSearchCalls, "Web searches", "muted")}

              {renderRunStat(
                job.creditsCharged,
                job.isFinished ? "Credits charged" : "Credits so far",
                "muted"
              )}
            </>
          )}

          {/* Only once there are any: an empty "0 could not be processed" tile
              on every run reads as a warning that is not there. */}
          {job.failedCount > 0 &&
            renderRunStat(job.failedCount, "Could not be processed", "muted")}
        </div>

        {/* A supplier account problem (out of credits, bad key, rate limit)
            is not the contact's fault and not a "no email found": say which
            stage needs looking at. The server names the supplier to admins. */}
        {(job.healthWarnings?.length ?? 0) > 0 && (
          <div
            role="alert"
            style={{
              marginTop: 10,
              padding: "9px 12px",
              borderRadius: 9,
              border: "1px solid #f0c2bd",
              background: "#fdf1ef",
              color: "#8a2a1f",
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            {job.healthWarnings!.map((warning) => (
              <div key={warning.stage}>
                <strong>{warning.message}.</strong>{" "}
                {warning.count} contact{warning.count === 1 ? "" : "s"} could not be checked
                {warning.detail ? ` because ${warning.detail}` : ""}.
              </div>
            ))}
          </div>
        )}

        {/* The pipeline, for the one check that has one. Each stage only ever
            sees the contacts the stage in front of it could not place, so the
            figures fall away down the row — which is the useful thing to see:
            it says where the run is actually spending. */}
        {job.stageProgress.length > 0 && (
          <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
            <div
              style={{
                display: "flex",
                alignItems: "baseline",
                justifyContent: "space-between",
                gap: 12,
                flexWrap: "wrap",
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 600, color: "#1f2a1f" }}>
                {job.flow ? "How contacts moved through the flow" : "Progress by stage"}
                {job.flow && (
                  <span
                    role="tablist"
                    aria-label="Results view"
                    style={{
                      display: "inline-flex",
                      marginLeft: 10,
                      padding: 2,
                      background: "#e8ece6",
                      borderRadius: 8,
                      verticalAlign: "middle",
                    }}
                  >
                    {(["flow", "tiles"] as const).map((view) => (
                      <button
                        key={view}
                        type="button"
                        role="tab"
                        aria-selected={resultsView === view}
                        onClick={() => setResultsView(view)}
                        style={{
                          border: 0,
                          padding: "4px 12px",
                          borderRadius: 6,
                          font: "inherit",
                          fontSize: 11.5,
                          fontWeight: resultsView === view ? 600 : 400,
                          cursor: "pointer",
                          background: resultsView === view ? "#ffffff" : "transparent",
                          color: resultsView === view ? "#1f2a1f" : "#56625a",
                          boxShadow: resultsView === view ? "0 1px 2px rgba(0,0,0,0.08)" : "none",
                        }}
                      >
                        {view === "flow" ? "Flow" : "Details"}
                      </button>
                    ))}
                  </span>
                )}
                <span style={{ marginLeft: 8, fontWeight: 400, color: "#56625a" }}>
                  {job.usesFlow
                    ? "· Followed the preset's flow. A stage counts only the contacts its arrows sent to it."
                    : "· Ran the stages in order."}
                </span>
              </span>

              <span style={{ fontSize: 11, color: "#56625a" }}>
                {job.inProgressCount > 0 && (
                  <>
                    <strong style={{ color: "#1f2a1f" }}>{job.inProgressCount}</strong> in
                    progress ·{" "}
                  </>
                )}
                {/* What is left once the finished and the in-flight are taken
                    off. Floored at zero: the two figures are read a moment
                    apart, and a momentary -1 would be the only wrong number
                    on the panel. */}
                {Math.max(
                  0,
                  job.contactCount -
                    job.processedCount -
                    job.failedCount -
                    job.inProgressCount
                )}{" "}
                waiting
              </span>
            </div>

            {job.flow && resultsView === "flow" ? (
              <FlowResultsView
                flow={job.flow}
                progress={job.stageProgress}
                stages={emailStages}
                contactCount={job.contactCount}
                isAdmin={isAdmin}
              />
            ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(min(190px, 100%), 1fr))",
                gap: 8,
              }}
            >
              {job.stageProgress.map((stage) => {
                const label =
                  emailStages.find((known) => known.key === stage.stage)?.label ?? stage.stage;

                // A verifier hands nobody on: it was asked about an address and
                // either called it deliverable or did not. Read off the run
                // rather than the catalogue, so a run saved before verification
                // existed still reads as four finders.
                const isVerifier =
                  stage.kind === "verifier" ||
                  emailStages.find((known) => known.key === stage.stage)?.kind === "verifier";

                // Nothing sits behind the last stage that could still find an
                // address, so what it could not place is the run's "no email
                // found" rather than a hand-off. Measured against the finders
                // only: a verifier after it is not somewhere a contact can be
                // passed to, it is a check on what was already found.
                // In a flow the arrows decide where a miss goes, so there is no
                // "last" box: say what happened, not where it went.
                const isFlowBox = !!stage.node;
                const isLast = !isFlowBox && !job.stageProgress.some(
                  (other) =>
                    other.number > stage.number &&
                    (other.kind ?? emailStages.find((known) => known.key === other.stage)?.kind) !==
                      "verifier"
                );

                return (
                  <div
                    key={stage.node ?? stage.stage}
                    style={{
                      padding: "9px 11px",
                      borderRadius: 9,
                      border: "1px solid #e3e9e0",
                      background: "#fff",
                      minWidth: 0,
                    }}
                  >
                    <div
                      style={{
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: "#1f2a1f",
                        marginBottom: 2,
                      }}
                    >
                      {isFlowBox ? "Box" : "Stage"} {stage.number} · {label}
                    </div>

                    {isFlowBox && stage.after && (
                      <div style={{ fontSize: 10.5, color: "#6b766b", lineHeight: 1.4 }}>
                        After {stage.after}
                      </div>
                    )}

                    {/* Only while there is something to say. A permanent
                        "0 in progress" on every stage would be four lines of
                        nothing on a finished run. */}
                    <div
                      style={{
                        fontSize: 11,
                        lineHeight: 1.5,
                        marginBottom: 4,
                        color: stage.inProgress > 0 ? "#2b6c2e" : "transparent",
                      }}
                    >
                      {stage.inProgress > 0 ? `${stage.inProgress} in progress` : " "}
                    </div>

                    {[
                      ["Contacts checked", stage.checked],
                      [isVerifier ? "Deliverable" : "Emails found", stage.found],
                      [
                        isVerifier
                          ? "Not deliverable"
                          : isFlowBox
                            ? "Not found"
                            : isLast
                              ? "No email found"
                              : "Passed to next stage",
                        stage.passedOn,
                      ],
                      ...((stage.healthErrors ?? 0) > 0
                        ? [["Could not check", stage.healthErrors ?? 0]]
                        : []),
                    ].map(([text, value]) => (
                      <div
                        key={String(text)}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          gap: 8,
                          fontSize: 11,
                          lineHeight: 1.7,
                          color: "#56625a",
                        }}
                      >
                        <span>{text}</span>
                        <span style={{ color: "#1f2a1f", fontWeight: 600 }}>{value}</span>
                      </div>
                    ))}

                    {/* "Not deliverable" covers very different answers: a
                        catch-all domain that accepts everything, a mail server
                        that would not say, and a mailbox that is not there. */}
                    {isVerifier && stage.passedOn > 0 && (
                      <div style={{ marginTop: 2, fontSize: 10.5, lineHeight: 1.45, color: "#6b766b" }}>
                        Risky / catch-all {stage.risky ?? 0} · Unknown {stage.unknown ?? 0} · Invalid{" "}
                        {stage.undeliverable ?? 0}
                      </div>
                    )}

                    {isAdmin && stage.lastDetail && (
                      <div
                        title={stage.lastDetail}
                        style={{
                          marginTop: 4,
                          fontSize: 10.5,
                          lineHeight: 1.4,
                          color: "#56625a",
                          overflow: "hidden",
                          display: "-webkit-box",
                          WebkitLineClamp: 3,
                          WebkitBoxOrient: "vertical",
                        }}
                      >
                        Last: {stage.lastDetail}
                      </div>
                    )}

                    {stage.healthMessage && (
                      <div style={{ marginTop: 4, fontSize: 11, lineHeight: 1.4, color: "#a3321f" }}>
                        {stage.healthMessage}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            )}
          </div>
        )}

        {isAdmin && (
          <div
            style={{
              marginTop: 6,
              display: "flex",
              flexWrap: "wrap",
              gap: "2px 14px",
              fontSize: 11,
              color: "#56625a",
            }}
          >
            <span>
              Tokens <strong style={{ color: "#1f2a1f" }}>{job.totalTokens.toLocaleString()}</strong>
            </span>
            <span>
              Estimated cost{" "}
              <strong style={{ color: "#1f2a1f" }}>${job.calculatedCost.toFixed(4)}</strong>
            </span>
          </div>
        )}
      </div>
    ) : null;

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
  /**
   * The card body for a check with nothing to set: what it is about to do,
   * and which columns of the record it reads to do it.
   *
   * The two checks that *are* configurable have bodies of their own. This is
   * what is left — a check whose subject is fixed, where the only useful
   * thing to show is what fixed means.
   */
  const renderValidateConfig = () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6, color: "#1f2a1f" }}>
        Looks for current public evidence that each person still works at the company on
        their record, in that role.
      </p>

      {renderFieldsUsed(["Full name", "Company", "Job title"])}
    </div>
  );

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

  /** A label over a control inside a check's card. */
  const cardLabelStyle: React.CSSProperties = {
    fontSize: 12.5,
    fontWeight: 600,
    color: "#26392b",
  };

  /** The hint beside one, naming where the text ends up. */
  const cardHintStyle: React.CSSProperties = {
    fontSize: 11.5,
    fontWeight: 400,
    color: "#7b8a7e",
  };

  const cardRowStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 10,
  };

  const cardFieldStyle: React.CSSProperties = {
    width: "100%",
    padding: "10px 12px",
    borderRadius: 10,
    border: "1px solid #cfd9cb",
    fontFamily: "inherit",
    fontSize: 13,
    lineHeight: 1.55,
    color: "#1f2a1f",
    background: "#fff",
    boxSizing: "border-box",
  };

  const cardSelectStyle: React.CSSProperties = {
    height: 42,
    padding: "0 10px",
    borderRadius: 10,
    border: "1px solid #cfd9cb",
    fontFamily: "inherit",
    fontSize: 13.5,
    color: "#1f2a1f",
    boxSizing: "border-box",
  };

  /** A line of feedback under a card's controls: a save, or a refusal. */
  const renderCardNote = (text: string, tone: "ok" | "bad") => (
    <span
      style={{
        fontSize: 12,
        lineHeight: 1.5,
        color: tone === "bad" ? "#b91c1c" : "#2b6c2e",
      }}
    >
      {text}
    </span>
  );

  /**
   * The Data Integrity check's own settings, inside its card: which saved
   * preset, which columns of the record it judges, and anything the user
   * wants to add in their own words.
   */
  const renderIntegrityConfig = () => {
    const systemPresets = integrityPresets.filter((preset) => preset.isSystem);
    const accountPresets = integrityPresets.filter((preset) => !preset.isSystem);

    const total = integrityColumns.length;
    const chosen = integrityFields.length;
    const everyColumn = total > 0 && chosen >= total;

    const writingNew = newIntegrityPresetName !== null;
    const canSaveOver =
      !!activeIntegrityPreset &&
      canEditPreset(activeIntegrityPreset) &&
      !integrityMatchesPreset &&
      !writingNew;

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {/* ---------- Which preset ---------- */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={cardRowStyle}>
            <span style={cardLabelStyle}>Preset</span>

            {!writingNew && (
              <button
                type="button"
                disabled={isRunning}
                onClick={() => {
                  setNewIntegrityPresetName("");
                  setNewIntegrityPresetIsSystem(false);
                  setIntegrityPresetError(null);
                  setIntegrityNotice(null);
                }}
                style={linkButtonStyle(isRunning)}
              >
                + New preset
              </button>
            )}
          </div>

          <select
            value={integrityPresetId ?? ""}
            aria-label="Preset"
            disabled={isRunning || writingNew}
            onChange={(e) =>
              applyIntegrityPreset(
                integrityPresets.find(
                  (preset) => preset.id === Number(e.target.value)
                ) ?? null
              )
            }
            style={{
              ...cardSelectStyle,
              background: isRunning || writingNew ? "#f6f8f5" : "#fff",
              cursor: isRunning || writingNew ? "not-allowed" : "pointer",
            }}
          >
            {/* No preset is a real answer here rather than an empty one: the
                check has a subject of its own, so the columns on screen are a
                complete setting whether or not anything saved matches them. */}
            <option value="">Custom — this run only</option>

            {systemPresets.length > 0 && (
              <optgroup label="System presets">
                {systemPresets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                    {preset.isDefault ? " · default" : ""}
                  </option>
                ))}
              </optgroup>
            )}

            {accountPresets.length > 0 && (
              <optgroup label="Account presets">
                {accountPresets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                    {preset.isDefault ? " · default" : ""}
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          {activeIntegrityPreset?.description && !writingNew && (
            <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "#56625a" }}>
              {activeIntegrityPreset.description}
              {activeIntegrityPreset.isSystem && " · Managed by admin"}
            </p>
          )}

          {/* A preset that has been edited on screen is no longer the thing it
              names, and the two ways out of that are the two buttons. */}
          {!integrityMatchesPreset && !!activeIntegrityPreset && !writingNew && (
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12, color: "#7b8a7e" }}>
                Edited since it was loaded.
              </span>

              {canSaveOver && (
                <button
                  type="button"
                  disabled={isRunning || isSavingIntegrityPreset}
                  onClick={() => void saveIntegrityPreset(false)}
                  style={linkButtonStyle(isRunning || isSavingIntegrityPreset)}
                >
                  {isSavingIntegrityPreset ? "Saving…" : "Save changes"}
                </button>
              )}

              <button
                type="button"
                disabled={isRunning || isSavingIntegrityPreset}
                onClick={() => applyIntegrityPreset(activeIntegrityPreset)}
                style={linkButtonStyle(isRunning || isSavingIntegrityPreset)}
              >
                Undo
              </button>
            </div>
          )}

          {/* ---------- Naming a new one ---------- */}
          {writingNew && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 10,
                padding: 12,
                borderRadius: 10,
                border: "1px solid #dceadd",
                background: "#f7faf6",
              }}
            >
              <input
                type="text"
                value={newIntegrityPresetName ?? ""}
                aria-label="Preset name"
                placeholder="Preset name"
                autoFocus
                disabled={isSavingIntegrityPreset}
                onChange={(e) => setNewIntegrityPresetName(e.target.value)}
                style={cardFieldStyle}
              />

              {/* Refused by the server for anyone else, so it is only offered
                  to someone it would work for. */}
              {isAdmin && (
                <label style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={newIntegrityPresetIsSystem}
                    disabled={isSavingIntegrityPreset}
                    onChange={(e) => setNewIntegrityPresetIsSystem(e.target.checked)}
                    style={{ width: 15, height: 15, marginTop: 2, accentColor: "#2e7d32" }}
                  />

                  <span style={{ fontSize: 12.5, color: "#3d473f" }}>
                    System preset{" "}
                    <span style={cardHintStyle}>Shared with every account.</span>
                  </span>
                </label>
              )}

              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  disabled={isSavingIntegrityPreset}
                  onClick={() => void saveIntegrityPreset(true)}
                  style={{
                    ...defaultButtonStyle,
                    height: 36,
                    padding: "0 14px",
                    fontSize: 13,
                    cursor: isSavingIntegrityPreset ? "not-allowed" : "pointer",
                    opacity: isSavingIntegrityPreset ? 0.6 : 1,
                  }}
                >
                  {isSavingIntegrityPreset ? "Saving…" : "Save preset"}
                </button>

                <button
                  type="button"
                  disabled={isSavingIntegrityPreset}
                  onClick={() => {
                    setNewIntegrityPresetName(null);
                    setIntegrityPresetError(null);
                  }}
                  style={{
                    ...lessPriorityButtonStyle,
                    height: 36,
                    padding: "0 14px",
                    fontSize: 13,
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {integrityPresetError && renderCardNote(integrityPresetError, "bad")}
          {integrityNotice && !integrityPresetError && renderCardNote(integrityNotice, "ok")}
        </div>

        {/* ---------- Which columns ---------- */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={cardRowStyle}>
            <span style={cardLabelStyle}>
              Fields to validate{" "}
              <span style={cardHintStyle}>
                ({chosen}/{total || chosen})
              </span>
            </span>

            <button
              type="button"
              disabled={isRunning || total === 0}
              onClick={() => {
                integrityTouchedRef.current = true;
                setIntegrityNotice(null);
                setIntegrityFields(
                  everyColumn ? [] : integrityColumns.map((field) => field.key)
                );
              }}
              style={linkButtonStyle(isRunning || total === 0)}
            >
              {everyColumn ? "Clear all" : "Select all"}
            </button>
          </div>

          {total === 0 ? (
            <span style={{ fontSize: 12.5, color: "#7b8a7e" }}>
              {isLoadingFields ? "Loading columns…" : "The column list is empty."}
            </span>
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(min(210px, 100%), 1fr))",
                gap: 10,
              }}
            >
              {integrityGroups.map((group) => {
                const keys = group.items.map((field) => field.key);
                const all = keys.every((key) => integrityFields.includes(key));
                const some = !all && keys.some((key) => integrityFields.includes(key));

                return (
                  <div
                    key={group.key}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 7,
                      padding: 12,
                      borderRadius: 10,
                      border: "1px solid #dfe6dc",
                      background: "#fff",
                    }}
                  >
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        cursor: isRunning ? "not-allowed" : "pointer",
                      }}
                      title={group.note}
                    >
                      <input
                        type="checkbox"
                        checked={all}
                        // Half a box is its own state: without it a group with
                        // three of seven ticked reads as none ticked.
                        ref={(node) => {
                          if (node) node.indeterminate = some;
                        }}
                        disabled={isRunning}
                        onChange={() => toggleIntegrityGroup(keys, !all)}
                        style={{ width: 15, height: 15, accentColor: "#2e7d32" }}
                      />

                      <span style={{ fontSize: 13, fontWeight: 600, color: "#1f2a1f" }}>
                        {group.title}
                      </span>

                      <span style={cardHintStyle}>{group.note}</span>
                    </label>

                    {group.items.map((field) => (
                      <label
                        key={field.key}
                        title={field.description || undefined}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          paddingLeft: 2,
                          cursor: isRunning ? "not-allowed" : "pointer",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={integrityFields.includes(field.key)}
                          disabled={isRunning}
                          onChange={() => toggleIntegrityField(field.key)}
                          style={{ width: 15, height: 15, accentColor: "#2e7d32" }}
                        />

                        <span style={{ fontSize: 12.5, color: "#3d473f" }}>{field.label}</span>
                      </label>
                    ))}
                  </div>
                );
              })}
            </div>
          )}

          {chosen === 0 && total > 0 && (
            <span style={{ fontSize: 12, lineHeight: 1.5, color: "#b45309" }}>
              Tick at least one column. A check with none has nothing to look at.
            </span>
          )}
        </div>

        {/* ---------- Anything else, in their own words ---------- */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label htmlFor="integrity-instructions" style={cardLabelStyle}>
            Special instructions <span style={cardHintStyle}>— optional</span>
          </label>

          <textarea
            id="integrity-instructions"
            value={integrityInstructions}
            disabled={isRunning}
            onChange={(e) => {
              integrityTouchedRef.current = true;
              setIntegrityNotice(null);
              setIntegrityInstructions(e.target.value);
            }}
            rows={4}
            placeholder="For example, ignore N/A in Country/address."
            style={{
              ...cardFieldStyle,
              background: isRunning ? "#f6f8f5" : "#fff",
              resize: "vertical",
            }}
          />
        </div>
      </div>
    );
  };

  /**
   * The Target Audience Match check's card: which brief scores the contacts,
   * and the brief itself, open for editing where it is about to be used.
   */
  const renderBriefConfig = () => {
    const accountBriefs = briefs.filter((brief) => !brief.isSystem);
    const systemBriefs = briefs.filter((brief) => brief.isSystem);

    const editable = isWritingNewBrief || (!!activeBrief && canEditBrief(activeBrief));
    const locked = isRunning || isSavingBrief;

    if (briefs.length === 0 && !isWritingNewBrief) {
      return (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-start",
            gap: 12,
            padding: 14,
            borderRadius: 10,
            border: "1px dashed #cfd9cb",
          }}
        >
          <span style={{ fontSize: 12.5, lineHeight: 1.55, color: "#56625a" }}>
            No briefs yet. Target Audience Match scores every contact against one —
            which companies belong in the audience, and which job titles — so write the
            first one before running the check.
          </span>

          <button
            type="button"
            onClick={startNewBrief}
            disabled={isRunning}
            style={{
              ...defaultButtonStyle,
              height: 38,
              padding: "0 15px",
              fontSize: 13,
              cursor: isRunning ? "not-allowed" : "pointer",
              opacity: isRunning ? 0.5 : 1,
            }}
          >
            + New brief
          </button>
        </div>
      );
    }

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={cardRowStyle}>
            <span style={cardLabelStyle}>Targeting brief</span>

            {!isWritingNewBrief && (
              <button
                type="button"
                disabled={locked}
                onClick={startNewBrief}
                style={linkButtonStyle(locked)}
              >
                + New brief
              </button>
            )}
          </div>

          <select
            value={isWritingNewBrief ? "" : briefId ?? ""}
            aria-label="Targeting brief"
            disabled={locked || isWritingNewBrief}
            onChange={(e) => setBriefId(Number(e.target.value) || null)}
            style={{
              ...cardSelectStyle,
              background: locked || isWritingNewBrief ? "#f6f8f5" : "#fff",
              cursor: locked || isWritingNewBrief ? "not-allowed" : "pointer",
            }}
          >
            {isWritingNewBrief && <option value="">New brief</option>}

            {/* Grouped, so the shared briefs and the account's own are told
                apart without reading the suffix on every row. */}
            {systemBriefs.length > 0 && (
              <optgroup label="System briefs">
                {systemBriefs.map((brief) => (
                  <option key={brief.id} value={brief.id}>
                    {brief.name}
                    {brief.isDefault ? " · default" : ""}
                  </option>
                ))}
              </optgroup>
            )}

            {accountBriefs.length > 0 && (
              <optgroup label="Account briefs">
                {accountBriefs.map((brief) => (
                  <option key={brief.id} value={brief.id}>
                    {brief.name}
                    {brief.isDefault ? " · default" : ""}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        {/* A system brief is the admin's wording rather than the user's. It
            still scores every contact; it is simply not shown to someone who
            could not change a word of it, who has the description to tell the
            briefs apart. */}
        {briefTextIsHidden ? (
          <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.55, color: "#56625a" }}>
            {activeBrief?.description || "No description was saved for this brief."}
            {" · Managed by admin"}
          </p>
        ) : (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label htmlFor="brief-draft-name" style={cardLabelStyle}>
                Brief name
              </label>

              <input
                id="brief-draft-name"
                type="text"
                value={briefDraftName}
                readOnly={!editable}
                disabled={locked}
                onChange={(e) => setBriefDraftName(e.target.value)}
                placeholder="What this audience is called"
                style={{
                  ...cardFieldStyle,
                  background: editable && !locked ? "#fff" : "#f8faf8",
                }}
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label htmlFor="brief-draft-description" style={cardLabelStyle}>
                Brief description <span style={cardHintStyle}>Shown in results</span>
              </label>

              <textarea
                id="brief-draft-description"
                value={briefDraftDescription}
                readOnly={!editable}
                disabled={locked}
                onChange={(e) => setBriefDraftDescription(e.target.value)}
                rows={3}
                placeholder="One sentence saying who this brief is for."
                style={{
                  ...cardFieldStyle,
                  background: editable && !locked ? "#fff" : "#f8faf8",
                  resize: "vertical",
                }}
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label htmlFor="brief-draft-text" style={cardLabelStyle}>
                Targeting criteria <span style={cardHintStyle}>Used to score contacts</span>
              </label>

              <textarea
                id="brief-draft-text"
                value={briefDraftText}
                readOnly={!editable}
                disabled={locked}
                onChange={(e) => setBriefDraftText(e.target.value)}
                rows={8}
                placeholder="Which companies belong in the audience, and which job titles."
                style={{
                  ...cardFieldStyle,
                  background: editable && !locked ? "#fff" : "#f8faf8",
                  resize: "vertical",
                }}
              />
            </div>
          </>
        )}

        {/* What a save did is reported once, over the whole section, where
            the brief manager's own notices appear too. */}
        {briefDraftError && renderCardNote(briefDraftError, "bad")}

        {/* An edit reaches every run that uses the brief, so it is worth
            saying so beside the button that does it. */}
        {editable && briefDraftIsDirty && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <span style={{ fontSize: 11.5, lineHeight: 1.5, color: "#7b8a7e" }}>
              {isWritingNewBrief
                ? "Saved to this account, for any run."
                : "Changes apply to every run that uses this brief."}
            </span>

            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                disabled={locked}
                onClick={cancelBriefDraft}
                style={{
                  ...lessPriorityButtonStyle,
                  height: 36,
                  padding: "0 14px",
                  fontSize: 13,
                }}
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={locked}
                onClick={() => void saveBriefDraft()}
                style={{
                  ...defaultButtonStyle,
                  height: 36,
                  padding: "0 14px",
                  fontSize: 13,
                  cursor: locked ? "not-allowed" : "pointer",
                  opacity: locked ? 0.6 : 1,
                }}
              >
                {isSavingBrief ? "Saving…" : isWritingNewBrief ? "Create brief" : "Save brief"}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  /**
   * One check as a tile.
   *
   * The same shape as the task and workflow tiles in the other two panels:
   * radio, name, what it does, and the way in to whatever it is run against.
   * No glyph and no credit pill at this width — the glyph repeats what the
   * name says, and what the run costs is in the footer beside the button
   * that spends it.
   */
  const renderCheckTile = (type: CheckTypeInfo) => {
    const isSelected = type.key === checkType;
    const isExpanded = isSelected && collapsedCheck !== type.key;

    return (
      <div
        key={type.key}
        role="presentation"
        onClick={
          isRunning
            ? undefined
            : () => {
                setCheckType(type.key);
                setCollapsedCheck(null);
              }
        }
        style={{
          // A point less padding under the thicker selected border, so the
          // tile does not grow by a pixel as it is picked.
          padding: isSelected ? 13 : 14,
          borderRadius: 12,
          border: `${isSelected ? 2 : 1}px solid ${isSelected ? "#4caf50" : "#dfe6dc"}`,
          background: isSelected ? "#f1f8ee" : "#fff",
          cursor: isRunning ? "not-allowed" : "pointer",
          opacity: isRunning ? 0.7 : 1,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          <input
            type="radio"
            name={`validation-check-${mode}`}
            aria-label={VALIDATION_CHECK_LABELS[type.key] || type.label}
            checked={isSelected}
            disabled={isRunning}
            // Picking a check opens it: the settings are the reason to pick
            // one, and arriving at a shut card would hide them behind a
            // second click nobody asked for.
            onChange={() => {
              setCheckType(type.key);
              setCollapsedCheck(null);
            }}
            style={{
              width: 16,
              height: 16,
              margin: "3px 0 0",
              flexShrink: 0,
              accentColor: "#2e7d32",
            }}
          />

          <div style={{ flex: "1 1 auto", minWidth: 0 }}>
            <div style={{ marginBottom: 4 }}>
              <span style={{ fontSize: 14.5, fontWeight: 600, color: "#1f2a1f" }}>
                {VALIDATION_CHECK_LABELS[type.key] || type.label}
              </span>
            </div>

            {/* Printed as the server wrote it. */}
            <span style={{ fontSize: 12.5, lineHeight: 1.5, color: "#56625a" }}>
              {type.description}
            </span>
          </div>

          {/* Folds the chosen check's settings away, for reading the list of
              checks without a form in the middle of it.

              On a check that is not chosen it picks that check instead, open:
              the arrow points at settings, and settings are for the run being
              set up, so there is nothing for it to open on a check that is
              not the one about to run. */}
          <button
            type="button"
            disabled={isRunning}
            aria-expanded={isExpanded}
            aria-label={
              isExpanded
                ? `Hide ${VALIDATION_CHECK_LABELS[type.key] || type.label} settings`
                : `Show ${VALIDATION_CHECK_LABELS[type.key] || type.label} settings`
            }
            onClick={(e) => {
              // The card beneath this selects the check; without this a
              // click meant to fold it would unfold it again on the way out.
              e.stopPropagation();

              if (!isSelected) {
                setCheckType(type.key);
                setCollapsedCheck(null);
                return;
              }

              setCollapsedCheck(isExpanded ? type.key : null);
            }}
            style={{
              flexShrink: 0,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 26,
              height: 26,
              padding: 0,
              border: 0,
              borderRadius: 7,
              background: "transparent",
              color: isSelected ? "#2b6c2e" : "#8a978c",
              cursor: isRunning ? "not-allowed" : "pointer",
            }}
          >
            <span
              aria-hidden="true"
              style={{
                display: "inline-flex",
                transform: isExpanded ? "rotate(180deg)" : "none",
                transition: "transform 120ms ease",
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </span>
          </button>
        </div>

        {/* What the picked check is run against, inside the card that picks
            it. Only on the picked one: a column list under a check nobody is
            running is a setting for a run that is not about to happen.

            Clicks stop here. The card itself selects the check, and a tick
            box inside it would otherwise be selecting the check again on its
            way past. */}
        {isExpanded && (
          <div
            role="presentation"
            onClick={(e) => e.stopPropagation()}
            style={{
              marginTop: 12,
              paddingTop: 12,
              borderTop: "1px solid #dceadd",
              cursor: "default",
            }}
          >
            {type.key === "data_integrity"
              ? renderIntegrityConfig()
              : type.key === "contact_fit"
                ? renderBriefConfig()
                : renderValidateConfig()}
          </div>
        )}
      </div>
    );
  };

  /**
   * The compact Validate panel: the checks as tiles, then whatever the
   * picked one is run against.
   *
   * Only the brief manager and the brief editor take the full width, for the
   * same reason as in the other two panels: they are working on the briefs
   * themselves rather than on the run being set up.
   */
  const renderValidateChooser = () => {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {briefNotice && (
          <div
            style={{
              padding: "9px 12px",
              borderRadius: 9,
              border: "1px solid #dceadd",
              background: "#f1f8ee",
              fontSize: 12.5,
              color: "#2b6c2e",
            }}
          >
            {briefNotice}
          </div>
        )}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 600, color: "#1f2a1f" }}>
            Choose a check
          </h3>

          {/* Only Target Audience Match has saved things behind it, so the
              link appears with it rather than over checks it cannot open
              anything for. */}
          {needsBrief && (
            <button
              type="button"
              disabled={isRunning}
              onClick={() => {
                setBriefNotice(null);
                setBriefView("manage");
              }}
              style={linkButtonStyle(isRunning)}
            >
              Manage briefs
            </button>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {checkTypes.map(renderCheckTile)}
        </div>

        {renderValidateContext()}
      </div>
    );
  };

  if (insights) {
    const question = instructions;
    const writingNew = newInsightsPresetName !== null;
    const presetBusy = isStarting || isSavingPreset;

    // Said next to the button, so a click that cannot do anything is explained.
    const blockedBecause =
      contactCount === 0
        ? "Select at least one contact."
        : !question.trim()
          ? "Add a research question."
          : !answerField
            ? "Choose an answer attribute."
            : null;
    const canResearch = !isStarting && !isRunning && !blockedBecause;
    const insightCredits = creditsForContacts(contactCount, "data_enhancement");

    return (
      <CommonSidePanel
        isOpen={isOpen}
        onClose={onClose}
        title="Insights"
        subtitle={`Research one topic for the ${contactCount} selected contact${plural}.`}
        icon={
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2e7d32"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 18h6" />
            <path d="M10 21h4" />
            <path d="M12 3a6 6 0 0 1 3.5 10.9c-.5.4-.8 1-.8 1.6H9.3c0-.6-.3-1.2-.8-1.6A6 6 0 0 1 12 3Z" />
          </svg>
        }
        width="min(560px, 100vw)"
        bodyPadding="24px 28px"
        footerContent={
          <div style={{ display: "flex", flexDirection: "column", gap: 12, width: "100%", minWidth: 0 }}>
            {renderProgress()}

            <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
              <span style={{ fontWeight: 700, color: "#1f2a1f", fontSize: 15 }}>
                {contactCount} contact{plural} · {insightCredits} credit{insightCredits === 1 ? "" : "s"}
              </span>
              <span role="status" style={{
                color: blockedBecause && !isRunning ? "#b91c1c" : "#56625a",
                fontSize: 12,
                lineHeight: 1.45,
              }}>
                {blockedBecause && !isRunning
                  ? blockedBecause
                  : "One credit per ten contacts. An answer that is already there is replaced."}
              </span>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <button type="button" onClick={onClose} className="button secondary"
                style={{ ...lessPriorityButtonStyle, height: 46, padding: "0 22px" }}>
                {job?.isFinished ? "Close" : isRunning ? "Minimise panel" : "Cancel"}
              </button>
              {isRunning && (
                <button type="button" onClick={() => void stop()}
                  disabled={isStopping || job?.status === "cancelling"}
                  style={{
                    height: 46,
                    padding: "0 18px",
                    borderRadius: 10,
                    border: "1px solid #eccfcc",
                    background: "#fff",
                    color: "#b3261e",
                    fontFamily: "inherit",
                    fontSize: 14,
                    fontWeight: 600,
                    cursor: isStopping || job?.status === "cancelling" ? "not-allowed" : "pointer",
                    opacity: isStopping || job?.status === "cancelling" ? 0.55 : 1,
                  }}>
                  {isStopping || job?.status === "cancelling" ? "Stopping…" : "Stop research"}
                </button>
              )}
              {/* Admin only, and only once there is a run to look into. The
                  endpoint checks this again: hiding a button is not a rule. */}
              {isAdmin && job && (
                <button type="button" onClick={openTrace} className="button secondary"
                  style={{ ...lessPriorityButtonStyle, height: 46, padding: "0 22px" }}>
                  View details
                </button>
              )}
              <button type="button" onClick={runInsights} disabled={!canResearch} className="button primary"
                style={{
                  ...defaultButtonStyle,
                  height: 46,
                  padding: "0 22px",
                  cursor: canResearch ? "pointer" : "not-allowed",
                  opacity: canResearch ? 1 : 0.5,
                }}>
                {isStarting
                  ? "Starting…"
                  : isRunning
                    ? "Researching…"
                    : `Research ${contactCount} contact${plural}`}
              </button>
            </div>
          </div>
        }
      >
        {error && (
          <div role="alert" style={{
            marginBottom: 20,
            padding: "10px 14px",
            borderRadius: 8,
            border: "1px solid #fecaca",
            background: "#fef2f2",
            color: "#b91c1c",
            fontSize: 13,
            lineHeight: 1.5,
          }}>
            {error}
          </div>
        )}
        <div className="insights-run-form">
          <div className="insights-run-heading">
            <h3>What would you like to know?</h3>
            {!writingNew && (
              <button type="button" disabled={presetBusy} style={linkButtonStyle(presetBusy)}
                onClick={() => {
                  setNewInsightsPresetName("");
                  setNewInsightsPresetIsSystem(false);
                  setInsightsPresetError(null);
                  setInsightsPresetNotice(null);
                }}>
                + New preset
              </button>
            )}
          </div>
          <div className="insights-run-topics">
            {presets.map((preset) => (
              <button type="button" key={preset.id} aria-pressed={activePresetId === preset.id}
                title={preset.description ?? undefined}
                onClick={() => applyPreset(preset)}>
                {preset.name}
              </button>
            ))}
            <button type="button" aria-pressed={activePresetId === null}
              onClick={() => {
                setActivePresetId(null);
                setInstructions("");
                setPickedAnswerKey("");
                setNewInsightsPresetName(null);
                setInsightsPresetError(null);
                setInsightsPresetNotice(null);
              }}>
              + Ask anything
            </button>
          </div>
          {activeInsightsPreset && !insightsMatchesPreset && !writingNew && (
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12, color: "#7b8a7e" }}>Edited since it was loaded.</span>
              {canEditPreset(activeInsightsPreset) && (
                <button type="button" disabled={presetBusy} style={linkButtonStyle(presetBusy)}
                  onClick={() => void saveInsightsPreset(false)}>
                  {isSavingPreset ? "Saving…" : "Save changes"}
                </button>
              )}
              <button type="button" disabled={presetBusy} style={linkButtonStyle(presetBusy)}
                onClick={() => applyPreset(activeInsightsPreset)}>
                Undo
              </button>
            </div>
          )}
          {writingNew && (
            <div className="insights-new-preset">
              <input type="text" aria-label="Preset name" placeholder="Preset name" autoFocus
                maxLength={200} value={newInsightsPresetName ?? ""} disabled={isSavingPreset}
                onChange={(event) => setNewInsightsPresetName(event.target.value)}
                style={cardFieldStyle} />
              <small>Saves the question, scope and answer attribute set below.</small>
              {isAdmin && (
                <label className="insights-run-checkbox">
                  <input type="checkbox" checked={newInsightsPresetIsSystem} disabled={isSavingPreset}
                    onChange={(event) => setNewInsightsPresetIsSystem(event.target.checked)} />
                  <span>System preset <span style={cardHintStyle}>Shared with every account.</span></span>
                </label>
              )}
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" disabled={isSavingPreset} onClick={() => void saveInsightsPreset(true)}
                  style={{ ...defaultButtonStyle, height: 36, padding: "0 14px", opacity: isSavingPreset ? 0.6 : 1 }}>
                  {isSavingPreset ? "Saving…" : "Save preset"}
                </button>
                <button type="button" disabled={isSavingPreset}
                  onClick={() => {
                    setNewInsightsPresetName(null);
                    setInsightsPresetError(null);
                  }}
                  style={{ ...lessPriorityButtonStyle, height: 36, padding: "0 14px" }}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          {insightsPresetError && renderCardNote(insightsPresetError, "bad")}
          {insightsPresetNotice && !insightsPresetError && renderCardNote(insightsPresetNotice, "ok")}
          <label className="insights-run-field">
            <span>Research question</span>
            <textarea rows={5} value={question} onChange={(event) => setInstructions(event.target.value)} />
          </label>
          <InsightsSincePicker value={insightsSince} onChange={setInsightsSince} />
          <label className="insights-run-field">
            <span>Research each</span>
            <select value={researchScope} onChange={(event) => setResearchScope(event.target.value)}>
              <option value="organisation">Organisation</option>
              <option value="contact">Contact</option>
            </select>
          </label>
          <label className="insights-run-field">
            <span>Answer attribute</span>
            <select value={answerField?.key ?? ""} onChange={(event) => setPickedAnswerKey(event.target.value)}>
              <option value="" disabled>
                {isLoadingFields ? "Loading custom attributes…" : "Choose a custom attribute"}
              </option>
              {customAttributes.map((field) => (
                <option key={field.key} value={field.key} disabled={!holdsInsight(field)}>
                  {field.label}{holdsInsight(field) ? "" : " (not a text attribute)"}
                </option>
              ))}
            </select>
          </label>
          {!isLoadingFields && !answerField && (
            <small>
              {customAttributes.length === 0
                ? "This account has no custom attributes yet. Create a Long Text one first."
                : presetDestination
                  ? `There is no text attribute called “${presetDestination}” in this account. Choose another or create it.`
                  : "The answer is saved here for each contact."}
            </small>
          )}
          {renderNote("Everything held in the contact’s columns is sent to the AI. Contacts are researched in batches, and you can close this panel while it runs.")}
        </div>

        {/* The run, link by link. A modal rather than part of the panel: the
            panel is 420px wide and this is pages of search results. */}
        <AppModal
          isOpen={isTraceOpen}
          onClose={() => setIsTraceOpen(false)}
          size="large"
          customContent={
            <InsightsTraceView
              batches={traceBatches}
              batchCount={traceCount}
              isLoading={isLoadingTrace}
              error={traceError}
              onClose={() => setIsTraceOpen(false)}
            />
          }
        />
      </CommonSidePanel>
    );
  }

  return (
    <CommonSidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={RUN_WORDS[mode].title}
      subtitle={
        mode === "emails"
          ? `Search for an address for the ${contactCount} selected contact${plural}.`
          : mode === "enrich"
            ? `Choose what to do for the ${contactCount} selected contact${plural}.`
            : `Choose a check to run over the ${contactCount} selected contact${plural}.`
      }
      icon={
        mode !== "validate" ? (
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
      // The flow editor needs room to draw, so the panel goes full screen
      // while a preset is being edited as a flow.
      width={
        flowEditorOpen
          ? "100vw"
          : compactEmailPanel || compactEnrichPanel || compactValidatePanel
            ? "min(560px, 100vw)"
            : "min(1040px, 100vw)"
      }
      bodyPadding="24px 28px"
      footerContent={
        // The footer is a column so the run can sit above the buttons and stay
        // on screen whatever the body is scrolled to. It wraps every face of
        // the panel, so minimising mid-run and coming back to Manage briefs
        // still shows how far the run has got.
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 12,
            width: "100%",
            minWidth: 0,
          }}
        >
          {renderProgress()}

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 12,
              minWidth: 0,
            }}
          >
            {
        // Each face of a managed section brings its own footer: the buttons
        // act on the box above them, and a Start button under a half-written
        // preset or brief would be acting on something else entirely.
        managedView === "manage" ? (
          <>
            <span style={{ color: "#56625a", fontSize: 12.5, lineHeight: 1.45, minWidth: 0 }}>
              Nothing here starts a run.
            </span>

            <button
              className="button primary"
              onClick={() => {
                if (managedKind === "preset") {
                  setPresetView("choose");
                  setPresetNotice(null);
                } else if (managedKind === "email") {
                  setEmailPresetView("choose");
                  setEmailPresetNotice(null);
                } else {
                  setBriefView("choose");
                  setBriefNotice(null);
                }
              }}
              style={{ ...defaultButtonStyle, height: 46, padding: "0 22px", flexShrink: 0 }}
            >
              {managedKind === "brief" ? "Back to the check" : "Back to enrichment"}
            </button>
          </>
        ) : managedView === "editor" ? (
          <>
            <span style={{ color: "#56625a", fontSize: 12.5, lineHeight: 1.45, minWidth: 0 }}>
              {(managedKind === "preset"
                ? editorIsSystem
                : managedKind === "email"
                  ? emailEditorIsSystem
                  : briefEditorIsSystem)
                ? "Saved for every account."
                : "Saved to this account, for any run."}
            </span>

            <div style={{ display: "flex", gap: 10, flexShrink: 0 }}>
              <button
                className="button secondary"
                onClick={() => {
                  if (managedKind === "preset") {
                    setEditorError(null);
                    setPresetView(editorReturn);
                  } else if (managedKind === "email") {
                    setEmailEditorError(null);
                    setEmailPresetView(emailEditorReturn);
                  } else {
                    setBriefEditorError(null);
                    setBriefView(briefEditorReturn);
                  }
                }}
                disabled={isSavingManaged}
                style={{ ...lessPriorityButtonStyle, height: 46, padding: "0 22px" }}
              >
                Cancel
              </button>

              <button
                className="button primary"
                onClick={() =>
                  void (managedKind === "preset"
                    ? savePresetEditor()
                    : managedKind === "email"
                      ? saveEmailPresetEditor()
                      : saveBriefEditor())
                }
                disabled={isSavingManaged}
                style={{
                  ...defaultButtonStyle,
                  height: 46,
                  padding: "0 22px",
                  cursor: isSavingManaged ? "not-allowed" : "pointer",
                  opacity: isSavingManaged ? 0.6 : 1,
                }}
              >
                {isSavingManaged
                  ? "Saving…"
                  : managedKind === "brief"
                    ? "Save brief"
                    : "Save preset"}
              </button>
            </div>
          </>
        ) : (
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
              {/* A run keeps going on the server once the panel is shut, so
                  while one is in flight this closes the panel rather than
                  stopping the run — stopping is the button beside it. */}
              {job?.isFinished ? "Close" : isRunning ? "Minimise panel" : "Cancel"}
            </button>

            {/* Only while something is actually running: a stop button on a
                finished run has nothing to act on, and one that is greyed out
                on every other view is noise. */}
            {isRunning && (
              <button
                onClick={() => void stop()}
                disabled={isStopping || job?.status === "cancelling"}
                style={{
                  height: 46,
                  padding: "0 18px",
                  borderRadius: 10,
                  border: "1px solid #eccfcc",
                  background: "#fff",
                  color: "#b3261e",
                  fontFamily: "inherit",
                  fontSize: 14,
                  fontWeight: 600,
                  flexShrink: 0,
                  cursor: isStopping || job?.status === "cancelling" ? "not-allowed" : "pointer",
                  opacity: isStopping || job?.status === "cancelling" ? 0.55 : 1,
                }}
              >
                {job?.status === "cancelling"
                  ? "Stopping…"
                  : isStopping
                    ? "Stopping…"
                    : `Stop ${RUN_WORDS[mode].noun}`}
              </button>
            )}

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
              {mode !== "validate" && (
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
                      : `${RUN_WORDS[mode].verb} ${contactCount} contact${plural}`}
            </button>
          </div>
        </>
        )
            }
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

      {mode === "validate" ? (
        // The checks as tiles, with whatever the picked one is run against
        // under them. The brief manager and the brief editor are the only
        // faces that take the panel to full width — they are working on the
        // briefs themselves rather than on the run being set up.
        briefSection === "choose" ? (
          renderValidateChooser()
        ) : (
          renderManagedSection({
            chooseLabel: "Choose a check",
            manageLabel: "Manage briefs",
            ariaLabel: "Targeting briefs",
            view: briefSection,
            editorFrom: briefEditorReturn,
            onPick: (next) => {
              setBriefEditorError(null);
              setBriefView(next);
              if (next === "choose") setBriefNotice(null);
            },
            children:
              briefSection === "manage" ? renderBriefManager() : renderBriefEditor(),
          })
        )
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {/* What is about to run, across the top. Which one is picked is the
              question everything below answers to, so it reads as the question
              before the settings rather than a column beside them.

              A panel that offers exactly one — Find emails and Enrich data
              both do — shows no card at all: a radio group of one is not a
              choice, and what it costs is written in the footer beside the
              button that spends it. */}
          {checkTypes.length > 1 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <h2 style={sectionHeadingStyle}>
                {mode === "emails" ? "1 · Email search" : "1 · Enrichment type"}
              </h2>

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
          )}

          {needsFields ? (
            // The chooser stands on its own: with no tabs over it the narrow
            // panel reads as one question, and Manage presets — the link in
            // its heading — is what opens the full-width pair of faces that
            // do have tabs to switch between.
            presetSection === "choose" ? (
              renderPresetChooser()
            ) : (
              renderManagedSection({
                chooseLabel: "Choose a task",
                manageLabel: "Manage presets",
                ariaLabel: "Presets",
                view: presetSection,
                editorFrom: editorReturn,
                onPick: (next) => {
                  setEditorError(null);
                  setPresetView(next);
                  if (next === "choose") setPresetNotice(null);
                },
                children:
                  presetSection === "manage"
                    ? renderPresetManager()
                    : renderPresetEditor(),
              })
            )
          ) : needsEmailPreset ? (
            // The chooser stands on its own: with no tabs over it the narrow
            // panel reads as one question, and Manage presets — the link in
            // its heading — is what opens the full-width pair of faces that
            // do have tabs to switch between.
            emailPresetSection === "choose" ? (
              renderEmailPresetChooser()
            ) : (
              renderManagedSection({
                chooseLabel: "Choose a preset",
                manageLabel: "Manage presets",
                ariaLabel: "Email enrichment presets",
                view: emailPresetSection,
                editorFrom: emailEditorReturn,
                onPick: (next) => {
                  setEmailEditorError(null);
                  setEmailPresetView(next);
                  if (next === "choose") setEmailPresetNotice(null);
                },
                children:
                  emailPresetSection === "manage"
                    ? renderEmailPresetManager()
                    : renderEmailPresetEditor(),
              })
            )
          ) : (
            renderNote(
              "Results update the Email Validity score in the grid. No other column is touched."
            )
          )}

        </div>
      )}
    </CommonSidePanel>
  );
};

export default ValidationRunPanel;
