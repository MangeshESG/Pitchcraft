import React, { useEffect, useId } from "react";
import {
  ORIGINALS_MODE_OPTIONS,
  registerOriginalsPicker,
  setOriginalsMode,
  useOriginalsMode,
  type OriginalsMode,
} from "./originalsView";
import "./OriginalsPicker.css";

/**
 * The one control over every kept original: under the value, beside it, or
 * not at all. See {@link OriginalsMode} for why it is a mode rather than a
 * column toggle apiece.
 *
 * A native select rather than the menu the checks beside it use. The three
 * options are a single short word each and none of them needs explaining at
 * the point of choosing, so a popover would be two clicks and a panel to
 * dismiss where a select is one gesture. It also means the keyboard and the
 * screen reader get a labelled control with no work from us.
 */
const OriginalsPicker: React.FC<{
  className?: string;
  /**
   * Whether this copy counts as the page's control. The grid's toolbar draws
   * a fallback only while nothing else offers one, so its copy must not
   * announce itself — see {@link registerOriginalsPicker}.
   */
  registers?: boolean;
}> = ({ className, registers = true }) => {
  const mode = useOriginalsMode();
  const id = useId();

  useEffect(() => {
    if (!registers) return;
    return registerOriginalsPicker();
  }, [registers]);

  return (
    <div className={`op-picker${className ? ` ${className}` : ""}`}>
      <label className="op-picker__label" htmlFor={id}>
        Originals
      </label>
      <select
        id={id}
        className="op-picker__select"
        value={mode}
        title={
          ORIGINALS_MODE_OPTIONS.find((option) => option.value === mode)?.help ??
          "How values a check replaced are shown."
        }
        onChange={(event) => setOriginalsMode(event.target.value as OriginalsMode)}
      >
        {ORIGINALS_MODE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value} title={option.help}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
};

export default OriginalsPicker;
