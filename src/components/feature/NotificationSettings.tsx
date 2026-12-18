import React, { useEffect, useState } from "react";
import API_BASE_URL from "../../config";

type Preference = { sourceKey: string; label: string; isEnabled: boolean; voiceAlertEnabled: boolean };
const sourceOrder = ["WebsiteContact", "WebsiteContactRepeat", "UnreadEmails", "Unsubscribes", "BounceBack", "AutoReply"];

const NotificationSettings: React.FC<{ selectedClient: string }> = ({ selectedClient }) => {
  const [rows, setRows] = useState<Preference[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    fetch(`${API_BASE_URL}/api/Notification/settings?clientId=${encodeURIComponent(selectedClient)}`, { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error(); return response.json(); })
      .then((data: Preference[]) => setRows([...data].sort((a, b) => sourceOrder.indexOf(a.sourceKey) - sourceOrder.indexOf(b.sourceKey))))
      .catch(() => { if (!controller.signal.aborted) setError("Could not load notification settings."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [selectedClient]);

  const update = async (row: Preference, field: "isEnabled" | "voiceAlertEnabled") => {
    const next = { ...row, [field]: !row[field] };
    setSaving(row.sourceKey);
    setError("");
    try {
      const response = await fetch(`${API_BASE_URL}/api/Notification/settings?clientId=${encodeURIComponent(selectedClient)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionStorage.getItem("token") || ""}` },
        body: JSON.stringify(next),
      });
      if (!response.ok) throw new Error();
      setRows(previous => previous.map(item => item.sourceKey === row.sourceKey ? next : item));
      window.dispatchEvent(new CustomEvent("notification-settings-changed", { detail: selectedClient }));
    } catch { setError("Could not save notification settings."); }
    finally { setSaving(null); }
  };

  return <section className="max-w-3xl rounded-xl border border-gray-200 bg-white p-5">
    <h2 className="text-lg font-semibold text-gray-900">Notifications</h2>
    <p className="mt-1 text-sm text-gray-500">Choose which alerts appear in the header and which play a sound when new activity arrives.</p>
    {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
    {loading ? <p className="mt-5 text-sm text-gray-500">Loading settings…</p> : <table className="mt-5 w-full text-left text-sm">
      <thead><tr className="border-b text-gray-600"><th className="py-3">Activity</th><th className="py-3 text-center">Notification</th><th className="py-3 text-center">Voice alert</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.sourceKey} className="border-b last:border-b-0">
        <td className="py-4 font-medium text-gray-800">{row.label}</td>
        {(["isEnabled", "voiceAlertEnabled"] as const).map(field => <td key={field} className="py-4 text-center">
          <button type="button" role="switch" aria-label={`${row.label} ${field === "isEnabled" ? "notification" : "voice alert"}`} aria-checked={row[field]}
            disabled={saving === row.sourceKey} onClick={() => update(row, field)}
            className={`relative inline-block h-6 w-11 rounded-full transition-colors ${row[field] ? "bg-green-600" : "bg-gray-300"}`}>
            <span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow transition-all ${row[field] ? "left-6" : "left-1"}`} />
          </button>
        </td>)}</tr>)}</tbody>
    </table>}
  </section>;
};

export default NotificationSettings;
