import React from "react";
import ValidationCell, { parseSources } from "./ValidationCell";
import VerdictCell from "./VerdictCell";
import CheckActions from "./CheckActions";
import {
  acceptAllSuggestions,
  acceptSuggestion,
  deleteContact,
  dismissSuggestion,
  MANUAL_SCORES_ROW_KEY,
  parseApiDate,
  parseManualScores,
  parseSuggestions,
  SUGGESTION_ROW_KEYS,
  verifyCheckScore,
  type AppliedSuggestion,
  type ManualScoreMark,
  type ValidationCheckType,
  type ValidationSuggestion,
} from "../../../api/contactValidation";
import { formatUserDate } from "../../common/dateTimePreferences";
import { useGridDetailOn } from "../../common/GridDetailMode";

/**
 * The Audience Assurance columns, shared by every contact grid.
 *
 * The list, segment and saved-view grids each build their own column set, so
 * without one definition here the four scores would be rendered three
 * different ways and drift apart on the first change.
 */

/**
 * User-facing names for validation result columns. Internal field keys stay
 * unchanged so saved layouts and API data keep working.
 */
export const VALIDATION_COLUMN_LABELS: Record<string, string> = {
  insightsConfidence: "Insights",
  checks: "Checks",
  lastChecked: "Last checked",
  contactFitConfidence: "Target Audience Match",
  contactFitComments: "Target Audience Match comments",
  contactFitCheckedAt: "Target Audience Match last checked",
  dataIntegrityConfidence: "Data Integrity Check",
  dataIntegrityComments: "Data Integrity Check comments",
  dataIntegrityCheckedAt: "Data Integrity Check last checked",
  liveContactConfidence: "Employment Match",
  liveContactComments: "Employment Match comments",
  liveContactCheckedAt: "Employment Match last checked",
  // Short, because the group heading above these carries the check's name:
  // "Employment Match · Company" reads as one heading in two rows, and
  // repeating the check in every sub-column would leave no room for the word
  // that distinguishes them.
  liveContactCompanyVerdict: "Company",
  liveContactTitleVerdict: "Job title",
  contactFitCompanyVerdict: "Company",
  contactFitRoleVerdict: "Job title",
  emailValidityConfidence: "Email validity",
  emailValidityComments: "Email validity comments",
  emailCheckedAt: "Email last checked",
  dataEnhancementConfidence: "Data Enhancement",
  dataEnhancementComments: "Data Enhancement comments",
  dataEnhancementCheckedAt: "Data Enhancement last checked",
  isVerified: "Verified",
  verifiedAt: "Verified on",
};

export const VALIDATION_CHECK_LABELS: Record<ValidationCheckType, string> = {
  contact_fit: "Target Audience Match",
  data_integrity: "Data Integrity Check",
  live_contact: "Employment Match",
  email_verification: "Email Verification",
  data_enhancement: "Customisable Data Enhancement",
};

const SCORE_COLUMN_BY_CHECK: Record<ValidationCheckType, string> = {
  contact_fit: "contactFitConfidence",
  data_integrity: "dataIntegrityConfidence",
  live_contact: "liveContactConfidence",
  email_verification: "emailValidityConfidence",
  data_enhancement: "dataEnhancementConfidence",
};

export const getValidationScoreColumn = (checkType: ValidationCheckType | "insights"): string =>
  checkType === "insights" ? "insightsConfidence" : SCORE_COLUMN_BY_CHECK[checkType];

/**
 * The mark each check is drawn as: one line glyph in brand green, sized by
 * whoever shows it.
 *
 * One drawing serves the run panel's cards and the heading of the column that
 * check fills, so the two can never drift: the picture beside "Employment
 * Match" in the panel is the picture at the top of its column. Strokes rather
 * than lettered badges, because at heading size lettering inside the mark
 * competes with the heading beside it.
 */
