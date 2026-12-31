import {
  SUGGESTION_ROW_KEYS,
  VALIDATION_SCORE_KEYS,
  parseSuggestions,
  type ValidationCheckType,
} from "../../../api/contactValidation";

/**
 * The checks-and-updates filter: one check, one result category, and the two
 * decision filters that cross it.
 *
 * It is a filter rather than a second grid because that is what a person is
 * doing when they open it: the list is still the list, and "show me the
 * contacts this check had something to say about" is the same kind of question
 * as "show me contacts in London". Keeping it a filter means the search box,
 * the column layout, sorting, paging and the Build view rules all keep
 * working underneath it, and closing the strip leaves the list exactly as it
 * was.
 *
 * The categories are score ranges rather than stored verdicts because a score
 * is what every check returns. One set of thresholds therefore reads the same
 * way for all five, and the ranges are the ones the grid's own badges use.
 */

/** At or above this a check has passed. */
export const CHECK_PASS_SCORE = 85;

/** Below this a check has failed; between the two it needs a person. */
export const CHECK_REVIEW_SCORE = 50;

/**
 * What the strip can show: the five checks, and Insights. Insights is kept out
 * of ValidationCheckType because it is not a check - it has no corrections to
 * accept and is not run from the check panels.
 */
export type ChecksBarType = ValidationCheckType | "insights";

const scoreKeyOf = (checkType: ChecksBarType): string =>
  checkType === "insights" ? "insightsConfidence" : VALIDATION_SCORE_KEYS[checkType];

export type ChecksTabKey =
  | "all"
  | "pass"
  | "review"
  | "fail"
  | "none"
  /** The enhancement check only: what the run did to the record. */
  | "newdata"
  | "changes"
  /** The email check only: an address the check put forward. */
  | "suggested"
  /** Insights only: it was researched and there was no answer. */
  | "notfound";

export interface ChecksFilterState {
  checkType: ChecksBarType;
  tab: ChecksTabKey;
  /** Only contacts whose corrections for this check have all been decided. */
  decidedOnly: boolean;
  /** Only contacts with a correction still waiting for a decision. */
  suggestionsOnly: boolean;
}

export const emptyChecksFilter = (
  checkType: ChecksBarType = "data_integrity"
): ChecksFilterState => ({
  checkType,
  tab: "all",
  decidedOnly: false,
  suggestionsOnly: false,
});

export interface ChecksTab {
  key: ChecksTabKey;
  label: string;
  help: string;
  /** The score range the category covers, for the Key panel. */
  range?: string;
}

const ALL_TAB: ChecksTab = {
  key: "all",
  label: "All",
  help: "Every contact matching your filters, including those this check has never run on.",
};

const NO_RESULT_TAB: ChecksTab = {
  key: "none",
  label: "No result",
  help: "There is no usable result for this check. It may not have run for this contact.",
};

const range = (low: number, high: number) => `${low}–${high}%`;

const band = (
  key: "pass" | "review" | "fail",
  label: string,
  help: string
): ChecksTab => ({
  key,
  label,
  help,
  range:
    key === "pass"
      ? range(CHECK_PASS_SCORE, 100)
      : key === "review"
        ? range(CHECK_REVIEW_SCORE, CHECK_PASS_SCORE - 1)
        : range(0, CHECK_REVIEW_SCORE - 1),
});

/**
 * What each check calls its three outcomes.
 *
 * The wording is the check's own, not a shared pass/fail: "Issues found" is
 * what a failed integrity check means, while the same score under Target
 * Audience Match means the contact is simply not who the brief asks for —
 * which is not a fault in the record and must not read like one.
 */
