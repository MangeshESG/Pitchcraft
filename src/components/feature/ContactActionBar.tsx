import React from "react";

/**
 * One of the four things that can be done to a list of contacts, as the bar
 * above the grid offers it.
 */
export interface ContactAction {
  key: string;
  label: string;
  icon: React.ReactNode;
  /** Opens the action's panel. Omitted leaves the entry on the bar, greyed. */
  onClick?: () => void;
  /** Shown in place of the arrow when there is nothing behind the entry yet. */
  badge?: string;
  /** Why it is greyed, on hover. */
  title?: string;
}

const CHEVRON = (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m9 6 6 6-6 6" />
  </svg>
);

/**
 * What a person can ask of the contacts on screen, as one row above the grid.
 *
 * On the left, the four tools that go out and do something to the list. On
 * the right, the control that changes what the list shows about work already
 * done: the checks and updates strip.
 *
 * They are on the page rather than in the grid's own toolbar because they are
 * what the page is for: a list is opened to find emails for it, enrich it or
 * check it, and the toolbar beside the search box is where a person goes to
 * change what they are looking at, not to start a run over a thousand
 * records. Four entries side by side also say that these are four separate
 * things — which is the distinction that was being lost while the email search
 * sat inside Enrich.
 *
 * Each tool opens its own panel, and the checks and presets it offers are
 * chosen there. They are not repeated on the bar: a shortcut list under the
 * four entries answered a question nobody had reached yet, and took the room
 * on the row from the one control that belongs to the grid underneath.
 */
const ContactActionBar: React.FC<{
  actions: ContactAction[];
  /** Hidden while rows are selected, where the selection bar has the floor. */
  hidden?: boolean;
  /**
   * The checks and updates strip, where this grid has results to show.
   * Omitted where nothing has been checked yet: the control would only ever
   * open an empty strip.
   */
  checks?: { open: boolean; onToggle: () => void };
}> = ({ actions, hidden = false, checks }) => {
  if (hidden) return null;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 0,
        background: "#fff",
        border: "1px solid #eef0f3",
        borderRadius: 14,
        padding: "14px 18px",
        marginBottom: 16,
      }}
    >
      {actions.map((action, index) => {
        const enabled = !!action.onClick;

        return (
          <div
            key={action.key}
            style={{
              flex: 1,
              minWidth: 0,
              paddingLeft: index === 0 ? 0 : 18,
              paddingRight: 18,
              borderLeft: index === 0 ? undefined : "1px solid #f1f2f5",
            }}
          >
            <button
              type="button"
              onClick={action.onClick}
              disabled={!enabled}
              title={action.title}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 9,
                padding: 0,
                border: 0,
                background: "none",
                color: enabled ? "#0b1220" : "#9ca3af",
                fontSize: 14.5,
                fontWeight: 600,
                cursor: enabled ? "pointer" : "default",
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 30,
                  height: 30,
                  borderRadius: 9,
                  background: enabled ? "#f1f8f2" : "#f4f5f7",
                  color: enabled ? "#3f9f42" : "#b6bbc4",
                  flexShrink: 0,
                }}
              >
                {action.icon}
              </span>
              {action.label}
              {action.badge ? (
                <span
                  style={{
                    padding: "1px 7px",
                    borderRadius: 999,
                    background: "#f4f5f7",
                    color: "#9ca3af",
                    fontSize: 11,
                    fontWeight: 600,
                  }}
                >
                  {action.badge}
                </span>
              ) : (
                <span style={{ color: enabled ? "#9ca3af" : "#cdd2da" }}>{CHEVRON}</span>
              )}
            </button>
          </div>
        );
      })}

      {checks && (
        <button
          type="button"
          onClick={checks.onToggle}
          aria-pressed={checks.open}
          title={checks.open ? "Hide checks & updates" : "Show checks & updates"}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            flexShrink: 0,
            height: 32,
            padding: "0 12px",
            border: `1px solid ${checks.open ? "#cfe7d1" : "transparent"}`,
            borderRadius: 8,
            // Pale green while it is on, so the row says without being read
            // that the grid below is filtered to one check's results.
            background: checks.open ? "#eef7ef" : "none",
            color: "#2d7a30",
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {checks.open ? (
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 3l18 18" />
              <path d="M10.6 5.3A9.6 9.6 0 0 1 12 5.2c5 0 9 4 9.6 6.8a10.6 10.6 0 0 1-3 4.2" />
              <path d="M6.3 7.3A11 11 0 0 0 2.4 12c.6 2.8 4.6 6.8 9.6 6.8a9.8 9.8 0 0 0 3.6-.7" />
              <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2.4 12C3 9.2 7 5.2 12 5.2s9 4 9.6 6.8c-.6 2.8-4.6 6.8-9.6 6.8s-9-4-9.6-6.8Z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          )}
          {checks.open ? "Hide checks & updates" : "Show checks & updates"}
        </button>
      )}

    </div>
  );
};

export default ContactActionBar;