const CHECK_GLYPH_SHAPES: Record<ValidationCheckType, React.ReactNode> = {
  // Target Audience Match — a group of people: who the audience is.
  contact_fit: (
    <>
      <circle cx="12" cy="8" r="3" />
      <path d="M6.8 19a5.2 5.2 0 0 1 10.4 0" />
      <circle cx="4.8" cy="10.6" r="2" />
      <circle cx="19.2" cy="10.6" r="2" />
      <path d="M2 17.4a3.4 3.4 0 0 1 3.6-2.3M22 17.4a3.4 3.4 0 0 0-3.6-2.3" />
    </>
  ),

  // Data Integrity Check — a stack of records: the data itself.
  data_integrity: (
    <>
      <ellipse cx="12" cy="5.8" rx="7" ry="2.8" />
      <path d="M5 5.8v12.4c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8V5.8" />
      <path d="M19 10c0 1.55-3.13 2.8-7 2.8S5 11.55 5 10" />
      <path d="M19 14.2c0 1.55-3.13 2.8-7 2.8s-7-1.25-7-2.8" />
    </>
  ),

  // Employment Match — a briefcase: still in that job.
  live_contact: (
    <>
      <rect x="2.8" y="7" width="18.4" height="13" rx="2.4" />
      <path d="M9 7V5.6A1.6 1.6 0 0 1 10.6 4h2.8A1.6 1.6 0 0 1 15 5.6V7" />
      <path d="M2.8 12.4h18.4" />
      <rect x="10.4" y="10.8" width="3.2" height="3.2" rx="0.9" />
    </>
  ),

  // Email Verification — an envelope, confirmed.
  email_verification: (
    <>
      <path d="M21.2 11.4V7.4A2.4 2.4 0 0 0 18.8 5H4.4A2.4 2.4 0 0 0 2 7.4v9.2A2.4 2.4 0 0 0 4.4 19H12" />
      <path d="m2.4 7.6 8.5 5.6a2 2 0 0 0 2.2 0l8.5-5.6" />
      <circle cx="18" cy="17.2" r="4" />
      <path d="m16.3 17.3 1.2 1.2 2.2-2.4" />
    </>
  ),

  // Data Enhancement — sparkles: values that were not there before.
  data_enhancement: (
    <>
      <path d="M9.6 3.4 11.2 8l4.6 1.6-4.6 1.6-1.6 4.6L8 11.2 3.4 9.6 8 8z" />
      <path d="M17.6 14 18.5 16.5 21 17.4l-2.5.9-.9 2.5-.9-2.5-2.5-.9 2.5-.9z" />
    </>
  ),
};

/**
 * A check's glyph at any size. Stroke width eases as it grows so a large one
 * does not read as a heavy blob.
 */
export const ValidationCheckGlyph: React.FC<{
  checkType: ValidationCheckType;
  size?: number;
}> = ({ checkType, size = 18 }) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="none"
    stroke="#3f9f42"
    strokeWidth={size >= 28 ? 1.5 : 1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    style={{ flexShrink: 0, display: "block" }}
  >
    {CHECK_GLYPH_SHAPES[checkType]}
  </svg>
);

/**
 * The glyph each score column is headed by, keyed by that column — what a grid
 * hands to `headerIcons`.
 *
 * Keyed by column rather than by check so the same slot is open to any column
 * later: the grid asks "has this column a glyph?", which is the shape a
 * per-column setting would take.
 */
export const VALIDATION_HEADER_ICONS: Record<string, React.ReactNode> = {
  [SCORE_COLUMN_BY_CHECK.contact_fit]: <ValidationCheckGlyph checkType="contact_fit" />,
  [SCORE_COLUMN_BY_CHECK.data_integrity]: <ValidationCheckGlyph checkType="data_integrity" />,
  [SCORE_COLUMN_BY_CHECK.live_contact]: <ValidationCheckGlyph checkType="live_contact" />,
  [SCORE_COLUMN_BY_CHECK.email_verification]: (
    <ValidationCheckGlyph checkType="email_verification" />
  ),
  [SCORE_COLUMN_BY_CHECK.data_enhancement]: (
    <ValidationCheckGlyph checkType="data_enhancement" />
  ),
};

/**
 * The score columns, in check order — what a grid hands to
 * `collapsibleColumns`.
 *
 * These are the columns that are read hard for a day after a run and then sit
 * in the way of the name and the company, so these are the ones a grid lets a
 * user fold down to the check's glyph. They are exactly the columns
 * `VALIDATION_HEADER_ICONS` heads, because a folded column has nothing but
 * that glyph left to name it.
 */
export const VALIDATION_SCORE_COLUMNS: string[] = [
  "insightsConfidence",
  SCORE_COLUMN_BY_CHECK.contact_fit,
  SCORE_COLUMN_BY_CHECK.data_integrity,
  SCORE_COLUMN_BY_CHECK.live_contact,
  SCORE_COLUMN_BY_CHECK.email_verification,
  SCORE_COLUMN_BY_CHECK.data_enhancement,
];

/**
 * Validation fields that travel on the row but never become columns.
 *
 * The four scores each get their own column so a list can be sorted by one
 * check at a time — sorting is per column, so a single combined cell can only
 * ever be sorted by how many checks ran, not by any one verdict. What stays
 * excluded is the second copy of each score: the comment and the per-check
 * date, which the score cell already shows on hover. Twelve columns for four
 * checks would push the name and company off screen for nothing.
 *
 * Excluding them here also means a client whose saved layout still lists the
 * old columns simply stops seeing them, rather than having to reset their
 * layout by hand.
 */
