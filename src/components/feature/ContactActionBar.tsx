import React, { useState } from "react";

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
  /** The shortcuts under this entry while Quick tasks is open. */
  tasks?: { label: string; onClick: () => void; title?: string }[];
}

const CHEVRON = (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m9 6 6 6-6 6" />
  </svg>
);

/**
 * The four actions over a list of contacts, as one row above the grid.
 *
 * They are on the page rather than in the grid's own toolbar because they are
 * what the page is for: a list is opened to find emails for it, enrich it or
 * check it, and the toolbar beside the search box is where a person goes to
 * change what they are looking at, not to start a run over a thousand
 * records. Four entries side by side also say that these are four separate
 * things — which is the distinction that was being lost while the email search
 * sat inside Enrich.
 *
 * Quick tasks fold away because they are the second question. The bar is read
 * on the way to one of four panels; the shortcuts underneath are for somebody
 * who already knows which check they want and would rather not open the panel
 * to pick it.
 */
const ContactActionBar: React.FC<{
  actions: ContactAction[];
  /** Hidden while rows are selected, where the selection bar has the floor. */
  hidden?: boolean;
}> = ({ actions, hidden = false }) => {
  const [tasksOpen, setTasksOpen] = useState(false);

  if (hidden) return null;

  const anyTasks = actions.some((action) => action.tasks?.length);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-start",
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

            {tasksOpen && (
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "6px 16px",
                  marginTop: 10,
                  paddingLeft: 39,
                }}
              >
                {action.tasks?.length ? (
                  action.tasks.map((task) => (
                    <button
                      key={task.label}
                      type="button"
                      onClick={task.onClick}
                      title={task.title}
                      style={{
                        padding: 0,
                        border: 0,
                        background: "none",
                        color: "#2d7a30",
                        fontSize: 13,
                        fontWeight: 500,
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {task.label}
                    </button>
                  ))
                ) : (
                  <span style={{ fontSize: 13, color: "#c3c9d2" }}>—</span>
                )}
              </div>
            )}
          </div>
        );
      })}

      {anyTasks && (
        <button
          type="button"
          onClick={() => setTasksOpen((open) => !open)}
          aria-expanded={tasksOpen}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            flexShrink: 0,
            padding: 0,
            border: 0,
            background: "none",
            color: "#2d7a30",
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <svg
            viewBox="0 0 24 24"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            style={{ transform: tasksOpen ? "rotate(180deg)" : "none", transition: "transform 0.15s" }}
          >
            <path d="m7 7 5 5 5-5M7 13l5 5 5-5" />
          </svg>
          {tasksOpen ? "Hide tasks" : "Quick tasks"}
        </button>
      )}
    </div>
  );
};

export default ContactActionBar;
