import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './CommonSidePanel.css';

interface CommonSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  width?: number | string;
  footerContent?: React.ReactNode;
  headerContent?: React.ReactNode;
  /**
   * A mark for the header, shown in a tile before the title. Optional: a
   * panel that passes none keeps the plain title it had.
   */
  icon?: React.ReactNode;
  /** One line under the title, for what the panel is about to do. */
  subtitle?: React.ReactNode;
  /** Overrides the body's padding, for a panel that lays out its own columns. */
  bodyPadding?: number | string;
  /**
   * Whether the panel's left edge can be dragged to make it wider or
   * narrower. On by default; the width goes back to `width` when the panel is
   * closed or the caller changes `width`.
   */
  resizable?: boolean;
}

/** The narrowest a dragged panel may get. */
const MIN_DRAG_WIDTH = 360;


const CommonSidePanel: React.FC<CommonSidePanelProps> = ({
  isOpen,
  onClose,
  title,
  children,
  width = 454,
  footerContent,
  headerContent,
  icon,
  subtitle,
  bodyPadding = 20,
  resizable = true,
}) => {
  const [shouldRender, setShouldRender] = useState(false);
  const [isAnimating, setIsAnimating] = useState(false);

  // A width the person dragged to, in px. Null means "use the width prop".
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  // A fresh open, or the caller switching width (the flow editor going full
  // screen, say), starts again from the caller's width.
  useEffect(() => {
    setDragWidth(null);
  }, [isOpen, width]);

  const clampWidth = (value: number) =>
    Math.round(Math.min(Math.max(value, Math.min(MIN_DRAG_WIDTH, window.innerWidth)), window.innerWidth));

  const startDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDragging(true);
  }, []);

  const onDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!isDragging) return;
      // The panel is pinned to the right edge, so its width is everything
      // from the pointer to the right of the window.
      setDragWidth(clampWidth(window.innerWidth - event.clientX));
    },
    [isDragging]
  );

  const endDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setIsDragging(false);
  }, []);

  const onHandleKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const current = dragWidth ?? panelRef.current?.getBoundingClientRect().width ?? MIN_DRAG_WIDTH;
    setDragWidth(clampWidth(current + (event.key === "ArrowLeft" ? 40 : -40)));
  };

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      setTimeout(() => setIsAnimating(true), 10);
    } else {
      setIsAnimating(false);
      const timer = setTimeout(() => setShouldRender(false), 350);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  if (!shouldRender) return null;

  return createPortal(
    <div
      ref={panelRef}
      className="common-side-panel"
      style={{
        position: "fixed",
        top: 0,
        right: 0,
        height: "100vh",
        width: dragWidth ?? width,
        maxWidth: "100vw",
        background: "#fff",
        boxShadow: "rgba(0, 0, 0, 0.30) -4px 0px 10px",
        transform: isAnimating ? "translateX(0)" : "translateX(100%)",
        transition: isDragging ? "none" : "transform 0.35s ease-in-out",
        userSelect: isDragging ? "none" : undefined,
        zIndex: 1000,
        display: "flex",
        flexDirection: "column",
        borderTopLeftRadius: "30px",
        overflow: "hidden",
      }}
    >
      {/* The left edge: drag to resize, double-click to go back to the
          default width. Arrow keys work too once it has focus. */}
      {resizable && (
        <div
          className="common-side-panel-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize panel"
          tabIndex={0}
          title="Drag to resize · double-click to reset"
          onPointerDown={startDrag}
          onPointerMove={onDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onDoubleClick={() => setDragWidth(null)}
          onKeyDown={onHandleKey}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            bottom: 0,
            width: 16,
            cursor: "ew-resize",
            zIndex: 5,
            touchAction: "none",
            background: isDragging ? "rgba(46, 125, 50, 0.25)" : "transparent",
          }}
        >
          {/* A grip on the edge, so it reads as something to drag. */}
          <span
            aria-hidden="true"
            className="common-side-panel-grip"
            style={{
              position: "absolute",
              top: "50%",
              left: 1,
              transform: "translateY(-50%)",
              width: 14,
              height: 44,
              borderRadius: 7,
              background: "#ffffff",
              border: "1px solid #c9d6c5",
              boxShadow: "0 1px 3px rgba(20, 40, 20, 0.12)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              pointerEvents: "none",
            }}
          >
            <svg width="6" height="16" viewBox="0 0 6 16" fill="#6b7a6d">
              <circle cx="1.5" cy="2" r="1.2" />
              <circle cx="4.5" cy="2" r="1.2" />
              <circle cx="1.5" cy="6" r="1.2" />
              <circle cx="4.5" cy="6" r="1.2" />
              <circle cx="1.5" cy="10" r="1.2" />
              <circle cx="4.5" cy="10" r="1.2" />
              <circle cx="1.5" cy="14" r="1.2" />
              <circle cx="4.5" cy="14" r="1.2" />
            </svg>
          </span>
        </div>
      )}

      {/* HEADER */}
      <div
        className='common-side-panel-header border-[#cccccc] border-b'
        style={{
          background: "#E4F5E5",
          padding: "16px 20px",
          borderTopLeftRadius: "30px",
          display: "flex",
          alignItems: "center",
          gap: "16px",
          flexShrink: 0,
        }}
      >
        {icon && (
          <span
            aria-hidden="true"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 40,
              height: 40,
              flexShrink: 0,
              borderRadius: 10,
              background: "#fff",
              border: "1px solid #cfe3c8",
            }}
          >
            {icon}
          </span>
        )}

        {/* A title with a subtitle under it is one block, so the two stay
            together; a title on its own keeps the markup it always had, which
            the narrow-screen rules address directly. */}
        {subtitle ? (
          <span
            className="common-side-panel-title-group"
            style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}
          >
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>{title}</h3>
            <span style={{ fontSize: 13, color: "#56625a", lineHeight: 1.4 }}>{subtitle}</span>
          </span>
        ) : (
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>{title}</h3>
        )}

        {headerContent && headerContent}
        <button
          onClick={onClose}
          style={{
            border: "none",
            background: "transparent",
            fontSize: 22,
            cursor: "pointer",
            marginLeft: "auto"
          }}
        >
          ✕
        </button>
      </div>

      {/* BODY */}
      <div
        className="common-side-panel-body"
        style={{ padding: bodyPadding, flex: "1 1 auto", minHeight: 0, overflowY: "auto" }}
      >
        {children}
      </div>

      {/* FOOTER */}
      {footerContent && (
        <div
          className="common-side-panel-footer"
          style={{
            padding: "16px 20px 50px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            borderTop: "1px solid #e5e7eb",
            position: "sticky",
            bottom: 0,
            background: "#fff",
            zIndex: 1,
            flexShrink: 0,
            boxShadow: "0 -4px 12px rgba(0, 0, 0, 0.04)",
          }}
        >
          {footerContent}
        </div>
      )}
    </div>
    ,
    document.body
  );
};

export default CommonSidePanel;