export const VALIDATION_EXCLUDED_FIELDS = [
  "insightsComments",
  "insightsCheckedAt",
  "insightsResultJson",
  "validationSources",
  // Which scores were set by hand. Read by the score cells to explain a 100,
  // never a column: it is a JSON blob, and the auto-generated grid would turn
  // it into one.
  MANUAL_SCORES_ROW_KEY,
  // Read by the score cells, never shown as columns of their own: they are JSON
  // blobs, and the auto-generated grid would turn each into a column.
  "contactFitSuggestions",
  "dataIntegritySuggestions",
  "liveContactSuggestions",
  "emailValiditySuggestions",
  "dataEnhancementSuggestions",
  "contactFitComments",
  "contactFitCheckedAt",
  "dataIntegrityComments",
  "dataIntegrityCheckedAt",
  "liveContactComments",
  "liveContactCheckedAt",
  "emailValidityComments",
  "emailCheckedAt",
  "dataEnhancementComments",
  "dataEnhancementCheckedAt",
  "verifiedAt",
];

/**
 * What a list shows by default: the four scores in one cell, then each score
 * on its own, when they were last run, and the manual override.
 *
 * The combined "Checks" cell stays because it reads across in a glance, but a
 * column is the unit the table sorts and filters by, so each check also needs
 * one of its own — otherwise "show me the contacts whose email is weakest" has
 * no way to be asked. Any of them can be switched off from the column panel.
 *
 * The table drops any column no row has a value for, so none of this appears
 * until a check has actually been run.
 */
export const VALIDATION_DEFAULT_VISIBLE_COLUMNS = [
  "insightsConfidence",
  "checks",
  // The two research checks lead with the halves of the question and close
  // with the score, so a row reads left to right as the check's own sentence:
  // right company, right role, and this sure of it.
  "contactFitCompanyVerdict",
  "contactFitRoleVerdict",
  "contactFitConfidence",
  "dataIntegrityConfidence",
  "liveContactCompanyVerdict",
  "liveContactTitleVerdict",
  "liveContactConfidence",
  "emailValidityConfidence",
  "dataEnhancementConfidence",
  "lastChecked",
  "isVerified",
];

/**
 * The check columns that make a heading of their own, spanning the columns
 * beneath them.
 *
 * A check is one question, and two of them answer it in three parts — so three
 * separate headings each repeating "Employment Match" would cost three columns
 * of width to say one thing, and would not say that the three belong together.
 * The band above them says the check's name once and the columns underneath
 * say which part each one is.
 *
 * Membership, not position: the grid spans whichever of a group's columns are
 * actually next to each other. Drag one out from under its band and the band
 * closes over what is left rather than stretching across a column that is no
 * longer the check's — which is also how a hidden column costs the band
 * nothing.
 */
export const VALIDATION_COLUMN_GROUPS = [
  {
    key: "contact_fit",
    label: VALIDATION_CHECK_LABELS.contact_fit,
    columns: [
      "contactFitCompanyVerdict",
      "contactFitRoleVerdict",
      SCORE_COLUMN_BY_CHECK.contact_fit,
    ],
    // Under the band the score is just the score; the band says whose.
    shortLabels: { [SCORE_COLUMN_BY_CHECK.contact_fit]: "Score" },
  },
  {
    key: "data_integrity",
    label: VALIDATION_CHECK_LABELS.data_integrity,
    columns: [SCORE_COLUMN_BY_CHECK.data_integrity],
  },
  {
    key: "live_contact",
    label: VALIDATION_CHECK_LABELS.live_contact,
    columns: [
      "liveContactCompanyVerdict",
      "liveContactTitleVerdict",
      SCORE_COLUMN_BY_CHECK.live_contact,
    ],
    shortLabels: { [SCORE_COLUMN_BY_CHECK.live_contact]: "Score" },
  },
  {
    key: "email_verification",
    label: VALIDATION_CHECK_LABELS.email_verification,
    // The saved address and the one this check replaced belong under this
    // heading as much as the evidence score does, and they join it the moment
    // a user puts them there — "Separate" originals mode, or the column panel.
    // Listing them costs nothing while they sit elsewhere.
    columns: ["email", "Original Email", SCORE_COLUMN_BY_CHECK.email_verification],
    shortLabels: {
      email: "Saved email",
      [SCORE_COLUMN_BY_CHECK.email_verification]: "Address evidence",
    },
  },
  {
    key: "data_enhancement",
    label: VALIDATION_CHECK_LABELS.data_enhancement,
    columns: [SCORE_COLUMN_BY_CHECK.data_enhancement],
  },
];

