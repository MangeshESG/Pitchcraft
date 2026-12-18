import { ValidationCheckType } from "../../../api/contactValidation";

/**
 * Which side panel a check belongs to.
 *
 * Three of the five checks score what is already on the record. The other two
 * go out and *add* data to a contact, and they add different things for
 * different reasons: the email search finds an address that was never there,
 * and Customisable Data Enhancement fills whatever columns it is pointed at.
 * Sat in one panel beside the checks that only score, they read as the same
 * kind of action and get run by accident — and sat beside each other they read
 * as one action with a setting, which is how a user looking for an address
 * ends up in a column picker.
 *
 * So each is its own button: Find emails, Enrich data, Validate.
 *
 * One list, used by the panel (which checks it offers), the toolbar and the
 * action bar (which buttons exist), so a check can never appear in two panels
 * or in none.
 */
export type RunMode = "validate" | "enrich" | "emails";

/** The checks the Find emails panel offers. */
export const EMAIL_CHECK_TYPES: ValidationCheckType[] = ["email_verification"];

/** The checks the Enrich panel offers. */
export const ENRICH_CHECK_TYPES: ValidationCheckType[] = ["data_enhancement"];

export const modeForCheck = (checkType: ValidationCheckType): RunMode =>
  EMAIL_CHECK_TYPES.includes(checkType)
    ? "emails"
    : ENRICH_CHECK_TYPES.includes(checkType)
      ? "enrich"
      : "validate";

/** The check a freshly opened panel starts on. */
export const DEFAULT_CHECK_BY_MODE: Record<RunMode, ValidationCheckType> = {
  validate: "data_integrity",
  enrich: "data_enhancement",
  emails: "email_verification",
};

/**
 * What each panel calls the thing it is doing: its title, the noun its
 * progress and errors are reported with, and the verb on its run button.
 *
 * Kept beside the grouping because they answer the same question — a mode that
 * has its own checks needs its own words for them, and a mode added without
 * them shows up on screen as "Validate".
 */
export const RUN_WORDS: Record<
  RunMode,
  { title: string; noun: string; Noun: string; verb: string }
> = {
  validate: {
    title: "Validate contacts",
    noun: "validation",
    Noun: "Validation",
    verb: "Validate",
  },
  enrich: {
    title: "Enrich contacts",
    noun: "enrichment",
    Noun: "Enrichment",
    verb: "Enrich",
  },
  emails: {
    title: "Find emails",
    noun: "email search",
    Noun: "Email search",
    verb: "Find emails for",
  },
};
