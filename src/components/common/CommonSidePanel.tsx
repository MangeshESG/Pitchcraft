import React, { useEffect, useState } from 'react';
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
}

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
}) => {
  const [shouldRender, setShouldRender] = useState(false);
  const [isAnimating, setIsAnimating] = useState(false);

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
      className="common-side-panel"
      style={{
        position: "fixed",
        top: 0,
        right: 0,
        height: "100vh",
        width,
        background: "#fff",
        boxShadow: "rgba(0, 0, 0, 0.30) -4px 0px 10px",
        transform: isAnimating ? "translateX(0)" : "translateX(100%)",
        transition: "transform 0.35s ease-in-out",
        zIndex: 1000,
        display: "flex",
        flexDirection: "column",
        borderTopLeftRadius: "30px",
        overflow: "hidden",
      }}
    >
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