/**
 * Columns that stay out of the grid until something has actually filled them.
 *
 * Every other check column is shown empty, which is honest for a score: a blank
 * score column says "this check has not run". These four cannot say that. They
 * arrive on every row as null for every contact checked before the two research
 * prompts were asked for them, so an empty Company column next to a full score
 * column would read as "the check ran and found nothing", which is a verdict,
 * and the wrong one. Better to show nothing until a run fills them, and let
 * them appear on their own when it does.
 */
export const VALIDATION_SPARSE_COLUMNS = [
  "contactFitCompanyVerdict",
  "contactFitRoleVerdict",
  "liveContactCompanyVerdict",
  "liveContactTitleVerdict",
];

/**
 * The score a cell shows, once the manual mark is taken into account.
 *
 * Marking a contact verified is a person saying they have checked the record
 * themselves, so every check that had run by then reads 100 — their judgement
 * outranks the model's. Marking now writes the 100s to the database as well;
 * this is what keeps the older rows honest, the ones marked before it did, and
 * it costs nothing once the stored score is already 100.
 *
 * Two things stay untouched. A check that never ran has no score to raise: a
 * blank stays blank, because a 100 there would claim an email had been
 * validated when no email check has ever been run against it. And a check
 * re-run *after* the mark shows its own score — the run is newer evidence than
 * the person's look, which is exactly what re-running one is for.
 */
export const verifiedScore = (
  score: any,
  isVerified: any,
  verifiedAt?: string | null,
  checkedAt?: string | null
): number | null => {
  if (typeof score !== "number") return null;
  if (!isVerified) return score;

  // A run since the mark supersedes it. Missing either date means there is
  // nothing to compare, so the mark stands.
  if (checkedAt && verifiedAt &&
      parseApiDate(checkedAt) > parseApiDate(verifiedAt)) {
    return score;
  }

  return 100;
};

/**
 * A check's stamp, as a column.
 *
 * The API writes these as UTC with nothing on them to say so, which is what
 * parseApiDate repairs — the same repair the hover cell and the job log already
 * make, and the one the score comparison above makes. A column that went
 * straight to the formatter read the stamp as local time instead, so for
 * anything logged late in the day the column named one day and its own hover
 * card named the next.
 */
const checkedAtCell = (value: any) => formatUserDate(parseApiDate(value));

/**
 * The wrapper around one check's score and its actions.
 *
 * Collapsed, the two sit on one line and the row stays a single line high.
 * Expanded, the comments and the corrections are underneath the score, so the
 * cell has to become a block and let its text wrap — an inline-flex, nowrap
 * cell would run a paragraph off the side of the table.
 */
const CellStack: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const expanded = useGridDetailOn();

  return (
    <span
      style={
        expanded
          ? { display: "block", whiteSpace: "normal", minWidth: 230 }
          : { display: "inline-flex", alignItems: "center", whiteSpace: "nowrap" }
      }
    >
      {children}
    </span>
  );
};

/**
 * The combined Checks cell's layout: four chips across while they are just
 * chips, one under another once each carries its own comments.
 */
const ChipStack: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const expanded = useGridDetailOn();

  return (
    <div
      style={
        expanded
          ? { display: "flex", flexDirection: "column", gap: 10, minWidth: 230 }
          : { display: "flex", flexWrap: "wrap", gap: 5 }
      }
    >
      {children}
    </div>
  );
};

const commentCell = (value: any) =>
  !value || !String(value).trim() ? (
    <span style={{ color: "#9ca3af" }}>—</span>
  ) : (
    <span title={String(value)} style={{ display: "block", maxWidth: 380 }}>
      {String(value)}
    </span>
  );

const verifiedCell = (value: any) =>
  value ? (
    <span
      title="Checked by hand. A later validation run will not clear this."
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        padding: "2px 8px",
        borderRadius: 999,
        background: "#f1f8f2",
        border: "1px solid #d5f0da",
        color: "#2d7a30",
        fontSize: 12,
        fontWeight: 600,
      }}
    >
      ✓ Verified
    </span>
  ) : (
    <span style={{ color: "#9ca3af" }}>—</span>
  );

/**
 * One check's score, with an info icon opening everything a user can do about
 * it: accept or dismiss a correction, set that score to 100 by hand, or delete
 * the contact.
 *
 * The row stays one line. Rendering corrections inline made a bad row three
 * times the height of a good one, which is the wrong trade for a grid that is
 * scanned before it is acted on — four hundred contacts are read to find the
 * bad ones, and only then is one of them dealt with.
 *
 * The actions hang off each check's own column rather than the contact's
 * fields, because one row's corrections can name several different fields and
 * half of those columns are switched off in any given layout. Here they are
 * always beside the verdict that produced them, and beside the right one:
 * accepting a job title the live contact check found is a different decision
 * from accepting one data integrity found, and they carry different evidence.
 */
