import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CHECKS_BAR_GROUPS,
  CHECK_TABS,
  checkBarLabel,
  hasDecisions,
  type ChecksBarType,
  type ChecksFilterState,
  type ChecksTabKey,
} from "./checksFilters";
import OriginalsPicker from "./OriginalsPicker";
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
  chevron: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  ),
  tickDouble: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m2 13 3.5 3.5L13 9" />
      <path d="m10 16.5 1 1L22 7" />
    </svg>
  ),
  tick: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  ),
};

/**
 * One icon per check, the same mark the check's own column carries in the
 * grid, so the row in this menu and the column it filters read as one thing.
 */
const CHECK_ICONS: Record<ChecksBarType, React.ReactNode> = {
  data_enhancement: ICONS.sparkle,
  email_verification: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 11.5V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h7.5" />
      <path d="m2.5 7.5 8.4 5.5a2 2 0 0 0 2.2 0l8.4-5.5" />
      <path d="m15.5 17.5 1.8 1.8 3.4-3.6" />
    </svg>
  ),
  data_integrity: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <ellipse cx="12" cy="6" rx="7.5" ry="3" />
      <path d="M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6" />
      <path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3" />
    </svg>
  ),
  live_contact: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="7" width="19" height="13" rx="2" />
      <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
      <path d="M2.5 12h19" />
    </svg>
  ),
  contact_fit: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 19.5a6 6 0 0 1 12 0" />
      <path d="M16.5 5.6a3 3 0 0 1 0 5.6" />
      <path d="M18 14.6a5.6 5.6 0 0 1 3 4.9" />
    </svg>
  ),
  insights: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 18h6" />
      <path d="M10 21h4" />
      <path d="M12 3a6 6 0 0 1 3.5 10.9c-.5.4-.8 1-.8 1.6H9.3c0-.6-.3-1.2-.8-1.6A6 6 0 0 1 12 3Z" />
    </svg>
  ),
};

