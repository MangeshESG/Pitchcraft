import React, { useState } from "react";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";

type Precision = "day" | "month" | "year";

const PRECISIONS: { value: Precision; label: string; format: string; placeholder: string }[] = [
  { value: "day", label: "Full date", format: "d MMM yyyy", placeholder: "Pick a date" },
  { value: "month", label: "Month", format: "MMMM yyyy", placeholder: "Pick a month" },
  { value: "year", label: "Year", format: "yyyy", placeholder: "Pick a year" },
];

/** "2026", "2026-03" or "2026-03-12", in local time so the day never shifts. */
const toDate = (value: string): Date | null => {
  if (!value) return null;
  const [year, month = 1, day = 1] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
};

const toValue = (date: Date | null, precision: Precision): string => {
  if (!date) return "";
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, "0");
  if (precision === "year") return year;
  if (precision === "month") return `${year}-${month}`;
  return `${year}-${month}-${String(date.getDate()).padStart(2, "0")}`;
};

const precisionOf = (value: string): Precision =>
  value.length === 4 ? "year" : value.length === 7 ? "month" : "day";

/**
 * The date an Insights run looks back to, as a full date, a month or a year.
 * Empty means the user set no limit.
 */
const InsightsSincePicker: React.FC<{
  value: string;
  onChange: (value: string) => void;
}> = ({ value, onChange }) => {
  const [precision, setPrecision] = useState<Precision>(() => precisionOf(value));
  const selected = toDate(value);
  const { format, placeholder } = PRECISIONS.find((item) => item.value === precision)!;

  return (
    <div className="insights-run-field" role="group" aria-label="Find information from">
      <span>Find information from</span>
      <div className="insights-since-row">
        <select
          aria-label="Date type"
          value={precision}
          onChange={(event) => {
            const next = event.target.value as Precision;
            setPrecision(next);
            onChange(toValue(selected, next));
          }}
        >
          {PRECISIONS.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
        <DatePicker
          key={precision}
          selected={selected}
          onChange={(date: Date | null) => onChange(toValue(date, precision))}
          maxDate={new Date()}
          dateFormat={format}
          placeholderText={placeholder}
          showMonthYearPicker={precision === "month"}
          showYearPicker={precision === "year"}
          showMonthDropdown={precision === "day"}
          showYearDropdown={precision === "day"}
          dropdownMode="select"
          isClearable
          autoComplete="off"
          wrapperClassName="insights-since-picker"
          popperClassName="insights-since-popper"
          // Outside the panel, whose scrolling body would cut the calendar off.
          portalId="insights-since-portal"
        />
      </div>
      <small>
        {selected
          ? `Only information from ${selected.toLocaleDateString("en-GB", {
              day: "numeric", month: "short", year: "numeric",
            })} onwards is used.`
          : "Optional. Only information from this date onwards is used."}
      </small>
    </div>
  );
};

export default InsightsSincePicker;