const scoreCell =
  (
    check: {
      checkType: ValidationCheckType;
      scoreKey: string;
      commentKey: string;
      dateKey: string;
      linkedInHint?: boolean;
    },
    actions?: CheckActionHandlers
  ) =>
  (value: any, row: any) => {
    const raw = row[check.scoreKey];
    const score = verifiedScore(raw, row.isVerified, row.verifiedAt, row[check.dateKey]);

    // This check has never run, so there is no verdict to act on.
    if (typeof raw !== "number") {
      return <span style={{ color: "#9ca3af" }}>—</span>;
    }

    return (
      <CellStack>
        <ValidationCell
          checkType={check.checkType}
          score={score}
          overriddenFrom={score !== raw ? raw : undefined}
          manualMark={manualMarkFor(row, check.checkType)}
          comments={row[check.commentKey]}
          checkedAt={row[check.dateKey]}
          sources={parseSources(row.validationSources)}
          // The spec asks for the LinkedIn prompt whenever a live contact check
          // is anything short of certain — it is the one verdict a person can
          // go and confirm themselves in a single click. A hand-verified
          // contact is not short of certain, so the mark silences it.
          showLinkedInHint={
            !!check.linkedInHint && typeof score === "number" && score < 100
          }
          linkedInUrl={rowLinkedInUrl(row)}
        />

        {actions && (
          <CheckActions
            checkLabel={CHECK_LABELS[check.checkType]}
            contactName={rowContactName(row)}
            checkedAt={row[check.dateKey]}
            suggestions={actions.read(row, check.checkType)}
            onResolve={actions.resolverFor(row, check.checkType)}
            onResolveAll={actions.resolveAllFor(row, check.checkType)}
            // Nothing left to set once the score is 100, however it got there
            // — so the button goes rather than sitting in the panel looking
            // like an action still worth taking. The corrections and the
            // delete stay: a perfect score is not a reason to stop offering a
            // name fix the check itself suggested.
            onVerify={
              score !== null && score >= 100
                ? undefined
                : actions.verifierFor(row, check.checkType)
            }
            onDelete={actions.deleterFor(row)}
          />
        )}
      </CellStack>
    );
  };

/** The four checks in the order they read across the cell. */
const CHECKS: {
  key: string;
  short: string;
  checkType: ValidationCheckType;
  scoreKey: string;
  commentKey: string;
  dateKey: string;
  linkedInHint?: boolean;
}[] = [
  {
    key: "fit",
    short: "Fit",
    checkType: "contact_fit",
    scoreKey: "contactFitConfidence",
    commentKey: "contactFitComments",
    dateKey: "contactFitCheckedAt",
  },
  {
    key: "data",
    short: "Data",
    checkType: "data_integrity",
    scoreKey: "dataIntegrityConfidence",
    commentKey: "dataIntegrityComments",
    dateKey: "dataIntegrityCheckedAt",
  },
  {
    key: "live",
    short: "Live",
    checkType: "live_contact",
    scoreKey: "liveContactConfidence",
    commentKey: "liveContactComments",
    dateKey: "liveContactCheckedAt",
    linkedInHint: true,
  },
  {
    key: "email",
    short: "Email",
    checkType: "email_verification",
    scoreKey: "emailValidityConfidence",
    commentKey: "emailValidityComments",
    dateKey: "emailCheckedAt",
  },
  {
    key: "enhanced",
    short: "Filled",
    checkType: "data_enhancement",
    scoreKey: "dataEnhancementConfidence",
    commentKey: "dataEnhancementComments",
    dateKey: "dataEnhancementCheckedAt",
  },
];

/**
 * All four scores in one cell — the summary next to the four per-check columns.
 *
 * It answers "how healthy is this contact?" in one column-width, which the
 * four score columns cannot do without reading across four headers. Sorting
 * belongs to those columns; this one is for the glance, and hovering any chip
 * gives the reasoning behind that specific score.
 *
 * Only checks that have actually run get a chip: a placeholder for every
 * unrun check would fill the column with noise on a list nobody has validated
 * end to end.
 */
