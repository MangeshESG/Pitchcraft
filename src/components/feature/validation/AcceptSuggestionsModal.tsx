import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  SUGGESTION_ROW_KEYS,
  VALIDATION_SCORE_KEYS,
  acceptAllSuggestionsBulk,
  acceptSuggestion,
  dismissSuggestion,
  parseSuggestions,
  suggestionLabel,
  type ValidationCheckType,
} from "../../../api/contactValidation";
import "./AcceptSuggestionsModal.css";

/**
 * The review step between "Accept" and the writes it causes.
 *
 * Accepting a run's corrections in bulk is the right action — a person who has
 * read a sample and judged the run good should not have to click Accept four
 * hundred times — but it is still four hundred writes to customer records, and
 * a confirm box that says only "are you sure?" asks for a decision while
 * showing none of what it covers. This shows every change the action would
 * make, in the same from/to shape the row popovers use, and lets any of them
 * be left out.
 *
 * Nothing here recomputes a check: the corrections are the ones the run
 * already stored, read off the rows the strip is matching. Each one still
 * goes through the server's own field rules when it is applied, so a proposal
 * that no longer names a writable column is refused there rather than trusted
 * from here.
 */

export type AcceptScope = "filtered" | "selected";

export interface AcceptSummary {
  /** Corrections written. */
  applied: number;
  /** Corrections dismissed, leaving the record as it was. */
  dismissed: number;
  /** Proposals the server refused; they stay waiting. */
  refused: number;
  /** Contacts touched either way. */
  contacts: number;
}

export interface AcceptSuggestionsModalProps {
  open: boolean;
  checkType: ValidationCheckType;
  /** The check as the strip names it, e.g. "Find/correct emails". */
  checkLabel: string;
  /** The category the strip is on, e.g. "All" or "Changes". */
  categoryLabel: string;
  clientId: string | number;
  /** Contacts ticked in the grid, for the narrower scope. */
  selectedCount: number;
  /** The contacts in a scope, as grid rows carrying their suggestion blobs. */
  loadContacts: (scope: AcceptScope) => Promise<any[]>;
  onClose: () => void;
  onApplied: (summary: AcceptSummary) => void;
}

interface Change {
  /** contactId:suggestionId — unique across the list. */
  key: string;
  contactId: number;
  contactName: string;
  suggestionId: string;
  field: string;
  fieldLabel: string;
  current: string;
  suggested: string;
  reason: string;
  /** The check's score for this contact, which is the confidence shown. */
  score: number | null;
}

/** Changes rendered at once. Selection and the writes cover all of them. */
const RENDER_LIMIT = 400;

/** Corrections sent per bulk request, and single calls run at a time. */
const BULK_BATCH = 200;
const SINGLE_CONCURRENCY = 4;

const ICONS = {
  caret: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  ),
};

const asText = (value: unknown) =>
  value === null || value === undefined ? "" : String(value).trim();

/** Runs a job over every item, a few at a time, in order of completion. */
const inPool = async <T,>(
  items: T[],
  limit: number,
  job: (item: T) => Promise<void>
) => {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      await job(items[index]);
    }
  });
  await Promise.all(workers);
};

