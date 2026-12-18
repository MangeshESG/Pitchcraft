import React from "react";
import type { ContactAction } from "../ContactActionBar";
import type { ValidationCheckType } from "../../../api/contactValidation";
import { RunMode } from "./checkGroups";

/**
 * The four actions a list of contacts offers, built once for every grid that
 * offers them.
 *
 * Here rather than in each page because the bar is the same bar on a list, a
 * segment and a saved view: a check that moves between panels, or a fifth
 * action, should change one file and appear on all three — the way the
 * toolbar's two buttons already work off `checkGroups`.
 *
 * `open` is given the panel to open and, for a quick task, the check to open
 * it on. Insights has no panel yet, so it is passed nothing and the bar greys
 * it: an entry that says what is coming is worth more than a gap where it will
 * be, and worth more than a button that opens an empty panel.
 */
export const buildContactActions = (
  open: (mode: RunMode, checkType?: ValidationCheckType) => void
): ContactAction[] => [
  {
    key: "emails",
    label: "Find emails",
    icon: (
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 11.5V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h7.5" />
        <path d="m2.5 7.5 8.4 5.5a2 2 0 0 0 2.2 0l8.4-5.5" />
        <circle cx="17.5" cy="17" r="3" />
        <path d="m19.8 19.3 1.7 1.7" />
      </svg>
    ),
    onClick: () => open("emails"),
    tasks: [
      {
        label: "Missing and replacement emails",
        onClick: () => open("emails", "email_verification"),
        title: "Searches for an address for every selected contact, and checks the ones already there.",
      },
    ],
  },
  {
    key: "enrich",
    label: "Enrich data",
    icon: (
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M11 3.5 12.8 8.2 17.5 10l-4.7 1.8L11 16.5 9.2 11.8 4.5 10l4.7-1.8z" />
        <path d="M18 14.5l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9z" />
      </svg>
    ),
    onClick: () => open("enrich"),
    tasks: [
      {
        label: "Fill chosen columns",
        onClick: () => open("enrich", "data_enhancement"),
        title: "Customisable Data Enhancement: fills the columns you point it at.",
      },
    ],
  },
  {
    key: "insights",
    label: "Insights",
    icon: (
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M9 18h6" />
        <path d="M10 21h4" />
        <path d="M12 3a6 6 0 0 1 3.5 10.9c-.5.4-.8 1-.8 1.6H9.3c0-.6-.3-1.2-.8-1.6A6 6 0 0 1 12 3Z" />
      </svg>
    ),
    badge: "Soon",
    title: "Not built yet.",
  },
  {
    key: "validate",
    label: "Validate",
    icon: (
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3.2 19.5 6v6c0 4.2-3 7.4-7.5 8.8C7.5 19.4 4.5 16.2 4.5 12V6z" />
        <path d="m9 12 2.2 2.2L15.5 10" />
      </svg>
    ),
    onClick: () => open("validate"),
    tasks: [
      {
        label: "Target audience",
        onClick: () => open("validate", "contact_fit"),
        title: "Scores each contact against a targeting brief.",
      },
      {
        label: "Data integrity",
        onClick: () => open("validate", "data_integrity"),
        title: "Looks for missing, malformed or conflicting data.",
      },
      {
        label: "Employment match",
        onClick: () => open("validate", "live_contact"),
        title: "Checks the contact is still in that job at that company.",
      },
    ],
  },
];