export const CHECK_TABS: Record<ChecksBarType, ChecksTab[]> = {
  data_integrity: [
    ALL_TAB,
    band("pass", "Consistent", "The record is internally consistent and nothing was flagged."),
    band("review", "Review", "The evidence is incomplete or conflicting. Open the result to see why."),
    band("fail", "Issues found", "One serious issue, or several smaller ones, brought the score below the review range."),
    NO_RESULT_TAB,
  ],
  live_contact: [
    ALL_TAB,
    band("pass", "Matched", "Current public evidence supports the saved company and job title."),
    band("review", "Review", "One of the two details could not be verified. Open the result to see which."),
    band("fail", "Mismatch", "The saved employment details conflict with the evidence found."),
    NO_RESULT_TAB,
  ],
  contact_fit: [
    ALL_TAB,
    band("pass", "Meets brief", "The company and role fit the targeting brief."),
    band("review", "Review", "The fit is uncertain and no decision has been recorded."),
    band("fail", "Outside brief", "The contact falls outside the brief. Their details may still be accurate."),
    NO_RESULT_TAB,
  ],
  /**
   * The email check sorts the same way the enhancement check does: an address
   * it has put forward is the thing to act on, and the score only places the
   * contacts it left alone. A low score with no address to offer is not a
   * verdict of its own — there is simply nothing to decide yet — so those
   * contacts sit in Needs review with the rest of the unresolved ones.
   */
  email_verification: [
    ALL_TAB,
    {
      key: "pass",
      label: "Address supported",
      range: range(CHECK_PASS_SCORE, 100),
      help: "The evidence supports the address held for this person, and the check offers no other.",
    },
    {
      key: "suggested",
      label: "Suggested emails",
      help: "The check put an address forward for this contact, either to fill an empty field or in place of the one held.",
    },
    {
      key: "review",
      label: "Needs review",
      range: range(0, CHECK_PASS_SCORE - 1),
      help: "The address or suggested replacement needs further review.",
    },
    NO_RESULT_TAB,
  ],
  /**
   * The enhancement check sorts by what the run did to the record, not by how
   * well it scored: a run that filled three empty columns and one that
   * rewrote three filled ones can share a score and mean opposite things to
   * the person reading the list. The categories stay exclusive — a contact
   * the check changed anything on is counted by that change, and the two
   * score categories cover the contacts it left alone.
   */
  data_enhancement: [
    ALL_TAB,
    {
      key: "pass",
      label: "Confirmed",
      range: range(CHECK_PASS_SCORE, 100),
      help: "Nothing to add: the check confirmed the fields it was asked for and proposes no value.",
    },
    {
      key: "newdata",
      label: "New data",
      help: "The check found a value for at least one column this contact had left empty.",
    },
    {
      key: "changes",
      label: "Changes",
      help: "The check proposes a different value for at least one column that already held one.",
    },
    {
      key: "review",
      label: "Partial",
      range: range(0, CHECK_PASS_SCORE - 1),
      help: "Nothing to add, and at least one requested field could not be confirmed.",
    },
    NO_RESULT_TAB,
  ],
  /**
   * The same bands as the badge in the Insights column, except that zero is
   * its own category: it means nothing was found, not that an answer is weak.
   */
  insights: [
    ALL_TAB,
    band("pass", "Strong answer", "A clear answer from a reliable source."),
    band("review", "Review", "There is an answer, but some of the evidence is uncertain. Open the result to see why."),
    {
      key: "fail",
      label: "Weak answer",
      range: range(1, CHECK_REVIEW_SCORE - 1),
      help: "There is an answer, but little evidence behind it. Check it before you use it.",
    },
    {
      key: "notfound",
      label: "Nothing found",
      range: "0%",
      help: "The contact was researched and no reliable answer was found. An answer saved earlier is kept.",
    },
    {
      key: "none",
      label: "Not researched",
      help: "Insights has not returned a result for this contact.",
    },
  ],
};

/** The checks offered by the strip, in the order the tools above it run. */
export const CHECKS_BAR_GROUPS: {
  label: string;
  checks: { checkType: ChecksBarType; label: string }[];
}[] = [
  {
    // A tool with one check is named for the tool, not the check: the menu
    // row and the strip's title then read as the thing a person came to do.
    label: "Enrich contacts",
    checks: [{ checkType: "data_enhancement", label: "Enrich contacts" }],
  },
  {
    label: "Find/correct emails",
    checks: [{ checkType: "email_verification", label: "Find/correct emails" }],
  },
  {
    label: "Validate contacts",
    checks: [
      { checkType: "data_integrity", label: "Data Integrity Check" },
      { checkType: "live_contact", label: "Employment Match" },
      { checkType: "contact_fit", label: "Target Audience Match" },
    ],
  },
  {
    label: "Insights",
    checks: [{ checkType: "insights", label: "Insights" }],
  },
];