const checksCell = (actions?: CheckActionHandlers) => (value: any, row: any) => {
  const run = CHECKS.filter(
    (check) => typeof row[check.scoreKey] === "number"
  );

  if (run.length === 0) return <span style={{ color: "#9ca3af" }}>—</span>;

  const sources = parseSources(row.validationSources);

  return (
    <ChipStack>
      {run.map((check) => {
        const raw = row[check.scoreKey];
        const score = verifiedScore(
          raw, row.isVerified, row.verifiedAt, row[check.dateKey]);

        return (
          <ValidationCell
            key={check.key}
            checkType={check.checkType}
            label={check.short}
            score={score}
            overriddenFrom={score !== raw ? raw : undefined}
            manualMark={manualMarkFor(row, check.checkType)}
            comments={row[check.commentKey]}
            checkedAt={row[check.dateKey]}
            sources={sources}
            hasPendingSuggestion={hasPending(actions?.read(row, check.checkType))}
            showLinkedInHint={
              !!check.linkedInHint && typeof score === "number" && score < 100
            }
            linkedInUrl={rowLinkedInUrl(row)}
          />
        );
      })}
    </ChipStack>
  );
};

/**
 * Whether this check's score on this row was typed in rather than earned.
 *
 * Read from the row for every cell rather than resolved once per grid,
 * because the mark travels with the contact: a bulk update changes it for the
 * fifty rows it touched and nothing else, and a re-run of that check clears it
 * again on the server.
 */
const manualMarkFor = (
  row: any,
  checkType: ValidationCheckType
): ManualScoreMark | null =>
  parseManualScores(row?.[MANUAL_SCORES_ROW_KEY])[checkType] ?? null;

/**
 * The row's LinkedIn profile, whichever casing the grid handed over — the
 * list endpoints send the column as it was stored, the results endpoint sends
 * it camel-cased through MVC.
 */
const rowLinkedInUrl = (row: any): string | null =>
  row?.linkedin_url ?? row?.linkedInUrl ?? row?.linkedinUrl ?? row?.LinkedInURL ?? null;

/**
 * The row's contact, named as the panel over it should name them — same
 * tolerance for casing as the LinkedIn column, for the same reason.
 *
 * Falls back to the email, which is a name of sorts and is the one field a
 * contact without a name still has.
 */
const rowContactName = (row: any): string | null => {
  const full = row?.full_name ?? row?.fullName ?? row?.name ?? row?.Name;
  if (typeof full === "string" && full.trim()) return full.trim();
  const parts = [
    row?.first_name ?? row?.firstName,
    row?.last_name ?? row?.lastName,
  ].filter((part) => typeof part === "string" && part.trim());
  if (parts.length) return parts.join(" ").trim();
  const email = row?.email ?? row?.Email;
  return typeof email === "string" && email.trim() ? email.trim() : null;
};

const hasPending = (suggestions?: ValidationSuggestion[]) =>
  !!suggestions?.some((suggestion) => suggestion.status === "pending");

/**
 * What a grid has to supply for its Accept buttons to work: who is asking, and
 * what to do with the corrected value once the server has stored it.
 *
 * A grid that supplies none still shows the corrections and the evidence — it
 * just shows them read-only, rather than offering a button that would post
 * nowhere.
 */
export interface ValidationFormatterOptions {
  clientId?: string | number | null;
  /**
   * Writes an accepted correction into the row on screen.
   *
   * This is what keeps a list of five hundred from reloading because one job
   * title was fixed: the server has already stored the change and sent back
   * what it stored, so the grid patches the single row it belongs to and
   * nothing else moves — no refetch, no scroll position lost, no selection
   * cleared.
   *
   * `applied` is absent when the suggestion was dismissed: nothing was written
   * to the contact, only the suggestion's own state changed.
   */
  onSuggestionResolved?: (
    contactId: number,
    checkType: ValidationCheckType,
    suggestions: ValidationSuggestion[],
    /**
     * An array when several corrections were accepted together. The row is
     * patched once with all of them rather than once per correction, so a
     * contact whose name, title and industry were all filled re-renders once.
     */
    applied?: AppliedSuggestion | AppliedSuggestion[] | null
  ) => void;
  /**
   * Raises one check's score to 100 on the row on screen.
   *
   * Only the named check changes — the other three keep saying what they
   * found, because a user overruling one verdict is not claiming the other
   * three were checked.
   */
  onScoreVerified?: (contactId: number, checkType: ValidationCheckType) => void;
  /** Drops the deleted contact from the rows on screen. */
  onContactDeleted?: (contactId: number) => void;
  /** Recorded against the suggestion, so the row says who accepted it. */
  resolvedBy?: string;
}

/** How each check is named in its own action panel. */
const CHECK_LABELS: Record<ValidationCheckType, string> = {
  contact_fit: "Contact fit",
  data_integrity: "Data integrity",
  live_contact: "Live contact",
  email_verification: "Email validity",
  data_enhancement: "Data enhancement",
};

