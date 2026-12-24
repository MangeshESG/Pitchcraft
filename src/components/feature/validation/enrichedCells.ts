import {
  parseApiDate,
  parseSuggestions,
  suggestionLabel,
  SUGGESTION_ROW_KEYS,
  type ValidationCheckType,
  type ValidationSuggestion,
} from "../../../api/contactValidation";
import { VALIDATION_CHECK_LABELS } from "./validationColumns";

/**
 * Which cells on a contact row no longer hold what the client uploaded.
 *
 * A grid full of values gives no clue which of them came off the import file
 * and which a check wrote later. That matters most exactly where the data is
 * best: a job title an enrichment run found is the one a user will want to
 * know the provenance of before mailing it, and once accepted it is
 * indistinguishable from a hand-typed one. So the cells a check replaced are
 * tinted, and say what they replaced.
 *
 * Read from the suggestions the row already carries rather than from a new
 * column: a write only ever happens by accepting one, so the suggestion list
 * is the record of every change a check made and every change it is still
 * offering — including the evidence, which is what the tint's card shows.
 */

/**
 * Where each correctable field lands on a grid row.
 *
 * Mirrors DataEnhancementFields.Columns on the server, whose RowKey exists for
 * the same reason: a row is the API's JSON, camel-cased by MVC, so
 * `company_industry` arrives as `companyIndustry` while `job_title` arrives as
 * it is. A key spelled the server's way would tint nothing at all.
 *
 * Several keys per field where one write changes more than one column: the
 * name split writes first and last as well, and a grid may be showing any of
 * the three.
 */
const ROW_KEYS_BY_FIELD: Record<string, string[]> = {
  full_name: ["full_name", "name", "first_name", "last_name"],
  first_name: ["first_name", "name"],
  last_name: ["last_name", "name"],
  job_title: ["job_title"],
  company_name: ["company_name"],
  email: ["email"],
  website: ["website"],
  linkedin_url: ["linkedin_url"],
  country_or_address: ["country_or_address"],
  company_telephone: ["companyTelephone"],
  company_industry: ["companyIndustry"],
  company_employee_count: ["companyEmployeeCount"],
  company_linkedin_url: ["companyLinkedInURL"],
};

const CUSTOM_PREFIX = "custom:";

/**
 * Whether a cell is holding a change that has happened or one that is being
 * offered.
 *
 * The two are opposite states and must never look alike: a green cell is a
 * record that has been improved and needs nothing, a pink one is a record
 * waiting on a person. Pink therefore marks what is proposed — the cell that
 * still wants a decision — and green marks what was accepted, which is also
 * the way round the colours already read everywhere else in the product.
 */
export type EnrichedCellState = "proposed" | "accepted";

/** What one check wrote into one cell, or is offering to, and what it replaces. */
export interface EnrichedCell {
  state: EnrichedCellState;
  checkType: ValidationCheckType;
  /** The check as the run panel names it, e.g. "Customisable Data Enhancement". */
  checkLabel: string;
  /** The column as the correction card names it, e.g. "Job title". */
  fieldLabel: string;
  /** What the record says now. Null where the column is empty. */
  previous: string | null;
  /** What it would say, or does say once accepted. */
  value: string;
  /** The evidence the check gave for the change. */
  reason?: string | null;
  /** When it was accepted. */
  at?: string | null;
}

/**
 * The row keys one accepted suggestion changed.
 *
 * A custom attribute has no column of its own: the grid keys those by the
 * attribute's name, which is the label the run stored on the suggestion — the
 * same name {@link applySuggestionOutcome} patches the row under.
 */
const rowKeysFor = (suggestion: ValidationSuggestion): string[] => {
  const field = suggestion.field?.trim() ?? "";

  if (field.toLowerCase().startsWith(CUSTOM_PREFIX)) {
    const name = suggestion.label?.trim();
    return name ? [name] : [];
  }

  return ROW_KEYS_BY_FIELD[field.toLowerCase()] ?? [field];
};

/**
 * Which of two marks on the same cell the cell should wear.
 *
 * A change still waiting always beats one already made, whatever their dates:
 * the accepted one is history, and the waiting one is the only one that asks
 * anything of the person reading the grid. Between two of a kind the later
 * wins, with an unstamped one losing to a stamped one.
 */
const wins = (candidate: EnrichedCell, existing: EnrichedCell): boolean => {
  if (candidate.state !== existing.state) return candidate.state === "proposed";
  if (!candidate.at) return false;
  if (!existing.at) return true;
  return parseApiDate(candidate.at) > parseApiDate(existing.at);
};

/**
 * Every cell on this row a check has rewritten, keyed by the row key in lower
 * case — the grid's own column keys are matched against it the same way, so a
 * column generated as `Job Title` still finds `job_title`'s mark.
 *
 * Reads the suggestion blobs off the flattened row and the nested `validation`
 * object both, because the grid flattens one level for display while anything
 * walking the row as it arrived sees them nested.
 */
export const enrichedCellsForRow = (row: any): Record<string, EnrichedCell> => {
  if (!row || typeof row !== "object") return {};

  const marks: Record<string, EnrichedCell> = {};

  (Object.keys(SUGGESTION_ROW_KEYS) as ValidationCheckType[]).forEach((checkType) => {
    const rowKey = SUGGESTION_ROW_KEYS[checkType];
    const raw = row[rowKey] ?? row.validation?.[rowKey];
    if (!raw) return;

    parseSuggestions(raw)
      .filter(
        (suggestion) =>
          suggestion.status === "accepted" || suggestion.status === "pending"
      )
      .forEach((suggestion) => {
        const mark: EnrichedCell = {
          state: suggestion.status === "pending" ? "proposed" : "accepted",
          checkType,
          checkLabel: VALIDATION_CHECK_LABELS[checkType],
          fieldLabel: suggestionLabel(suggestion),
          previous: suggestion.current?.trim() || null,
          value: suggestion.suggested,
          reason: suggestion.reason?.trim() || null,
          at: suggestion.resolvedAt ?? null,
        };

        rowKeysFor(suggestion).forEach((key) => {
          const slot = key.toLowerCase();
          const existing = marks[slot];
          // Two checks can both have something to say about the same column.
          if (!existing || wins(mark, existing)) marks[slot] = mark;
        });
      });
  });

  return marks;
};