export const checkBarLabel = (checkType: ChecksBarType): string =>
  CHECKS_BAR_GROUPS.flatMap((group) => group.checks).find(
    (check) => check.checkType === checkType
  )?.label ?? checkType;

interface FilterCondition {
  id: string;
  field: string;
  operator: string;
  value: string;
  joinWithPrevious?: string;
}

const conditionId = () => Math.random().toString(36).substring(2, 9);

const condition = (
  field: string,
  operator: string,
  value: string,
  first: boolean
): FilterCondition => ({
  id: conditionId(),
  field,
  operator,
  value,
  ...(first ? {} : { joinWithPrevious: "AND" }),
});

/**
 * The fields that count a check's corrections, waiting and decided.
 *
 * The server computes these per request from the suggestions blob rather than
 * storing them, so they can be filtered on like any other field — which is
 * what lets Suggestions and Decided match the whole list instead of the page
 * the grid happens to be holding.
 */
/**
 * The enhancement check's two outcome counts, computed by the server beside
 * the decision counts below: corrections that fill an empty column, and
 * corrections that replace a value the record already held. They count what
 * the run found, whatever has since been decided about it.
 */
export const ENHANCEMENT_OUTCOME_KEYS = {
  newData: "dataEnhancementNewDataSuggestions",
  changed: "dataEnhancementChangedSuggestions",
};

/**
 * The email check's one outcome count: addresses it put forward, whatever has
 * since been decided about them.
 */
export const EMAIL_SUGGESTED_KEY = "emailValiditySuggestedEmails";

export const SUGGESTION_FILTER_KEYS: Record<
  ValidationCheckType,
  { pending: string; decided: string }
> = {
  contact_fit: {
    pending: "contactFitPendingSuggestions",
    decided: "contactFitDecidedSuggestions",
  },
  data_integrity: {
    pending: "dataIntegrityPendingSuggestions",
    decided: "dataIntegrityDecidedSuggestions",
  },
  live_contact: {
    pending: "liveContactPendingSuggestions",
    decided: "liveContactDecidedSuggestions",
  },
  email_verification: {
    pending: "emailValidityPendingSuggestions",
    decided: "emailValidityDecidedSuggestions",
  },
  data_enhancement: {
    pending: "dataEnhancementPendingSuggestions",
    decided: "dataEnhancementDecidedSuggestions",
  },
};

/**
 * Whether a check proposes corrections for a person to decide on. Insights
 * does not: a run saves its answer straight into the attribute, so there is
 * never anything waiting to be accepted.
 */
export const hasDecisions = (
  checkType: ChecksBarType
): checkType is ValidationCheckType => checkType !== "insights";

/**
 * The whole strip as filter conditions: the category on the check's score
 * column, and either decision filter as "has more than none".
 *
 * `lt` and `gte` both ignore a row with no score — the server's comparison
 * needs a number on both sides — so the three bands exclude unchecked
 * contacts without having to say so, and "No result" asks for them by name.
 */
const stateConditions = (state: ChecksFilterState): FilterCondition[] => {
  const parts = categoryParts(state.checkType, state.tab, scoreKeyOf(state.checkType));

  if (hasDecisions(state.checkType)) {
    const decisions = SUGGESTION_FILTER_KEYS[state.checkType];
    if (state.suggestionsOnly) parts.push([decisions.pending, "gt", "0"]);
    if (state.decidedOnly) parts.push([decisions.decided, "gt", "0"]);
  }

  return parts.map(([f, operator, value], index) =>
    condition(f, operator, value, index === 0)
  );
};

/**
 * The chosen category as conditions, in the terms its own check sorts by.
 *
 * Three checks sort by score alone. The enhancement and email checks sort by
 * what the run did to the record first — a column filled, a value rewritten,
 * an address put forward — and fall back to the score only for the contacts
 * it left untouched. Either way the categories stay exclusive, so the counts
 * beside them add up to the list.
 *
 * "More than none" and "fewer than one" rather than equality because the
 * counts are numbers the server fills for every contact once a condition
 * names them, and the filter engine already has both operators.
 */