/** The icon a whole tool carries in the action bar above the strip. */
const GROUP_ICONS: Record<string, React.ReactNode> = {
  "Enrich contacts": ICONS.sparkle,
  "Find/correct emails": (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 11.5V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h7.5" />
      <path d="m2.5 7.5 8.4 5.5a2 2 0 0 0 2.2 0l8.4-5.5" />
      <circle cx="17.5" cy="17" r="3" />
      <path d="m19.8 19.3 1.7 1.7" />
    </svg>
  ),
  "Validate contacts": (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3.2 19.5 6v6c0 4.2-3 7.4-7.5 8.8C7.5 19.4 4.5 16.2 4.5 12V6z" />
      <path d="m9 12 2.2 2.2L15.5 10" />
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
  /**
   * Opens the review of every correction this check still holds, across the
   * contacts the strip is matching. Left out where the list cannot write.
   */
  onAcceptAll?: () => void;
  onHide: () => void;
}

const formatCount = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : value.toLocaleString();

/** The tool a check belongs to, so opening the menu opens that tool's branch. */
const groupOf = (checkType: ChecksBarType) =>
  CHECKS_BAR_GROUPS.find((group) =>
    group.checks.some((check) => check.checkType === checkType)
  )?.label ?? null;

const ChecksUpdatesBar: React.FC<ChecksUpdatesBarProps> = ({
  state,
  onChange,
  counts,
  pendingCount,
  decidedCount,
  onAcceptAll,
  onHide,
}) => {
  const [keyOpen, setKeyOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<string[]>(() => {
    const group = groupOf(state.checkType);
    return group ? [group] : [];
  });
  const keyRef = useRef<HTMLDivElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const suggestionsRef = useRef<HTMLDivElement | null>(null);
  const tabs = CHECK_TABS[state.checkType] ?? [];
  const decisions = hasDecisions(state.checkType);
  const selectedGroup = useMemo(() => groupOf(state.checkType), [state.checkType]);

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

  useEffect(() => {
    if (!pickerOpen) return;
    const close = (event: MouseEvent) => {
      if (!pickerRef.current?.contains(event.target as Node)) setPickerOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPickerOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [pickerOpen]);

  useEffect(() => {
    if (!suggestionsOpen) return;
    const close = (event: MouseEvent) => {
      if (!suggestionsRef.current?.contains(event.target as Node))
        setSuggestionsOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSuggestionsOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [suggestionsOpen]);

  // Opening the menu shows where you already are: the tool holding the chosen
  // check is open, whatever was expanded last time.
  useEffect(() => {
    if (pickerOpen && selectedGroup) {
      setOpenGroups((groups) =>
        groups.includes(selectedGroup) ? groups : [...groups, selectedGroup]
      );
    }
  }, [pickerOpen, selectedGroup]);

  const toggleGroup = (label: string) =>
    setOpenGroups((groups) =>
      groups.includes(label)
        ? groups.filter((entry) => entry !== label)
        : [...groups, label]
    );

  const pickCheck = (checkType: ChecksBarType) => {
    setPickerOpen(false);
    // The categories belong to the check, so a category chosen under the old
    // one cannot survive the switch.
    onChange({
      ...state,
      checkType,
      tab: "all",
      ...(hasDecisions(checkType) ? {} : { decidedOnly: false, suggestionsOnly: false }),
    });
  };

  const pickTab = (tab: ChecksTabKey) =>
    onChange({
      ...state,
      tab: state.tab === tab ? "all" : tab,
      ...(tab === "all" ? { decidedOnly: false, suggestionsOnly: false } : {}),
    });

  const renderCheck = (
    check: { checkType: ChecksBarType; label: string },
    nested: boolean
  ) => {
    const selected = state.checkType === check.checkType;
    return (
      <button
        key={check.checkType}
        type="button"
        role="menuitemradio"
        aria-checked={selected}
        className={`cu-menu__item${nested ? " cu-menu__item--sub" : ""}${selected ? " is-selected" : ""}`}
        onClick={() => pickCheck(check.checkType)}
      >
        <span className="cu-menu__icon">{CHECK_ICONS[check.checkType]}</span>
        <span className="cu-menu__label">{check.label}</span>
        {selected && <span className="cu-menu__tick">{ICONS.tick}</span>}
      </button>
    );
  };

  return (
    <div className="cu-bar" role="group" aria-label="Checks and updates">
      <div className="cu-picker" ref={pickerRef}>
        <button
          type="button"
          className={`cu-picker__btn${pickerOpen ? " is-open" : ""}`}
          aria-haspopup="menu"
          aria-expanded={pickerOpen}
          aria-label={`Check: ${checkBarLabel(state.checkType)}`}
          onClick={() => setPickerOpen((open) => !open)}
        >
          <span className="cu-picker__value">{checkBarLabel(state.checkType)}</span>
          <span className="cu-picker__caret">{ICONS.chevron}</span>
        </button>

        {pickerOpen && (
          <div className="cu-menu" role="menu" aria-label="Check">
            {CHECKS_BAR_GROUPS.map((group) => {
              // A tool with one check is that check: a branch holding a single
              // leaf would only add a click.
              if (group.checks.length === 1) return renderCheck(group.checks[0], false);

              const expanded = openGroups.includes(group.label);
              const holdsSelection = selectedGroup === group.label;
              return (
                <div key={group.label} className="cu-menu__group">
                  <button
                    type="button"
                    className={`cu-menu__item cu-menu__parent${holdsSelection ? " has-selection" : ""}`}
                    aria-expanded={expanded}
                    onClick={() => toggleGroup(group.label)}
                  >
                    <span className="cu-menu__icon">
                      {GROUP_ICONS[group.label] ?? ICONS.filter}
                    </span>
                    <span className="cu-menu__label">{group.label}</span>
                    <span className={`cu-menu__caret${expanded ? " is-open" : ""}`}>
                      {ICONS.chevron}
                    </span>
                  </button>
                  {expanded && (
                    <div className="cu-menu__sub" role="group" aria-label={group.label}>
                      {group.checks.map((check) => renderCheck(check, true))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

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

      {decisions && (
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
      )}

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
              {decisions
                ? "Each contact falls in one category. Decided and Suggestions narrow it further."
                : "Each contact falls in one category, based on its latest Insights run, whichever topic that was."}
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
              {decisions
                ? "Every count covers the whole list, and each one counts its own control alone: Suggestions says how many contacts in the list have a correction waiting, not how many of them are in the category showing beside it."
                : "Every count covers the whole list. There is nothing to accept here, because Insights saves its answers straight to the contact."}
            </p>
          </div>
        )}
      </div>

      {/* Suggestions is two actions on the same set of contacts: see them, or
          take them all. They sit under one control because the second is only
          ever reached through the first — nobody accepts a run they have not
          looked at — and because an Accept that did not say which contacts it
          covers would be the most dangerous button on the page. */}
      {decisions && (
        <div className="cu-suggest" ref={suggestionsRef}>
          <button
            type="button"
            className={`cu-suggestions${state.suggestionsOnly ? " is-on" : ""}`}
            aria-haspopup="menu"
            aria-expanded={suggestionsOpen}
            title="Corrections from this check still waiting for a decision, counted across the whole list."
            onClick={() => setSuggestionsOpen((open) => !open)}
          >
            {ICONS.sparkle}
            Suggestions ({formatCount(pendingCount)})
            <span className={`cu-suggest__caret${suggestionsOpen ? " is-open" : ""}`}>
              {ICONS.chevron}
            </span>
          </button>

          {suggestionsOpen && (
            <div className="cu-menu cu-menu--right" role="menu" aria-label="Suggestions">
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={state.suggestionsOnly}
                className={`cu-menu__item${state.suggestionsOnly ? " is-selected" : ""}`}
                title="Only contacts with a correction from this check still waiting for a decision. Matched across the whole list."
                onClick={() => {
                  setSuggestionsOpen(false);
                  onChange({
                    ...state,
                    suggestionsOnly: !state.suggestionsOnly,
                    decidedOnly: state.suggestionsOnly ? state.decidedOnly : false,
                  });
                }}
              >
                <span className="cu-menu__icon">{ICONS.tick}</span>
                <span className="cu-menu__label">Show</span>
              </button>

              {onAcceptAll && (
                <button
                  type="button"
                  role="menuitem"
                  className="cu-menu__item"
                  disabled={!pendingCount}
                  title={
                    pendingCount
                      ? `Read and accept the waiting corrections from ${checkBarLabel(state.checkType)}, on the contacts this strip is matching.`
                      : "Nothing is waiting for a decision."
                  }
                  onClick={() => {
                    setSuggestionsOpen(false);
                    onAcceptAll();
                  }}
                >
                  <span className="cu-menu__icon">{ICONS.tickDouble}</span>
                  <span className="cu-menu__label">Accept</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* How the values those corrections replaced are drawn. It sits at
          this end because it is the only control here that narrows nothing:
          everything to its left decides which rows are shown, and this one
          decides how a row that is already shown reads. */}
      <OriginalsPicker className="cu-originals" />

      <button
        type="button"
        className="cu-hide"
        onClick={onHide}
        title="Hide checks & updates and go back to the tools"
        aria-label="Hide checks & updates"
      >
        {ICONS.eyeOff}
        <span>
          Hide<span className="cu-hide__rest"> checks & updates</span>
        </span>
      </button>
    </div>
  );
};

export default ChecksUpdatesBar;
