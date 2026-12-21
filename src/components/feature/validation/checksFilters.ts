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

export type ChecksTabKey = "all" | "pass" | "review" | "fail" | "none";

export interface ChecksFilterState {
  checkType: ValidationCheckType;
  tab: ChecksTabKey;
  /** Only contacts whose corrections for this check have all been decided. */
  decidedOnly: boolean;
  /** Only contacts with a correction still waiting for a decision. */
  suggestionsOnly: boolean;
}

export const emptyChecksFilter = (
  checkType: ValidationCheckType = "data_integrity"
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
export const CHECK_TABS: Record<ValidationCheckType, ChecksTab[]> = {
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
  email_verification: [
    ALL_TAB,
    band("pass", "Address supported", "The evidence supports the address held for this person."),
    band("review", "Needs review", "The address, or a suggested replacement, needs a decision."),
    band("fail", "No usable address", "The search found nothing that supports an address for this contact."),
    NO_RESULT_TAB,
  ],
  data_enhancement: [
    ALL_TAB,
    band("pass", "Confirmed", "Every requested field was established or confirmed."),
    band("review", "Partial", "Some details were found, but at least one requested field could not be confirmed."),
    band("fail", "Little found", "Almost nothing could be established for the fields requested."),
    NO_RESULT_TAB,
  ],
};

/** The checks offered by the strip, in the order the tools above it run. */
export const CHECKS_BAR_GROUPS: {
  label: string;
  checks: { checkType: ValidationCheckType; label: string }[];
}[] = [
  {
    label: "Enrich data",
    checks: [{ checkType: "data_enhancement", label: "Data Enhancement" }],
  },
  {
    label: "Find emails",
    checks: [{ checkType: "email_verification", label: "Email validity" }],
  },
  {
    label: "Validate",
    checks: [
      { checkType: "data_integrity", label: "Data Integrity Check" },
      { checkType: "live_contact", label: "Employment Match" },
      { checkType: "contact_fit", label: "Target Audience Match" },
    ],
  },
];

export const checkBarLabel = (checkType: ValidationCheckType): string =>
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
 * The whole strip as filter conditions: the category on the check's score
 * column, and either decision filter as "has more than none".
 *
 * `lt` and `gte` both ignore a row with no score — the server's comparison
 * needs a number on both sides — so the three bands exclude unchecked
 * contacts without having to say so, and "No result" asks for them by name.
 */
const stateConditions = (state: ChecksFilterState): FilterCondition[] => {
  const field = VALIDATION_SCORE_KEYS[state.checkType];
  const parts: [string, string, string][] = [];

  if (field) {
    switch (state.tab) {
      case "pass":
        parts.push([field, "gte", String(CHECK_PASS_SCORE)]);
        break;
      case "review":
        parts.push([field, "gte", String(CHECK_REVIEW_SCORE)]);
        parts.push([field, "lt", String(CHECK_PASS_SCORE)]);
        break;
      case "fail":
        parts.push([field, "lt", String(CHECK_REVIEW_SCORE)]);
        break;
      case "none":
        parts.push([field, "isEmpty", ""]);
        break;
      default:
        break;
    }
  }

  const decisions = SUGGESTION_FILTER_KEYS[state.checkType];
  if (decisions) {
    if (state.suggestionsOnly) parts.push([decisions.pending, "gt", "0"]);
    if (state.decidedOnly) parts.push([decisions.decided, "gt", "0"]);
  }

  return parts.map(([f, operator, value], index) =>
    condition(f, operator, value, index === 0)
  );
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

/** True when any row carries a result for this check, so the strip is worth offering. */
export const rowsHaveCheckResults = (rows: any[]): boolean =>
  rows.some((row) =>
    Object.values(VALIDATION_SCORE_KEYS).some((key) => {
      const score = row?.[key] ?? row?.validation?.[key];
      return score !== null && score !== undefined && score !== "";
    }) ||
    Object.values(SUGGESTION_ROW_KEYS).some(
      (key) => parseSuggestions(row?.[key]).length > 0
    )
  );