const categoryParts = (
  checkType: ChecksBarType,
  tab: ChecksTabKey,
  field: string
): [string, string, string][] => {
  const untouched: [string, string, string][] =
    checkType === "data_enhancement"
      ? [
          [ENHANCEMENT_OUTCOME_KEYS.newData, "lt", "1"],
          [ENHANCEMENT_OUTCOME_KEYS.changed, "lt", "1"],
        ]
      : checkType === "email_verification"
        ? [[EMAIL_SUGGESTED_KEY, "lt", "1"]]
        : [];

  switch (tab) {
    case "newdata":
      return [
        [ENHANCEMENT_OUTCOME_KEYS.newData, "gt", "0"],
        [ENHANCEMENT_OUTCOME_KEYS.changed, "lt", "1"],
      ];
    case "changes":
      // A run that both filled and rewrote columns is counted by the rewrite:
      // that is the half a person has to look at.
      return [[ENHANCEMENT_OUTCOME_KEYS.changed, "gt", "0"]];
    case "suggested":
      return [[EMAIL_SUGGESTED_KEY, "gt", "0"]];
    case "pass":
      return [...untouched, [field, "gte", String(CHECK_PASS_SCORE)]];
    case "review":
      // Where a check has an outcome category, everything below the pass mark
      // is one unresolved group; where it has none, review is the middle band
      // and the bottom one is a verdict of its own.
      return untouched.length
        ? [...untouched, [field, "lt", String(CHECK_PASS_SCORE)]]
        : [
            [field, "gte", String(CHECK_REVIEW_SCORE)],
            [field, "lt", String(CHECK_PASS_SCORE)],
          ];
    case "fail":
      return [
        ...(checkType === "insights"
          ? ([[field, "gte", "1"]] as [string, string, string][])
          : []),
        [field, "lt", String(CHECK_REVIEW_SCORE)],
      ];
    case "notfound":
      return [[field, "lt", "1"]];
    case "none":
      return [[field, "isEmpty", ""]];
    default:
      return [];
  }
};

/**
 * The strip folded into the filter the grid already sends.
 *
 * Its conditions go in a group of their own, joined with AND, so a rule built
 * in Build view and a choice made here narrow each other instead of one
 * quietly replacing the other.
 */
export const withChecksFilter = (
  baseFiltersJson: string | null,
  state: ChecksFilterState | null
): string | null => {
  const conditions = state ? stateConditions(state) : null;
  if (!conditions?.length) return baseFiltersJson;

  let groups: any[] = [];
  if (baseFiltersJson) {
    try {
      const parsed = JSON.parse(baseFiltersJson);
      if (Array.isArray(parsed?.groups)) groups = parsed.groups;
    } catch {
      groups = [];
    }
  }

  return JSON.stringify({
    logic: "GROUPS",
    groups: [
      ...groups,
      {
        id: conditionId(),
        ...(groups.length ? { joinWithPrevious: "AND" } : {}),
        conditions,
      },
    ],
  });
};

/** When each check last ran on a contact, as the grid's rows carry it. */
const CHECKED_AT_KEYS: Record<ChecksBarType, string> = {
  data_enhancement: "dataEnhancementCheckedAt",
  email_verification: "emailCheckedAt",
  data_integrity: "dataIntegrityCheckedAt",
  live_contact: "liveContactCheckedAt",
  contact_fit: "contactFitCheckedAt",
  insights: "insightsCheckedAt",
};

/** The check most recently run on any of these contacts, or null when none was. */
export const latestCheckIn = (rows: any[]): ChecksBarType | null => {
  let latest: ChecksBarType | null = null;
  let latestTime = -Infinity;

  for (const row of rows) {
    for (const checkType of Object.keys(CHECKED_AT_KEYS) as ChecksBarType[]) {
      const key = CHECKED_AT_KEYS[checkType];
      const time = Date.parse(row?.[key] ?? row?.validation?.[key] ?? "");
      if (time > latestTime) {
        latest = checkType;
        latestTime = time;
      }
    }
  }

  return latest;
};

/** True when any row carries a result for this check, so the strip is worth offering. */
export const rowsHaveCheckResults = (rows: any[]): boolean =>
  rows.some((row) =>
    [...Object.values(VALIDATION_SCORE_KEYS), scoreKeyOf("insights")].some((key) => {
      const score = row?.[key] ?? row?.validation?.[key];
      return score !== null && score !== undefined && score !== "";
    }) ||
    Object.values(SUGGESTION_ROW_KEYS).some(
      (key) => parseSuggestions(row?.[key]).length > 0
    )
  );
