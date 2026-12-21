import React, { useEffect, useRef, useState } from "react";
import {
  CHECKS_BAR_GROUPS,
  CHECK_TABS,
  checkBarLabel,
  type ChecksFilterState,
  type ChecksTabKey,
} from "./checksFilters";
import type { ValidationCheckType } from "../../../api/contactValidation";
import "./ChecksUpdatesBar.css";

/**
 * The checks and updates strip: one check at a time, its result categories,
 * and the two decision filters.
 *
 * One check at a time because the five checks answer different questions and
 * their categories are not comparable — "Issues found" and "Outside brief" are
 * both a low score and mean opposite things about the contact. Showing one
 * check's categories at a time is what lets the counts beside them be read as
 * a breakdown of the list rather than as five overlapping tallies.
 *
 * The strip only ever narrows the grid: it owns no rows of its own, so the
 * search box, sorting, paging and the rules built in Build view keep working
 * underneath it and hiding the strip restores the list untouched.
 */

const ICONS = {
  filter: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 5h18l-7 8v6l-4 2v-8z" />
    </svg>
  ),
  info: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 7.6v.6" />
    </svg>
  ),
  eyeOff: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 3l18 18" />
      <path d="M10.6 5.3A9.6 9.6 0 0 1 12 5.2c5 0 9 4 9.6 6.8a10.6 10.6 0 0 1-3 4.2" />
      <path d="M6.3 7.3A11 11 0 0 0 2.4 12c.6 2.8 4.6 6.8 9.6 6.8a9.8 9.8 0 0 0 3.6-.7" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </svg>
  ),
  sparkle: (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 3.5 12.8 8.2 17.5 10l-4.7 1.8L11 16.5 9.2 11.8 4.5 10l4.7-1.8z" />
      <path d="M18 14.5l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9z" />
    </svg>
  ),
};

export interface ChecksUpdatesBarProps {
  state: ChecksFilterState;
  onChange: (next: ChecksFilterState) => void;
  /** Contacts in the whole list per category; null while the count is in flight. */
  counts: Partial<Record<ChecksTabKey, number | null>>;
  /** Contacts in the whole list that still hold a correction to decide. */
  pendingCount: number | null;
  /** Contacts in the whole list whose corrections have been decided. */
  decidedCount: number | null;
  onHide: () => void;
}

const formatCount = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : value.toLocaleString();

const ChecksUpdatesBar: React.FC<ChecksUpdatesBarProps> = ({
  state,
  onChange,
  counts,
  pendingCount,
  decidedCount,
  onHide,
}) => {
  const [keyOpen, setKeyOpen] = useState(false);
  const keyRef = useRef<HTMLDivElement | null>(null);
  const tabs = CHECK_TABS[state.checkType] ?? [];

  useEffect(() => {
    if (!keyOpen) return;
    const close = (event: MouseEvent) => {
      if (!keyRef.current?.contains(event.target as Node)) setKeyOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setKeyOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [keyOpen]);

  const pickCheck = (checkType: ValidationCheckType) =>
    // The categories belong to the check, so a category chosen under the old
    // one cannot survive the switch.
    onChange({ ...state, checkType, tab: "all" });

  const pickTab = (tab: ChecksTabKey) =>
    onChange({
      ...state,
      tab: state.tab === tab ? "all" : tab,
      ...(tab === "all" ? { decidedOnly: false, suggestionsOnly: false } : {}),
    });

  return (
    <div className="cu-bar" role="group" aria-label="Checks and updates">
      <label className="cu-picker">
        <span className="cu-sr">Check</span>
        <select
          value={state.checkType}
          onChange={(event) => pickCheck(event.target.value as ValidationCheckType)}
        >
          {CHECKS_BAR_GROUPS.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.checks.map((check) => (
                <option key={check.checkType} value={check.checkType}>
                  {check.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>

      <div className="cu-tabs" role="tablist" aria-label={`${checkBarLabel(state.checkType)} results`}>
        {tabs.map((tab) => {
          const count = counts[tab.key];
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={state.tab === tab.key}
              className={`cu-tab cu-tab--${tab.key}${state.tab === tab.key ? " is-on" : ""}`}
              title={[tab.label, tab.range, tab.help].filter(Boolean).join(" · ")}
              onClick={() => pickTab(tab.key)}
            >
              <span>{tab.label}</span>
              <strong>{formatCount(count)}</strong>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        className={`cu-chip${state.decidedOnly ? " is-on" : ""}`}
        aria-pressed={state.decidedOnly}
        title="Only contacts whose corrections for this check have been accepted or kept. Matched across the whole list."
        onClick={() =>
          onChange({
            ...state,
            decidedOnly: !state.decidedOnly,
            suggestionsOnly: state.decidedOnly ? state.suggestionsOnly : false,
          })
        }
      >
        {ICONS.filter}
        Decided
        <strong>{formatCount(decidedCount)}</strong>
      </button>

      <div className="cu-key" ref={keyRef}>
        <button
          type="button"
          className="cu-icon-btn"
          aria-expanded={keyOpen}
          aria-label="Key"
          title="Key"
          onClick={() => setKeyOpen((open) => !open)}
        >
          {ICONS.info}
        </button>
        {keyOpen && (
          <div className="cu-key__panel" role="dialog" aria-label="Key">
            <h4>{checkBarLabel(state.checkType)}</h4>
            <p className="cu-key__intro">
              Each contact falls in one category. Decided and Suggestions
              narrow it further.
            </p>
            {tabs.map((tab) => (
              <div key={tab.key} className="cu-key__row">
                <div className="cu-key__name">
                  <strong>{tab.label}</strong>
                  {tab.range && <span className="cu-key__range">{tab.range}</span>}
                </div>
                <p>{tab.help}</p>
              </div>
            ))}
            <p className="cu-key__note">
              Every count covers the whole list, and each one counts its own
              control alone: Suggestions says how many contacts in the list
              have a correction waiting, not how many of them are in the
              category showing beside it.
            </p>
          </div>
        )}
      </div>

      <button
        type="button"
        className={`cu-suggestions${state.suggestionsOnly ? " is-on" : ""}`}
        aria-pressed={state.suggestionsOnly}
        title="Only contacts with a correction from this check still waiting for a decision. Matched across the whole list."
        onClick={() =>
          onChange({
            ...state,
            suggestionsOnly: !state.suggestionsOnly,
            decidedOnly: state.suggestionsOnly ? state.decidedOnly : false,
          })
        }
      >
        {ICONS.sparkle}
        Suggestions ({formatCount(pendingCount)})
      </button>

      <button
        type="button"
        className="cu-icon-btn cu-hide"
        onClick={onHide}
        title="Hide checks & updates"
        aria-label="Hide checks & updates"
      >
        {ICONS.eyeOff}
      </button>
    </div>
  );
};

export default ChecksUpdatesBar;
