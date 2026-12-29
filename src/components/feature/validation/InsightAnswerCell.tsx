import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as userDates from "../../common/dateTimePreferences";
import { useGridDetailMode } from "../../common/GridDetailMode";
import { parseApiDate } from "../../../api/contactValidation";
import { linkifyText } from "../../../utils/linkify";
import type { InsightAnswer } from "./insightAnswer";
import "./InsightAnswerCell.css";

const CARD_WIDTH = 420;

/** The answer itself: summary, dated findings, sources. */
export const InsightAnswerBody: React.FC<{
  answer: Pick<InsightAnswer, "summary" | "facts" | "sources">;
}> = ({ answer }) => (
  <div className="insight-answer">
    {answer.summary && (
      <p className="insight-answer__summary">{linkifyText(answer.summary)}</p>
    )}

    {answer.facts.length > 0 && (
      <ul className="insight-answer__facts">
        {answer.facts.map((fact, index) => (
          <li key={index}>
            {(fact.date || fact.upcoming) && (
              <div className="insight-answer__date">
                {fact.date}
                {fact.upcoming && <span className="insight-answer__upcoming">Upcoming</span>}
              </div>
            )}
            <div>{linkifyText(fact.text)}</div>
          </li>
        ))}
      </ul>
    )}

    {answer.sources.length > 0 && (
      <div className="insight-answer__sources">
        <div className="insight-answer__sources-title">Sources</div>
        <ul>
          {answer.sources.map((source) => (
            <li key={source.url}>
              <a href={source.url} target="_blank" rel="noopener noreferrer"
                onClick={(event) => event.stopPropagation()}>
                {source.label}
              </a>
            </li>
          ))}
        </ul>
      </div>
    )}
  </div>
);

/**
 * An Insights answer in the contact grid: its opening lines, with the whole
 * answer in the same white card the check scores open.
 *
 * Hovering opens the card and a click pins it, exactly as on a score, so the
 * sources can be reached and the text selected.
 */
const InsightAnswerCell: React.FC<{ answer: InsightAnswer }> = ({ answer }) => {
  const expanded = useGridDetailMode() === "all";
  const [isOpen, setIsOpen] = useState(false);
  const [anchor, setAnchor] =
    useState<{ top?: number; bottom?: number; left: number; maxHeight: number } | null>(null);
  const cellRef = useRef<HTMLDivElement>(null);
  /** The card is portalled out of the table, so clicks inside it are checked for separately. */
  const cardRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPinned = useRef(false);

  const cancelHoverTimer = () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };

  const close = () => {
    isPinned.current = false;
    setIsOpen(false);
  };

  useEffect(() => cancelHoverTimer, []);

  useEffect(() => {
    if (!isOpen) return;

    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!cellRef.current?.contains(target) && !cardRef.current?.contains(target)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };

    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  const open = () => {
    const rect = cellRef.current?.getBoundingClientRect();
    if (!rect) return;

    // Upwards when there is more room there and too little below.
    const below = window.innerHeight - rect.bottom - 14;
    const above = rect.top - 14;
    const openUp = below < 300 && above > below;

    setAnchor({
      ...(openUp
        ? { bottom: window.innerHeight - rect.top + 6 }
        : { top: rect.bottom + 6 }),
      left: Math.max(8, Math.min(rect.left, window.innerWidth - CARD_WIDTH - 20)),
      maxHeight: Math.min(440, Math.max(160, openUp ? above : below)),
    });
    setIsOpen(true);
  };

  const handleMouseEnter = () => {
    if (isOpen) {
      cancelHoverTimer();
      return;
    }
    cancelHoverTimer();
    hoverTimer.current = setTimeout(open, 120);
  };

  const handleMouseLeave = () => {
    cancelHoverTimer();
    if (isPinned.current) return;
    // Long enough to travel from the cell into the card, which cancels it.
    hoverTimer.current = setTimeout(close, 220);
  };

  const handleClick = (event: React.MouseEvent) => {
    event.stopPropagation();
    cancelHoverTimer();
    if (isOpen && isPinned.current) {
      close();
      return;
    }
    isPinned.current = true;
    open();
  };

  if (expanded) {
    return (
      <div className="insight-cell--expanded">
        <InsightAnswerBody answer={answer} />
      </div>
    );
  }

  return (
    <>
      <div
        ref={cellRef}
        className="insight-cell"
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onClick={handleClick}
      >
        <span className="insight-cell__text">
          {answer.summary || answer.facts[0]?.text || answer.title}
        </span>
        <button type="button" className="insight-cell__info" aria-expanded={isOpen}
          aria-label={`Show the full ${answer.title} answer`}>
          i
        </button>
      </div>

      {isOpen && anchor &&
        createPortal(
          <div
            ref={cardRef}
            role="dialog"
            aria-label={answer.title}
            className="insight-card"
            onMouseEnter={cancelHoverTimer}
            onMouseLeave={handleMouseLeave}
            style={{ ...anchor, width: CARD_WIDTH }}
          >
            <div className="insight-card__head">
              <span className="insight-card__title">
                {answer.title}
                {answer.confidence !== null && ` · ${answer.confidence}%`}
              </span>
              {answer.checkedAt && (
                <span className="insight-card__date">
                  {userDates.formatUserDate(parseApiDate(answer.checkedAt))}
                </span>
              )}
            </div>
            <InsightAnswerBody answer={answer} />
          </div>,
          document.body
        )}
    </>
  );
};

export default InsightAnswerCell;
