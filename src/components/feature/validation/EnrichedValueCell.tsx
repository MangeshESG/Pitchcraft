import * as userDates from "../../common/dateTimePreferences";
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { parseApiDate } from "../../../api/contactValidation";
import { linkifyText } from "../../../utils/linkify";
import EvidenceDisclosure from "./EvidenceDisclosure";
import type { EnrichedCell } from "./enrichedCells";

/**
 * A grid cell a check rewrote, or is offering to rewrite, with the card
 * explaining where the value came from.
 *
 * The same white popover the score chips open, for the same reason: the
 * evidence behind a change runs to a paragraph with URLs in it, and the
 * browser's own tooltip renders that as a black slab of unwrapped text with
 * no links, no heading and no before-and-after. A user asking "where did this
 * value come from?" is doing the same thing as a user asking "why is this
 * score 50?", so they get the same card.
 */
const EnrichedValueCell: React.FC<{
  mark: EnrichedCell;
  children: React.ReactNode;
}> = ({ mark, children }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [anchor, setAnchor] =
    useState<{ top?: number; bottom?: number; left: number; maxHeight: number } | null>(null);
  const wrapperRef = useRef<HTMLSpanElement>(null);
  /** The card itself, so a click inside it is not read as a click outside. */
  const popoverRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** A click pins the card open, so its links can be reached. */
  const isPinned = useRef(false);

  const cancelHoverTimer = () => {
    if (hoverTimer.current) {
      clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  };

  useEffect(() => cancelHoverTimer, []);

  // The card is portalled out of the table to escape its overflow clipping,
  // so it cannot rely on a parent losing focus to close.
  useEffect(() => {
    if (!isOpen) return;

    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape") {
          isPinned.current = false;
          setIsOpen(false);
        }
        return;
      }

      const target = event.target as Node;
      if (
        !wrapperRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        isPinned.current = false;
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);

    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [isOpen]);

  const positionAndOpen = () => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (rect) {
      // Opens upwards when there is no room below, so a contact near the
      // bottom of a long list does not open its card off screen.
      const spaceBelow = window.innerHeight - rect.bottom - 8;
      const spaceAbove = rect.top - 8;
      const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;

      setAnchor({
        ...(openUp
          ? { bottom: window.innerHeight - rect.top + 6 }
          : { top: rect.bottom + 6 }),
        left: Math.max(8, Math.min(rect.left, window.innerWidth - 380)),
        maxHeight: Math.min(280, Math.max(140, openUp ? spaceAbove : spaceBelow)),
      });
    }
    setIsOpen(true);
  };

  // The short delay stops a card flashing open under a pointer crossing the
  // row on its way somewhere else.
  const handleMouseEnter = () => {
    cancelHoverTimer();
    hoverTimer.current = setTimeout(positionAndOpen, 120);
  };

  const handleMouseLeave = () => {
    cancelHoverTimer();
    if (isPinned.current) return;
    // Long enough to travel from the cell into the card, which cancels it.
    hoverTimer.current = setTimeout(() => setIsOpen(false), 220);
  };

  const handleClick = (event: React.MouseEvent) => {
    // The cell's own content comes first: a name opens the contact, an email
    // opens a mail client. Pinning the card over the top of that click would
    // leave a card open on a panel the user has just moved to.
    if ((event.target as HTMLElement)?.closest?.("a, button, input, label")) return;

    cancelHoverTimer();

    if (isOpen && isPinned.current) {
      isPinned.current = false;
      setIsOpen(false);
      return;
    }

    isPinned.current = true;
    positionAndOpen();
  };

  /**
   * A clamped value carries its full text as a `title`, which the browser
   * would draw as its own black tooltip on top of this card. The card already
   * shows the value in full under the arrow, so the native one goes.
   */
  const content =
    React.isValidElement(children) && (children.props as { title?: string }).title
      ? React.cloneElement(children as React.ReactElement<any>, { title: undefined })
      : children;

  return (
    <>
      <span
        ref={wrapperRef}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onClick={handleClick}
        style={{ display: "block" }}
      >
        {content}
      </span>

      {isOpen && anchor &&
        createPortal(
          <div
            ref={popoverRef}
            onMouseEnter={cancelHoverTimer}
            onMouseLeave={handleMouseLeave}
            style={{
              position: "fixed",
              top: anchor.top,
              bottom: anchor.bottom,
              left: anchor.left,
              width: 360,
              maxHeight: anchor.maxHeight,
              overflowY: "auto",
              background: "#fff",
              border: "1px solid #e8eaee",
              borderRadius: 12,
              boxShadow: "0 12px 32px rgba(15, 23, 42, 0.16)",
              padding: 14,
              zIndex: 1100,
              fontSize: 13,
              lineHeight: 1.55,
              color: "#0b1220",
              textAlign: "left",
            }}
          >
            {/* What happened, or what is being offered, in one line: the
                field and the shape of the change. The check that did it moves
                down to the evidence, which is the only question it answers. */}
            <div
              style={{
                display: "flex",
                alignItems: "baseline",
                justifyContent: "space-between",
                gap: 10,
                marginBottom: 6,
              }}
            >
              <span style={{ fontWeight: 600 }}>
                {mark.state === "proposed"
                  ? mark.previous
                    ? `${mark.fieldLabel} \u2014 change proposed`
                    : `${mark.fieldLabel} \u2014 value proposed`
                  : mark.previous
                    ? `${mark.fieldLabel} replaced`
                    : `${mark.fieldLabel} added`}
              </span>
              {mark.at && (
                <span style={{ fontSize: 11.5, color: "#6b7280", whiteSpace: "nowrap" }}>
                  {userDates.formatUserDate(parseApiDate(mark.at))}
                </span>
              )}
            </div>

            {/* The before and after: what this cell says only means
                something beside what it replaced, or would replace. The old
                value is struck through only once it has actually gone \u2014 on a
                proposal it is still the saved value, and crossing it out would
                say the decision had been taken. */}
            <div style={{ wordBreak: "break-word" }}>
              <span
                style={{
                  color: "#9ca3af",
                  textDecoration:
                    mark.state === "accepted" ? "line-through" : undefined,
                }}
              >
                {mark.previous ?? "(empty)"}
              </span>
              <span style={{ color: "#9ca3af", margin: "0 6px" }}>→</span>
              <span style={{ fontWeight: 600 }}>{mark.value}</span>
            </div>

            {mark.state === "proposed" && (
              <div style={{ marginTop: 6, fontSize: 12, color: "#a32835", fontWeight: 600 }}>
                Waiting for a decision. The record still holds the saved value.
              </div>
            )}

            {mark.reason && (
              // Folded, as it is on a correction waiting to be accepted. The
              // model writes its evidence as a sentence with a URL in it, and
              // unfolded it buried a four-word value under a scrollbar.
              <EvidenceDisclosure
                compact
                meta={mark.checkLabel}
                onToggle={() => { isPinned.current = true; }}
              >
                {linkifyText(mark.reason)}
              </EvidenceDisclosure>
            )}
          </div>,
          document.body
        )}
    </>
  );
};

export default EnrichedValueCell;