interface CheckActionHandlers {
  read: (row: any, checkType: ValidationCheckType) => ValidationSuggestion[];
  resolverFor: (
    row: any,
    checkType: ValidationCheckType
  ) =>
    | ((
        suggestion: ValidationSuggestion,
        action: "accept" | "dismiss"
      ) => Promise<void>)
    | undefined;
  resolveAllFor: (
    row: any,
    checkType: ValidationCheckType
  ) => (() => Promise<void>) | undefined;
  verifierFor: (
    row: any,
    checkType: ValidationCheckType
  ) => (() => Promise<void>) | undefined;
  deleterFor: (row: any) => (() => Promise<void>) | undefined;
}

const buildCheckActionHandlers = (
  options: ValidationFormatterOptions
): CheckActionHandlers => {
  /**
   * The contact this row is about, or 0 when the grid cannot say — which is
   * what switches every action off rather than posting somewhere arbitrary.
   */
  const contactIdOf = (row: any) =>
    options.clientId ? Number(row?.id) || 0 : 0;

  return {
    read: (row: any, checkType) =>
      parseSuggestions(row?.[SUGGESTION_ROW_KEYS[checkType]]),

    resolverFor: (row: any, checkType) => {
      const contactId = contactIdOf(row);
      if (!contactId) return undefined;

      return async (suggestion, action) => {
        const response =
          action === "accept"
            ? await acceptSuggestion(
                options.clientId!, contactId, checkType, suggestion.id, options.resolvedBy)
            : await dismissSuggestion(
                options.clientId!, contactId, checkType, suggestion.id, options.resolvedBy);

        options.onSuggestionResolved?.(
          contactId, checkType, response.suggestions, response.applied);
      };
    },

    resolveAllFor: (row: any, checkType) => {
      const contactId = contactIdOf(row);
      if (!contactId) return undefined;

      return async () => {
        const response = await acceptAllSuggestions(
          options.clientId!, contactId, checkType, options.resolvedBy);

        options.onSuggestionResolved?.(
          contactId, checkType, response.suggestions, response.applied);
      };
    },

    verifierFor: (row: any, checkType) => {
      const contactId = contactIdOf(row);
      if (!contactId || !options.onScoreVerified) return undefined;

      return async () => {
        await verifyCheckScore(
          options.clientId!, contactId, checkType, options.resolvedBy);

        options.onScoreVerified!(contactId, checkType);
      };
    },

    deleterFor: (row: any) => {
      const contactId = contactIdOf(row);
      if (!contactId || !options.onContactDeleted) return undefined;

      return async () => {
        await deleteContact(contactId);
        options.onContactDeleted!(contactId);
      };
    },
  };
};

/**
 * The Audience Assurance renderers, ready to spread into a grid's
 * `customFormatters`.
 *
 * A factory rather than a constant because accepting a correction has to reach
 * back into the grid's own row state, and that state differs per grid — the
 * list, the segment detail and the saved views each hold their own array.
 *
 * Each score cell carries its own comments and the sources behind them, so the
 * confidence column alone answers "why" without the comment column needing to
 * be switched on. The comment columns exist for reading or exporting in bulk.
 */
export const createValidationFormatters = (
  options: ValidationFormatterOptions = {}
): Record<string, (value: any, row: any) => React.ReactNode> => {
  const actions = buildCheckActionHandlers(options);

  // Built from the same list the combined Checks cell reads, so a column and
  // its chip can never disagree about which check they are showing.
  const byCheck = Object.fromEntries(
    CHECKS.map((check) => [check.scoreKey, scoreCell(check, actions)])
  );

  return {
  checks: checksCell(actions),
  lastChecked: checkedAtCell,

  ...byCheck,
  insightsConfidence: (score, row) => {
    let result: Record<string, unknown> = {};
    try {
      result = JSON.parse(row.insightsResultJson || "{}") ?? {};
    } catch {
      // Older or malformed results can still display their stored score.
    }
    const suggestions = result["Insight suggestions"];
    const recommendations = Array.isArray(suggestions)
      ? suggestions.map((item) =>
          `${(result.topics as any)?.[item?.field]?.label ?? item?.field ?? ""}: ${item?.suggested ?? ""}\n${item?.reason ?? ""}`)
      : [];
    return (
      <ValidationCell
        score={score}
        comments={[row.insightsComments, ...recommendations].filter(Boolean).join("\n\n")}
        sources={parseSources(result.Sources)}
        checkedAt={row.insightsCheckedAt}
      />
    );
  },

  contactFitCompanyVerdict: (value) => (
    <VerdictCell value={value} criterion="company" checkType="contact_fit" />
  ),
  contactFitRoleVerdict: (value) => (
    <VerdictCell value={value} criterion="role" checkType="contact_fit" />
  ),
  liveContactCompanyVerdict: (value) => (
    <VerdictCell value={value} criterion="company" checkType="live_contact" />
  ),
  liveContactTitleVerdict: (value) => (
    <VerdictCell value={value} criterion="role" checkType="live_contact" />
  ),

  contactFitComments: commentCell,
  dataIntegrityComments: commentCell,
  liveContactComments: commentCell,
  emailValidityComments: commentCell,
  dataEnhancementComments: commentCell,

  contactFitCheckedAt: checkedAtCell,
  dataIntegrityCheckedAt: checkedAtCell,
  liveContactCheckedAt: checkedAtCell,
  emailCheckedAt: checkedAtCell,
  dataEnhancementCheckedAt: checkedAtCell,
  verifiedAt: checkedAtCell,

  isVerified: verifiedCell,
  };
};

