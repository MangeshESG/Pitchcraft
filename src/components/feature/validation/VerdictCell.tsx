import React from "react";
import { CHECK_BAND_STYLE, type CheckBand } from "./ValidationCell";

/**
 * One criterion's answer inside a research check: is the company right, is the
 * job title right.
 *
 * The two research checks ask a question with two halves, and until now the
 * grid only ever showed the average of them. A score of 55 on Employment Match
 * could mean "right company, title has moved" or "we found nothing either
 * way", and those call for completely different work — one is a one-click
 * title correction, the other is a phone call. Splitting the halves out beside
 * the score is what makes the difference visible down a column.
 *
 * Deliberately the same three marks and colours as the score chip beside it,
 * from the same palette: the three cells are read across as one sentence, so a
 * separate scale next door would read as a second, contradicting one. The
 * percentage is left off — a criterion has no percentage of its own, and the
 * score sitting two cells away already carries how sure the check was.
 */

export type Verdict = "YES" | "NOT VERIFIED" | "NO";

/** What the model actually wrote, as one of the three answers — or nothing. */
export const parseVerdict = (raw: any): Verdict | null => {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim().toUpperCase();
  if (!text || text === "-") return null;
  if (text === "YES") return "YES";
  if (text === "NO") return "NO";
  if (text === "NOT VERIFIED" || text === "NOT_VERIFIED" || text === "UNKNOWN")
    return "NOT VERIFIED";
  return null;
};

const BAND_FOR: Record<Verdict, CheckBand> = {
  YES: "pass",
  "NOT VERIFIED": "review",
  NO: "fail",
};

/**
 * The sentence the hover shows, in the words of the check that asked.
 *
 * "Not verified" is the one that has to be spelled out. A query mark on its
 * own reads as "partly", when what it actually means is "we looked and the web
 * is quiet" — and a user who deletes a contact on that has deleted a contact
 * for no reason.
 */
const EXPLANATION: Record<
  "company" | "role",
  Record<Verdict, { live_contact: string; contact_fit: string }>
> = {
  company: {
    YES: {
      live_contact: "Current public evidence places this person at this company.",
      contact_fit: "This company is the kind the brief asks for.",
    },
    "NOT VERIFIED": {
      live_contact:
        "Searched, and found nothing either way about this employer. Not a sign the contact is wrong — only that the evidence is missing.",
      contact_fit:
        "Not enough could be established about this company to judge it against the brief.",
    },
    NO: {
      live_contact: "Current public evidence contradicts this employer.",
      contact_fit: "This company falls outside the brief.",
    },
  },
  role: {
    YES: {
      live_contact: "Current public evidence supports this job title.",
      contact_fit: "This job title is the kind the brief asks for.",
    },
    "NOT VERIFIED": {
      live_contact:
        "Searched, and found nothing either way about this job title. The person may well still hold it.",
      contact_fit:
        "Not enough could be established about this job title to judge it against the brief.",
    },
    NO: {
      live_contact: "Current public evidence contradicts this job title — it looks to have changed.",
      contact_fit: "This job title falls outside the brief.",
    },
  },
};

export interface VerdictCellProps {
  value: any;
  /** Which half of the question this cell answers. */
  criterion: "company" | "role";
  /** Which check asked it, so the hover uses that check's own words. */
  checkType: "live_contact" | "contact_fit";
}

const VerdictCell: React.FC<VerdictCellProps> = ({ value, criterion, checkType }) => {
  const verdict = parseVerdict(value);

  // An unrun check and an unreadable answer look the same here on purpose:
  // neither is evidence, and a mark drawn for either would be a verdict
  // nothing produced.
  if (!verdict) return <span className="dt-muted">—</span>;

  const style = CHECK_BAND_STYLE[BAND_FOR[verdict]];
  const word = verdict === "NOT VERIFIED" ? "Not verified" : verdict === "YES" ? "Yes" : "No";

  return (
    // Centred under its heading, the way a one-mark column has to be: left
    // aligned, three marks down a column read as a ragged edge rather than as
    // a column of answers.
    <span className="vc-verdict-wrap">
      <span
        className="vc-verdict"
        title={`${word} — ${EXPLANATION[criterion][verdict][checkType]}`}
        aria-label={word}
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: 26,
          height: 22,
          borderRadius: 999,
          border: `1px solid ${style.border}`,
          background: style.bg,
          color: style.fg,
          fontSize: 15,
          fontWeight: 700,
          lineHeight: 1,
        }}
      >
        <span aria-hidden="true">{style.mark}</span>
      </span>
    </span>
  );
};

export default VerdictCell;