const AcceptSuggestionsModal: React.FC<AcceptSuggestionsModalProps> = ({
  open,
  checkType,
  checkLabel,
  categoryLabel,
  clientId,
  selectedCount,
  loadContacts,
  onClose,
  onApplied,
}) => {
  const [scope, setScope] = useState<AcceptScope>("filtered");
  const [rows, setRows] = useState<any[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [busy, setBusy] = useState<null | { done: number; total: number; verb: string }>(null);

  // Reopening starts clean: the corrections waiting are not the ones that
  // were waiting before the last run of this dialog.
  useEffect(() => {
    if (!open) return;
    setScope(selectedCount > 0 ? "selected" : "filtered");
    setSelected(new Set());
    setExpanded(new Set());
    setBusy(null);
  }, [open, selectedCount]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    setLoading(true);
    setError(null);
    loadContacts(scope)
      .then((loaded) => {
        if (cancelled) return;
        setRows(loaded);
      })
      .catch((cause: any) => {
        if (cancelled) return;
        setRows([]);
        setError(cause?.message || "The contacts could not be loaded.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, scope, loadContacts]);

  // The page behind must not scroll under the dialog: it is the list the
  // dialog is about, and losing your place in it is the one thing a review
  // step cannot afford.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [open, busy, onClose]);

  /**
   * Every correction this check still has waiting, flattened out of the rows.
   *
   * Flat rather than grouped by contact because the decision being made is
   * per change: "take this address, leave that job title" is the normal way
   * someone reads a run, and a contact with four proposals is four decisions
   * that happen to share a name.
   */
  const changes = useMemo<Change[]>(() => {
    if (!rows) return [];
    const suggestionsKey = SUGGESTION_ROW_KEYS[checkType];
    const scoreKey = VALIDATION_SCORE_KEYS[checkType];

    return rows.flatMap((row: any) => {
      const contactId = Number(row?.id);
      if (!Number.isFinite(contactId) || contactId <= 0) return [];

      const rawScore = row?.[scoreKey] ?? row?.validation?.[scoreKey];
      const score = typeof rawScore === "number" ? rawScore : Number(rawScore);
      const name =
        asText(row?.full_name) ||
        [asText(row?.first_name), asText(row?.last_name)].filter(Boolean).join(" ") ||
        asText(row?.email) ||
        `Contact ${contactId}`;

      return parseSuggestions(row?.[suggestionsKey] ?? row?.validation?.[suggestionsKey])
        .filter((suggestion) => suggestion.status === "pending")
        .map((suggestion) => ({
          key: `${contactId}:${suggestion.id}`,
          contactId,
          contactName: name,
          suggestionId: suggestion.id,
          field: suggestion.field,
          fieldLabel: suggestionLabel(suggestion),
          current: asText(suggestion.current),
          suggested: asText(suggestion.suggested),
          reason: asText(suggestion.reason),
          score: Number.isFinite(score) ? score : null,
        }));
    });
  }, [rows, checkType]);

  /** How many of a contact's waiting corrections there are, by contact. */
  const pendingPerContact = useMemo(() => {
    const counts = new Map<number, number>();
    changes.forEach((change) =>
      counts.set(change.contactId, (counts.get(change.contactId) ?? 0) + 1)
    );
    return counts;
  }, [changes]);

  const selectedChanges = useMemo(
    () => changes.filter((change) => selected.has(change.key)),
    [changes, selected]
  );
  const selectedContacts = useMemo(
    () => new Set(selectedChanges.map((change) => change.contactId)).size,
    [selectedChanges]
  );
  const allSelected = changes.length > 0 && selected.size === changes.length;

  const toggle = (key: string) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const toggleAll = () =>
    setSelected(allSelected ? new Set() : new Set(changes.map((change) => change.key)));

  const selectWhere = (predicate: (change: Change) => boolean) => {
    setOptionsOpen(false);
    setSelected(new Set(changes.filter(predicate).map((change) => change.key)));
  };

  /**
   * Applies the selection, by whichever route costs the fewest requests.
   *
   * A contact whose every waiting correction is ticked goes through the bulk
   * endpoint, which is one request per two hundred contacts; a contact with
   * only some of its corrections ticked has to go one at a time, because
   * accepting a subset is exactly what the bulk endpoint cannot express.
   * Selecting all of a clean run therefore costs a handful of requests, and
   * only genuinely partial selections pay per correction.
   */
  const apply = useCallback(
    async (action: "accept" | "dismiss") => {
      if (selectedChanges.length === 0 || busy) return;

      const wholeContacts: number[] = [];
      const singles: Change[] = [];

      if (action === "accept") {
        const byContact = new Map<number, Change[]>();
        selectedChanges.forEach((change) => {
          const list = byContact.get(change.contactId) ?? [];
          list.push(change);
          byContact.set(change.contactId, list);
        });

        byContact.forEach((list, contactId) => {
          if (list.length === (pendingPerContact.get(contactId) ?? 0))
            wholeContacts.push(contactId);
          else singles.push(...list);
        });
      } else {
        // There is no bulk dismiss: nothing is written, so the saving a bulk
        // call would make is a round trip rather than a transaction.
        singles.push(...selectedChanges);
      }

      const total = selectedChanges.length;
      const verb = action === "accept" ? "Applying" : "Keeping originals for";
      setBusy({ done: 0, total, verb });

      let applied = 0;
      let dismissed = 0;
      let refused = 0;
      const touched = new Set<number>();
      let failed = 0;

      try {
        for (let start = 0; start < wholeContacts.length; start += BULK_BATCH) {
          const batch = wholeContacts.slice(start, start + BULK_BATCH);
          const result = await acceptAllSuggestionsBulk(clientId, batch, checkType);
          applied += result.appliedCount;
          refused += result.refusedCount;
          batch.forEach((id) => touched.add(id));
          const done = batch.reduce(
            (count, id) => count + (pendingPerContact.get(id) ?? 0),
            0
          );
          setBusy((current) =>
            current ? { ...current, done: current.done + done } : current
          );
        }

        await inPool(singles, SINGLE_CONCURRENCY, async (change) => {
          try {
            if (action === "accept") {
              const response = await acceptSuggestion(
                clientId, change.contactId, checkType, change.suggestionId
              );
              if (response.applied) applied += 1;
              else refused += 1;
            } else {
              await dismissSuggestion(
                clientId, change.contactId, checkType, change.suggestionId
              );
              dismissed += 1;
            }
            touched.add(change.contactId);
          } catch {
            failed += 1;
          } finally {
            setBusy((current) =>
              current ? { ...current, done: current.done + 1 } : current
            );
          }
        });
      } finally {
        setBusy(null);
      }

      onApplied({
        applied,
        dismissed,
        refused: refused + failed,
        contacts: touched.size,
      });
    },
    [selectedChanges, busy, pendingPerContact, clientId, checkType, onApplied]
  );

  if (!open) return null;

  const shown = changes.slice(0, RENDER_LIMIT);
  const hidden = changes.length - shown.length;

  /**
   * Rendered into the body, like the app's other modals.
   *
   * A fixed overlay is only fixed to the window while nothing above it has a
   * transform; the grid this is opened from sits inside one, which would
   * otherwise make "the middle of the screen" mean the middle of a page
   * several screens tall — the dialog opening below the fold.
   */
  return createPortal(
    <div className="asm" role="presentation" onMouseDown={() => !busy && onClose()}>
      <div
        className="asm__box"
        role="dialog"
        aria-modal="true"
        aria-label={`${checkLabel} · Accept suggestions`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="asm__head">
          <h2>
            {checkLabel} <span aria-hidden="true">·</span> Accept suggestions
          </h2>
          <button type="button" className="asm__close" onClick={onClose} disabled={!!busy}>
            Close
          </button>
        </header>

        <div className="asm__scope">
          <span className="asm__category">{categoryLabel}</span>

          <label className="asm__select">
            <span className="asm__sr">Contacts</span>
            <select
              value={scope}
              disabled={!!busy}
              onChange={(event) => setScope(event.target.value as AcceptScope)}
            >
              <option value="filtered">All filtered contacts</option>
              <option value="selected" disabled={selectedCount === 0}>
                {selectedCount > 0
                  ? `Selected contacts (${selectedCount.toLocaleString()})`
                  : "Selected contacts"}
              </option>
            </select>
          </label>

          <div className="asm__options">
            <button
              type="button"
              className="asm__link"
              aria-expanded={optionsOpen}
              disabled={!!busy || changes.length === 0}
              onClick={() => setOptionsOpen((openNow) => !openNow)}
            >
              More options {ICONS.caret}
            </button>
            {optionsOpen && (
              <div className="asm__menu" role="menu">
                <button type="button" role="menuitem" onClick={() => selectWhere((c) => !c.current)}>
                  Select only new values
                </button>
                <button type="button" role="menuitem" onClick={() => selectWhere((c) => !!c.current)}>
                  Select only replacements
                </button>
                <button type="button" role="menuitem" onClick={() => selectWhere(() => false)}>
                  Clear selection
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="asm__selectall">
          <label className="asm__check">
            <input
              type="checkbox"
              checked={allSelected}
              disabled={!!busy || changes.length === 0}
              onChange={toggleAll}
            />
            <span>Select all</span>
          </label>
          <span className="asm__tally">
            {selected.size.toLocaleString()} of {changes.length.toLocaleString()} change
            {changes.length === 1 ? "" : "s"} selected
            <span aria-hidden="true"> · </span>
            {selectedContacts.toLocaleString()} contact{selectedContacts === 1 ? "" : "s"}
          </span>
        </div>

        <div className="asm__list">
          {loading && <p className="asm__note">Loading the corrections waiting…</p>}
          {!loading && error && <p className="asm__note asm__note--bad">{error}</p>}
          {!loading && !error && changes.length === 0 && (
            <p className="asm__note">
              Nothing is waiting for a decision on these contacts.
            </p>
          )}

          {shown.map((change) => {
            const isOpen = expanded.has(change.key);
            return (
              <div key={change.key} className="asm__row">
                <label className="asm__check asm__row__pick">
                  <input
                    type="checkbox"
                    checked={selected.has(change.key)}
                    disabled={!!busy}
                    onChange={() => toggle(change.key)}
                  />
                  <span className="asm__sr">
                    {change.contactName}, {change.fieldLabel}
                  </span>
                </label>

                <div className="asm__row__who">
                  <strong>{change.contactName}</strong>
                  <span>{change.fieldLabel}</span>
                  <button
                    type="button"
                    className="asm__link asm__link--small"
                    aria-expanded={isOpen}
                    onClick={() =>
                      setExpanded((previous) => {
                        const next = new Set(previous);
                        if (next.has(change.key)) next.delete(change.key);
                        else next.add(change.key);
                        return next;
                      })
                    }
                  >
                    {isOpen ? "Hide details" : "View details"}
                  </button>
                </div>

                <div className="asm__row__side">
                  <span className="asm__label">Saved</span>
                  <span className={change.current ? "" : "asm__empty"}>
                    {change.current || "Empty"}
                  </span>
                </div>

                <div className="asm__row__side">
                  <span className="asm__label">Proposed</span>
                  <strong className="asm__proposed">{change.suggested}</strong>
                </div>

                <div className="asm__row__score">
                  {change.score === null ? "—" : `(${Math.round(change.score)}%)`}
                </div>

                {isOpen && (
                  <p className="asm__why">
                    {change.reason || "The run recorded no evidence line for this one."}
                  </p>
                )}
              </div>
            );
          })}

          {hidden > 0 && (
            <p className="asm__note">
              {hidden.toLocaleString()} more change{hidden === 1 ? "" : "s"} not shown.
              Select all covers them too.
            </p>
          )}
        </div>

        <footer className="asm__foot">
          <button type="button" className="asm__link" onClick={onClose} disabled={!!busy}>
            Cancel
          </button>

          {busy && (
            <span className="asm__progress" role="status">
              {busy.verb} {busy.done.toLocaleString()} of {busy.total.toLocaleString()}…
            </span>
          )}

          <button
            type="button"
            className="asm__btn"
            disabled={!!busy || selectedChanges.length === 0}
            title="Dismiss the selected corrections and leave the records as they are."
            onClick={() => apply("dismiss")}
          >
            Keep originals
          </button>
          <button
            type="button"
            className="asm__btn asm__btn--go"
            disabled={!!busy || selectedChanges.length === 0}
            onClick={() => apply("accept")}
          >
            Accept selected ({selectedChanges.length.toLocaleString()})
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
};

export default AcceptSuggestionsModal;