/**
 * The Audience Assurance fields a filter — and so a saved view — can be built
 * from.
 *
 * The scores are the reason the checks exist: "everyone whose email validity
 * is under 50" is the question a user actually wants to turn into a list, and
 * a filter field is the only way to ask it. They live here with the columns
 * because the list, segment and view grids each build their own filter field
 * set, and one definition is what stops the four checks being named three
 * different things.
 *
 * Scores are plain numbers rather than a banded dropdown so the comparison
 * operators (`>=`, `<`) stay available — the six confidence bands exist to
 * spread the scores out, and collapsing them back into a picker would throw
 * away the precision the scoring instruction works for.
 */
export const VALIDATION_FILTER_FIELDS: {
  key: string;
  label: string;
  type: "number" | "boolean" | "date";
}[] = [
  { key: "contactFitConfidence", label: VALIDATION_COLUMN_LABELS.contactFitConfidence, type: "number" },
  { key: "dataIntegrityConfidence", label: VALIDATION_COLUMN_LABELS.dataIntegrityConfidence, type: "number" },
  { key: "liveContactConfidence", label: VALIDATION_COLUMN_LABELS.liveContactConfidence, type: "number" },
  { key: "emailValidityConfidence", label: VALIDATION_COLUMN_LABELS.emailValidityConfidence, type: "number" },
  { key: "dataEnhancementConfidence", label: VALIDATION_COLUMN_LABELS.dataEnhancementConfidence, type: "number" },
  { key: "isVerified", label: VALIDATION_COLUMN_LABELS.isVerified, type: "boolean" },
  { key: "lastChecked", label: VALIDATION_COLUMN_LABELS.lastChecked, type: "date" },
];

/**
 * The four checks as bulk-update targets.
 *
 * The bulk update panel otherwise lists the contact's own columns, which these
 * are not — a score is not a field a user may type a value into, and offering
 * one would let someone write 73 into a column that is supposed to mean a
 * check said 73. The only bulk change that makes sense here is the one the
 * action panel already offers per contact: "I have looked at these myself,
 * this check passes" — so the panel offers exactly that, per check, and the
 * list of what "per check" means lives here with the columns rather than being
 * spelled out a fourth time in the panel.
 */
export const VALIDATION_BULK_UPDATE_FIELDS: {
  /** The score column this stands for, so it reads like the grid's header. */
  key: string;
  label: string;
  checkType: ValidationCheckType;
}[] = CHECKS.map((check) => ({
  key: check.scoreKey,
  label: VALIDATION_COLUMN_LABELS[check.scoreKey] ?? check.scoreKey,
  checkType: check.checkType,
}));

/** The check a bulk-update field key stands for, or undefined for a contact column. */
export const validationBulkCheckFor = (
  fieldKey: string
): ValidationCheckType | undefined =>
  VALIDATION_BULK_UPDATE_FIELDS.find((field) => field.key === fieldKey)?.checkType;

/** Field keys the filter picker groups under Audience Assurance. */
export const VALIDATION_FILTER_FIELD_KEYS = new Set(
  VALIDATION_FILTER_FIELDS.map((field) => field.key)
);

/**
 * A validation score off a contact row.
 *
 * The API returns the scores nested under `validation` — the grid flattens
 * that one level for display, but a filter reads the row as it arrived, so it
 * has to look inside itself.
 */
export const getValidationFieldValue = (row: any, fieldKey: string) => {
  if (!VALIDATION_FILTER_FIELD_KEYS.has(fieldKey)) return undefined;

  const validation = row?.validation;
  return validation && typeof validation === "object"
    ? validation[fieldKey]
    : undefined;
};
