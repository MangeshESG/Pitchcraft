import { faAngleLeft, faAngleRight, faCircleLeft } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import React, { useState, useEffect } from "react";
import { toast } from "react-toastify";
import { parseContactRange } from "../../utils/contactRange";

function EmailOptionSwitch({ label, checked, onChange }: {
  label: string;
  checked: boolean;
  onChange?: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange?.(!checked)}
      disabled={!onChange}
      className="inline-flex items-center gap-2 text-left text-[14px] font-normal focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3f9f42] disabled:opacity-60"
    >
      <span
        aria-hidden="true"
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-[#3f9f42]" : "bg-[#6b7280]"}`}
      >
        <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${checked ? "translate-x-4" : "translate-x-0"}`} />
      </span>
      <span>{label}</span>
    </button>
  );
}

interface SendEmailPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onStart: () => void;
  onStop?: () => void;
  isResetEnabled: boolean;
  bccOptions: any[];
  emailFormData: { BccEmail: string };
  setEmailFormData: (data: any) => void;
  bccSelectMode: string;
  setBccSelectMode: (mode: string) => void;
  smtpUsers: any[];
  outgoingGroups?: any[];
  selectedSmtpUser: string;
  setSelectedSmtpUser: (id: string) => void;
  minDelay: number;
  setMinDelay: (val: number) => void;
  maxDelay: number;
  setMaxDelay: (val: number) => void;
  DELAY_OPTIONS: number[];
  startIndex: string;
  setStartIndex: (val: string) => void;
  endIndex: string;
  setEndIndex: (val: string) => void;
  combinedResponses: any[];
  isBulkSending: boolean;
  countdown: number | null;
  bulkRemainingCount?: number | null;
  sendingEmail: boolean;
  emailMessage: string;
  currentIndex: number;
  followupEnabled?: boolean;
  onSendSingle: () => void;
  onSendAll: () => void;
  enableDelay?: boolean;
  setEnableDelay?: (val: boolean) => void;
  enableIndexRange?: boolean;
  setEnableIndexRange?: (val: boolean) => void;
   overwriteDatabase?: boolean;
  setOverwriteDatabase?: (val: boolean) => void;
  setFollowupEnabled?: (value: boolean) => void;
  notKraftedEnabled?: boolean;
  setNotKraftedEnabled?: (value: boolean) => void;
  kraftedNotSentEnabled?: boolean;
  setKraftedNotSentEnabled?: (value: boolean) => void;
  isDemoAccount?: boolean;
  filteredResponses?: any[];
  // Add these new props for manual refetch
  selectedZohoviewId?: string;
  fetchAndDisplayEmailBodies?: (zohoviewId: string) => void;
  onFilterChange?: () => void; // Add callback for filter changes
}

const SendEmailPanel: React.FC<SendEmailPanelProps> = ({
  isOpen,
  onClose,
  onStart,
  onStop,
  isResetEnabled,
  bccOptions,
  emailFormData,
  setEmailFormData,
  bccSelectMode,
  setBccSelectMode,
  smtpUsers,
  outgoingGroups = [],
  selectedSmtpUser,
  setSelectedSmtpUser,
  minDelay,
  setMinDelay,
  maxDelay,
  setMaxDelay,
  DELAY_OPTIONS,
  startIndex,
  setStartIndex,
  endIndex,
  setEndIndex,
  combinedResponses,
  isBulkSending,
  countdown,
  bulkRemainingCount,
  sendingEmail,
  emailMessage,
  currentIndex,
  followupEnabled,
  onSendSingle,
  onSendAll,
  enableDelay: externalEnableDelay,
  setEnableDelay: externalSetEnableDelay,
  enableIndexRange: externalEnableIndexRange,
  setEnableIndexRange: externalSetEnableIndexRange,
  overwriteDatabase,
setOverwriteDatabase,
 setFollowupEnabled,
  notKraftedEnabled,
  setNotKraftedEnabled,
  kraftedNotSentEnabled,
  setKraftedNotSentEnabled,
  isDemoAccount,
  filteredResponses,
  selectedZohoviewId,
  fetchAndDisplayEmailBodies,
  onFilterChange,
}) => {
  console.log('SendEmailPanel - notKraftedEnabled:', notKraftedEnabled); // Debug log
  console.log('SendEmailPanel - setNotKraftedEnabled:', typeof setNotKraftedEnabled); // Debug log

  const [internalEnableDelay, setInternalEnableDelay] = useState(false);
  const [internalEnableIndexRange, setInternalEnableIndexRange] = useState(false);
  const [indexRangeError, setIndexRangeError] = useState("");
  const [showValidationError, setShowValidationError] = useState(false);
  const [selectedFilter, setSelectedFilter] = useState("");
  // Collapsed state for the "Hide actions" / "Show actions" toggle
  const [actionsCollapsed, setActionsCollapsed] = useState<boolean>(isOpen ?? false);

  const enableDelay = externalEnableDelay ?? internalEnableDelay;
  const setEnableDelay = externalSetEnableDelay ?? setInternalEnableDelay;
  const enableIndexRange = externalEnableIndexRange ?? internalEnableIndexRange;
  const setEnableIndexRange = externalSetEnableIndexRange ?? setInternalEnableIndexRange;

  // How many emails the current selection will actually process — the
  // "Restrict contacts" range when one is set, otherwise everything loaded.
  const emailCount = React.useMemo(() => {
    const total = filteredResponses?.length ?? combinedResponses.length;
    if (enableIndexRange) {
      const from = parseInt(startIndex, 10);
      const to = parseInt(endIndex, 10);
      if (!isNaN(from) && !isNaN(to) && to >= from) {
        return Math.min(to, total) - Math.max(from, 1) + 1;
      }
    }
    return total;
  }, [filteredResponses, combinedResponses, enableIndexRange, startIndex, endIndex]);

  // While a bulk run is in progress the estimate counts down: only the emails
  // still queued matter, and the gap currently being waited out is the live
  // countdown rather than the average.
  const isRunning = isBulkSending && bulkRemainingCount != null;
  const pendingCount = isRunning ? bulkRemainingCount! : emailCount;

  // How many addresses share the sending turn. A single mailbox is one; an
  // outgoing group rotates through its members, so each address only comes
  // round again every N emails.
  const sendingAddressCount = React.useMemo(() => {
    if (typeof selectedSmtpUser === "string" && selectedSmtpUser.startsWith("group:")) {
      const groupId = selectedSmtpUser.slice("group:".length);
      const group = outgoingGroups.find((g) => String(g?.id) === groupId);
      return Math.max(1, (group?.members || []).length);
    }
    return 1;
  }, [selectedSmtpUser, outgoingGroups]);

  // Midpoint of the randomized min/max range — the gap one email waits on
  // average.
  const averageDelaySeconds = minDelay + (maxDelay - minDelay) / 2;

  // The same gap as one sending address experiences it.
  const averagePerAddressSeconds = averageDelaySeconds * sendingAddressCount;

  // The delay sits *between* emails, so N emails have N-1 gaps.
  const estimatedTotalSeconds =
    Math.max(0, pendingCount - 1) * averageDelaySeconds +
    (isRunning ? countdown ?? 0 : 0);

  const formatDuration = (totalSeconds: number) => {
    const secs = Math.round(totalSeconds);
    const hours = Math.floor(secs / 3600);
    const minutes = Math.floor((secs % 3600) / 60);
    if (hours > 0) return `${hours}h ${minutes}m`;
    if (minutes > 0) return `${minutes}m ${secs % 60}s`;
    return `${secs}s`;
  };

  // The three read-only delay figures share one look; only the label, the
  // tooltip and the number differ.
  const renderDelayReadout = (label: string, tooltip: string, seconds: number) => (
    <div style={{ flex: "1 1 92px", minWidth: 0 }}>
      <label style={{ display: "block", marginBottom: 4, fontSize: "14px", color: "#333", fontFamily: "inherit" }}>
        {label}
      </label>
      <div
        title={tooltip}
        style={{
          width: "100%",
          padding: "6px 8px",
          fontSize: 13,
          border: "1px solid #cccccc",
          borderRadius: "4px",
          background: "#f7f8f9",
          color: "#333",
          cursor: "help",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {formatDuration(seconds)}
      </div>
    </div>
  );

  // Calculate current filter value for display
  const getCurrentFilterValue = () => {
    if (kraftedNotSentEnabled === true) return "kraft-not-sent";
    if (notKraftedEnabled === true) return "not-krafted";
    if (enableIndexRange === true) return "restrict-contact";
    return selectedFilter;
  };

  const [panelTab, setPanelTab] = useState(() => {
    return localStorage.getItem('sendEmailPanelTab') || 'kraft';
  });
  const panelTabs = [
    { id: 'kraft', label: 'Kraft' },
    { id: 'send', label: 'Send' },
  ];

  const handleTabChange = (tabId: string) => {
    setPanelTab(tabId);
    localStorage.setItem('sendEmailPanelTab', tabId);
  };
// const formatLocalDateTime = (dateString: string | undefined | null): string => {
//   if (!dateString) return "N/A";
//   const dateObj = new Date(dateString);
//   if (isNaN(dateObj.getTime())) return "N/A";}

//   return dateObj.toLocaleString("en-GB", {
//     day: "2-digit",
//     month: "short",
//     year: "numeric",
//     hour: "numeric",
//     minute: "2-digit",
//     hour12: true,
//   }).replace(",", "");
// };
  return (
    <>

      {/* Tracks the width of the resizable left card instead of holding a
          fixed 320px floor, which used to overflow the card when dragged in. */}
      <div
        className="ke-workspace-controls w-[100%] min-w-0 flex flex-1 flex-col bg-[#ffffff] rounded-[10px] border border-[#cccccc] overflow-hidden shadow-[rgba(50,50,93,0.25)_0px_13px_27px_-5px,rgba(0,0,0,0.3)_0px_8px_16px_-8px]"
      >
        {/* Shared controls — apply to both Kraft and Send tabs */}
        {!actionsCollapsed && (
        <div className="px-[20px] pt-[8px] pb-[0px] flex flex-col w-[100%]">
          {/* Filter Dropdown — borderless to save vertical space */}
          <div
            className="form-group"
            style={{
              marginBottom: "12px",
            }}
          >
            <label style={{ display: "block", marginBottom: 6, fontSize: "14px", fontWeight: 600, fontFamily: "inherit" }}>
              Contact filter
            </label>
            <select
              className="form-control"
              value={getCurrentFilterValue()}
              onChange={(e) => {
                const selectedValue = e.target.value;
                setSelectedFilter(selectedValue);

                // Reset all filters first
                setEnableIndexRange(false);
                setNotKraftedEnabled?.(false);
                setKraftedNotSentEnabled?.(false);

                // Then set the appropriate filter
                if (selectedValue === "restrict-contact") {
                  setEnableIndexRange(true);
                } else if (selectedValue === "not-krafted") {
                  setNotKraftedEnabled?.(true);
                } else if (selectedValue === "kraft-not-sent") {
                  setKraftedNotSentEnabled?.(true);
                }

                // Reset current index when filter changes
                if (typeof window !== "undefined" && (window as any).resetCurrentIndex) {
                  (window as any).resetCurrentIndex();
                }

                if (onFilterChange) {
                  onFilterChange();
                }
              }}
              style={{ width: "100%", padding: "8px", fontSize: 14 }}
            >
              <option value="">All contacts</option>
              <option value="kraft-not-sent">Kraft not sent</option>
              <option value="not-krafted">Not krafted</option>
              <option value="restrict-contact">Restrict contacts</option>
            </select>
          </div>

          {/* Restrict Contacts (index range) */}
          {(selectedFilter === "restrict-contact" || enableIndexRange === true) && (
            <div
              className="form-group"
              style={{
                padding: "12px",
                border: "1px solid #cccccc",
                borderRadius: "8px",
                marginBottom: "12px",
                backgroundColor: "#fff",
              }}
            >
              <div style={{ display: "flex", gap: 12, alignItems: "flex-end" }}>
                <div style={{ width: "80px" }}>
                  <label style={{ display: "block", marginBottom: 4, fontSize: "14px", color: "#333", fontFamily: "inherit" }}>
                    From
                  </label>
                  <input
                    type="number"
                    className="form-control"
                    value={startIndex}
                    onChange={(e) => {
                      setStartIndex(e.target.value);
                      setShowValidationError(false);
                    }}
                    placeholder="From"
                    min="1"
                    max={combinedResponses.length}
                    style={{ width: "100%", padding: "6px 8px", fontSize: 13 }}
                  />
                </div>
                <div style={{ width: "80px" }}>
                  <label style={{ display: "block", marginBottom: 4, fontSize: "14px", color: "#333", fontFamily: "inherit" }}>
                    To
                  </label>
                  <input
                    type="number"
                    className="form-control"
                    value={endIndex}
                    onChange={(e) => {
                      setEndIndex(e.target.value);
                      setShowValidationError(false);
                    }}
                    placeholder="To"
                    min={startIndex || "1"}
                    max={combinedResponses.length}
                    disabled={!startIndex}
                    style={{ width: "100%", padding: "6px 8px", fontSize: 13 }}
                  />
                </div>
              </div>
              {showValidationError && indexRangeError && (
                <div className="mt-[8px] text-red-600 text-[12px]">
                  {indexRangeError}
                </div>
              )}
            </div>
          )}

          {/* Include email trail */}
          {!isDemoAccount && (
            <div
              className="form-group"
              style={{
                padding: "12px",
                border: "1px solid #cccccc",
                borderRadius: "8px",
                backgroundColor: "#fff",
                marginBottom: "12px",
              }}
            >
              <EmailOptionSwitch
                label="Include email trail"
                checked={followupEnabled ?? false}
                onChange={setFollowupEnabled}
              />
            </div>
          )}

          {/* Krafted & Emailed dates are now shown at the end of the subject
              row in the Output panel (see Output.tsx). */}
        </div>
        )}

        {!actionsCollapsed && (
          <section className="mb-1 w-full" aria-labelledby="campaign-actions-heading">
            <h3 id="campaign-actions-heading" className="mb-1.5 text-[13px] font-semibold text-[#18251d]">
              Campaign actions
            </h3>
            <div className="flex border-b border-[#d1d5db]" role="tablist" aria-labelledby="campaign-actions-heading">
              {panelTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={panelTab === tab.id}
                  onClick={() => handleTabChange(tab.id)}
                  className={`min-h-[34px] flex-1 border-b-2 px-2 text-center text-[13px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18251d] ${
                    panelTab === tab.id ? "border-[#3f9f42] text-[#3f9f42]" : "border-transparent text-[#18251d] hover:text-[#3f9f42]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* CONTENT */}
        {!actionsCollapsed && panelTab === "kraft" && (
  <div className="px-[20px] pt-[6px] pb-[20px] flex flex-col w-[100%] h-[100%]">

    {/* Overwrite + Start in one compact row */}
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "12px",
        padding: "12px",
        border: "1px solid #cccccc",
        borderRadius: "8px",
        backgroundColor: "#fff",
      }}
    >
      <EmailOptionSwitch
        label="Overwrite existing emails"
        checked={overwriteDatabase ?? false}
        onChange={setOverwriteDatabase}
      />

      {isResetEnabled ? (
        <button
          type="button"
          className="btn-default flex-shrink-0"
          onClick={() => {
            if (enableIndexRange) {
              try {
                parseContactRange(startIndex, endIndex, combinedResponses.length);
              } catch (error) {
                setIndexRangeError((error as Error).message);
                setShowValidationError(true);
                return;
              }
            }

            setIndexRangeError("");
            setShowValidationError(false);

            onStart();
          }}
        >
          Start
        </button>
      ) : (
        <button
          type="button"
          className="btn-default flex-shrink-0"
          onClick={onStop}   // or separate stop handler if you have one
        >
          Stop
        </button>
      )}
    </div>
  </div>
)}
        {!actionsCollapsed && panelTab === "send" && (
          <div className="px-[20px] pt-[6px] pb-[20px] flex items-start flex-col w-[100%] h-[100%]">

            <>
              {/* <div
                style={{
                  background: "#d9fdd3",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <h3 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>
                  Send emails
                </h3>
                <button
                  onClick={onClose}
                  style={{
                    border: "none",
                    background: "transparent",
                    fontSize: 22,
                    cursor: "pointer",
                  }}
                >
                  ✕
                </button>
              </div> */}

              {/* BODY */}
              <div className="flex flex-col w-[100%]">
                {/* ROW 1: From and BCC panel */}
                <div className="flex flex-col" >
                  {/* From */}
                  <div className="form-group" style={{ marginBottom: 12 }}>
                    <label style={{ display: "block", marginBottom: 6, fontSize: "14px", fontWeight: 600, fontFamily: "inherit" }}>
                      From
                    </label>
                    <select
                      className="form-control"
                      value={selectedSmtpUser}
                      onChange={(e) => setSelectedSmtpUser(e.target.value)}
                      style={{ width: "100%", padding: "8px", fontSize: 14 }}
                    >
                      <option value="">Sender</option>
                      <optgroup label="Mailboxes">
                        {smtpUsers
                          .filter(user => user && user.email)
                          .sort((a, b) => a.email.localeCompare(b.email, undefined, { sensitivity: 'base' }))
                          .map((user) => (
                          <option key={user.id} value={user.id}>
                            {user.email}
                          </option>
                        ))}
                      </optgroup>
                      {outgoingGroups.length > 0 && (
                        <optgroup label="Outgoing groups">
                          {[...outgoingGroups]
                            .sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base" }))
                            .map((group) => (
                              <option key={`group-${group.id}`} value={`group:${group.id}`}>
                                {group.name} ({(group.members || []).length} mailboxes)
                              </option>
                            ))}
                        </optgroup>
                      )}
                    </select>
                  </div>

                  {/* BCC */}
                  <div className="form-group">
                    <label style={{ display: "block", marginBottom: 6, fontSize: "14px", fontWeight: 600, fontFamily: "inherit" }}>
                      BCC
                    </label>
                    <select
                      className="form-control"
                      value={bccSelectMode === "other" ? "Other" : emailFormData.BccEmail}
                      onChange={(e) => {
                        const selected = e.target.value;
                        if (selected === "Other") {
                          setBccSelectMode("other");
                          setEmailFormData({ ...emailFormData, BccEmail: "" });
                          localStorage.setItem("lastBCCOtherMode", "true");
                        } else {
                          setBccSelectMode("dropdown");
                          setEmailFormData({ ...emailFormData, BccEmail: selected });
                          localStorage.setItem("lastBCCOtherMode", "false");
                          localStorage.setItem("lastBCC", selected);
                        }
                      }}
                      style={{ width: "100%", padding: "8px", fontSize: 14 }}
                    >
                      <option value="">BCC email</option>
                      {bccOptions
                        .filter(option => option && option.bccEmailAddress)
                        .sort((a, b) => a.bccEmailAddress.localeCompare(b.bccEmailAddress, undefined, { sensitivity: 'base' }))
                        .map((option) => (
                        <option key={option.id} value={option.bccEmailAddress}>
                          {option.bccEmailAddress}
                        </option>
                      ))}
                      <option value="Other">Other</option>
                    </select>
                    {bccSelectMode === "other" && (
                      <input
                        type="email"
                        placeholder="Type BCC email"
                        value={emailFormData.BccEmail}
                        onChange={(e) => {
                          setEmailFormData({ ...emailFormData, BccEmail: e.target.value });
                          localStorage.setItem("lastBCC", e.target.value);
                        }}
                        style={{ width: "100%", padding: "8px", fontSize: 14, marginTop: 8 }}
                      />
                    )}
                  </div>
                </div>

                {/* ROW 3: Delay panel */}
                <div
                   className="form-group"
                  style={{
                    padding: "12px",
                    border: "1px solid #cccccc",
                    borderRadius: "8px",
                    marginBottom:"12px",
                    backgroundColor: "#fff",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center" }}>
                    <input
                      type="checkbox"
                      id="enableDelay"
                      checked={enableDelay}
                      onChange={(e) => setEnableDelay(e.target.checked)}
                      style={{ marginRight: 8, cursor: "pointer" }}
                      className="!w-[auto]"
                    />
                    <label htmlFor="enableDelay" style={{ fontSize: "14px", fontWeight: 600, marginBottom:0, cursor: "pointer", fontFamily: "inherit" }}>
                      Delay (seconds)
                    </label>
                  </div>
                  {enableDelay && (
                    <div style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }} className="mt-[15px]">
                      <div style={{ width: "80px" }}>
                        <label style={{ display: "block", marginBottom: 4, fontSize: "14px", color: "#333", fontFamily: "inherit" }}>
                          Min
                        </label>
                        <select
                          className="form-control !min-w-[auto]"
                          value={minDelay}
                          onChange={(e) => setMinDelay(Number(e.target.value))}
                          style={{ width: "100%", padding: "6px 8px", fontSize: 13 }}
                        >
                          {DELAY_OPTIONS.map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div style={{ width: "80px" }}>
                        <label style={{ display: "block", marginBottom: 4, fontSize: "14px", color: "#333", fontFamily: "inherit" }}>
                          Max
                        </label>
                        <select
                          className="form-control !min-w-[auto]"
                          value={maxDelay}
                          onChange={(e) => setMaxDelay(Number(e.target.value))}
                          style={{ width: "100%", padding: "6px 8px", fontSize: 13 }}
                        >
                          {DELAY_OPTIONS.filter((v) => v >= minDelay).map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </div>
                      {renderDelayReadout(
                        "Av. time",
                        "The average time to send each email.",
                        averageDelaySeconds,
                      )}
                      {renderDelayReadout(
                        "Av. time each",
                        "The average time to send each email for each sending email address.",
                        averagePerAddressSeconds,
                      )}
                      {renderDelayReadout(
                        "Est. duration",
                        "The estimated time it will take to complete sending with the selected 'delay' settings.",
                        estimatedTotalSeconds,
                      )}
                    </div>
                  )}
                </div>

                {/* Countdown */}
                {isBulkSending && countdown !== null && (
                  <div
                    style={{
                      marginTop: 10,
                      padding: "8px 12px",
                      background: "#f0fdf4",
                      borderRadius: 8,
                      fontSize: 14,
                      color: "#3f9f42",
                      fontWeight: 500,
                      textAlign: "center",
                      whiteSpace: "nowrap",
                      minWidth: "fit-content",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "4px",
                    }}
                  >
                    <span>⏳</span>
                    <span>Next email will be sent in {countdown} seconds</span>
                  </div>
                )}
              </div>

              {/* FOOTER - ROW 5: Buttons */}
              <div className="mt-[12px] flex gap-[10px] w-[100%] sticky bottom-0 bg-white z-10"
              >
                <button
                  type="button"
                  className="btn-default flex-1"
                  onClick={onSendSingle}
                  disabled={(() => {
                    const contact = combinedResponses[currentIndex];
                    if (!contact || sendingEmail || sessionStorage.getItem("isDemoAccount") === "true") {
                      return true;
                    }
                    if (followupEnabled) {
                      const emailedDate = contact.emailsentdate;
                      const kraftedDate = contact.lastemailupdateddate;
                      if (emailedDate && kraftedDate) {
                        const emailedTime = new Date(emailedDate).getTime();
                        const kraftedTime = new Date(kraftedDate).getTime();
                        if (emailedTime > kraftedTime) return true;
                      }
                    }
                    return false;
                  })()}
                >
                  {!sendingEmail && emailMessage === "" && "Send"}
                  {sendingEmail && "Sending..."}
                  {!sendingEmail && emailMessage && "Sent"}
                </button>

                <button
                  type="button"
                  className="btn-default flex-1"
                  onClick={() => {
                    if (enableIndexRange && startIndex && endIndex) {
                      const fromValue = parseInt(startIndex);
                      const toValue = parseInt(endIndex);

                      if (toValue > combinedResponses.length) {
                        setIndexRangeError(`Maximum contact count is ${combinedResponses.length}`);
                        setShowValidationError(true);
                        return;
                      } else if (toValue <= fromValue) {
                        setIndexRangeError("To must be greater than From");
                        setShowValidationError(true);
                        return;
                      }
                    }

                    setIndexRangeError("");
                    setShowValidationError(false);
                    onSendAll();
                  }}
                  disabled={(() => {
                    if (sessionStorage.getItem("isDemoAccount") === "true") return true;
                    if (followupEnabled) {
                      const canSendAny = combinedResponses.some((contact) => {
                        const emailedDate = contact.emailsentdate;
                        const kraftedDate = contact.lastemailupdateddate;
                        if (!kraftedDate) return false;
                        if (!emailedDate) return true;
                        const emailedTime = new Date(emailedDate).getTime();
                        const kraftedTime = new Date(kraftedDate).getTime();
                        return kraftedTime > emailedTime;
                      });
                      return !canSendAny;
                    }
                    return false;
                  })()}
                >
                  {isBulkSending ? "Stop" : "Send all"}
                </button>
              </div>
            </>

          </div>
        )}

      </div>
    </>
  );
};

export default SendEmailPanel;
