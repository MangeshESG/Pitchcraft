import React, { useEffect, useState } from "react";
import { Copy, ExternalLink, Eye, EyeOff, Pencil, RefreshCw } from "lucide-react";
import API_BASE_URL from "../../config";
import { getAsSuperAdmin, SuperAdminError } from "../../utils/superAdminRequest";

type Supplier = {
  slug: string;
  name: string;
  loginUrl: string;
  usageUrl: string;
  portalUsername: string | null;
  hasApiKey: boolean;
  hasPortalPassword: boolean;
  updatedAt: string;
  supportsBalanceApi: boolean;
  cachedBalance: string | null;
  balanceStatus: string;
  lastCheckedAt: string | null;
};
type Form = {
  loginUrl: string;
  usageUrl: string;
  portalUsername: string;
  apiKey: string;
  portalPassword: string;
};

const request = async (path: string, method: string, body?: unknown) => {
  const token = sessionStorage.getItem("token");
  if (!token) throw new Error("Your session has expired. Sign in again.");
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new SuperAdminError(json.message || "Request failed.", response.status);
  return json;
};

const statusLabel = (supplier: Supplier) => {
  if (!supplier.supportsBalanceApi) return "Manual check";
  if (!supplier.lastCheckedAt) return "Not checked yet";
  if (supplier.balanceStatus === "auth_error") return "Auth error";
  if (supplier.balanceStatus === "config_error") return "Configuration error";
  if (supplier.balanceStatus === "low") return "Low balance";
  if (supplier.balanceStatus === "ok") return "Active";
  return "Check failed";
};

const statusClass = (supplier: Supplier) => {
  if (!supplier.supportsBalanceApi || !supplier.lastCheckedAt) return "bg-slate-100 text-slate-600";
  if (supplier.balanceStatus === "ok") return "bg-green-50 text-green-700";
  if (supplier.balanceStatus === "low") return "bg-amber-50 text-amber-700";
  return "bg-red-50 text-red-700";
};

const checkedTime = (value: string | null) => {
  if (!value) return "Not checked yet";
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return "Not checked yet";
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} hr ago`;
  return new Date(value).toLocaleString();
};

const AdminSupplierSettings: React.FC = () => {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [refreshing, setRefreshing] = useState<Record<string, boolean>>({});
  const [refreshErrors, setRefreshErrors] = useState<Record<string, string>>({});

  const load = async () => {
    setLoading(true);
    try {
      setSuppliers(await getAsSuperAdmin<Supplier[]>("/api/admin/suppliers", "Could not load suppliers."));
      setError("");
    } catch (e: any) {
      setError(e.message || "Could not load suppliers.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const refreshBalance = async (supplier: Supplier) => {
    setRefreshing((current) => ({ ...current, [supplier.slug]: true }));
    setRefreshErrors((current) => ({ ...current, [supplier.slug]: "" }));
    try {
      const result = await request(`/api/admin/suppliers/${supplier.slug}/refresh-balance`, "POST");
      setSuppliers((current) => current.map((item) => item.slug === supplier.slug
        ? { ...item, cachedBalance: result.cachedBalance, balanceStatus: result.balanceStatus, lastCheckedAt: result.lastCheckedAt }
        : item));
    } catch (e: any) {
      setRefreshErrors((current) => ({ ...current, [supplier.slug]: e.message || "Could not refresh balance." }));
    } finally {
      setRefreshing((current) => ({ ...current, [supplier.slug]: false }));
    }
  };

  const openEdit = (supplier: Supplier) => {
    setEditing(supplier);
    setForm({
      loginUrl: supplier.loginUrl,
      usageUrl: supplier.usageUrl,
      portalUsername: supplier.portalUsername || "",
      apiKey: "",
      portalPassword: "",
    });
    setRevealed({});
  };

  const save = async () => {
    if (!editing || !form) return;
    setSaving(true);
    setError("");
    try {
      await request(`/api/admin/suppliers/${editing.slug}`, "PUT", {
        loginUrl: form.loginUrl,
        usageUrl: form.usageUrl,
        portalUsername: form.portalUsername,
        ...(form.apiKey ? { apiKey: form.apiKey } : {}),
        ...(form.portalPassword ? { portalPassword: form.portalPassword } : {}),
      });
      setEditing(null);
      setForm(null);
      await load();
    } catch (e: any) {
      setError(e.message || "Could not save supplier.");
    } finally {
      setSaving(false);
    }
  };

  const toggleReveal = async (supplier: Supplier, field: "api-key" | "portal-password") => {
    const key = `${supplier.slug}:${field}`;
    if (revealed[key]) {
      setRevealed((current) => { const next = { ...current }; delete next[key]; return next; });
      return;
    }
    try {
      const result = await request(`/api/admin/suppliers/${supplier.slug}/reveal/${field}`, "POST");
      setRevealed((current) => ({ ...current, [key]: result.value }));
    } catch (e: any) {
      setError(e.message || "Could not reveal credential.");
    }
  };

  const copyCredential = async (supplier: Supplier, field: "api-key" | "portal-password") => {
    try {
      const result = await request(`/api/admin/suppliers/${supplier.slug}/reveal/${field}`, "POST");
      await navigator.clipboard.writeText(result.value);
    } catch (e: any) {
      setError(e.message || "Could not copy credential.");
    }
  };

  return (
    <div className="max-w-5xl">
      <h2 className="text-lg font-semibold text-slate-900">API & suppliers</h2>
      <p className="mt-1 text-sm text-slate-500">See live supplier balances or open billing pages. Credentials are visible only to authorised admins.</p>
      {error && <p role="alert" className="mt-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {loading ? <p className="mt-6 text-sm text-slate-500">Loading suppliers…</p> : (
        <div className="mt-5 space-y-4">
          {suppliers.map((supplier) => (
            <section key={supplier.slug} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="font-semibold text-slate-900">{supplier.name}</h3>
                  <span className={`mt-1 inline-block rounded-full px-2 py-1 text-xs ${statusClass(supplier)}`}>{statusLabel(supplier)}</span>
                </div>
                <button type="button" onClick={() => openEdit(supplier)} className="flex items-center gap-1 rounded border border-slate-300 px-3 py-1.5 text-sm"><Pencil size={14} /> Edit</button>
              </div>
              {supplier.supportsBalanceApi && (
                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-slate-50 px-4 py-3">
                  <div>
                    <div className="text-xs text-slate-500">{supplier.balanceStatus === "ok" ? "Available balance" : "Last known balance"}</div>
                    <div className="font-semibold text-slate-900">{supplier.cachedBalance || "—"}</div>
                    <div className="text-xs text-slate-500">Checked {checkedTime(supplier.lastCheckedAt)}</div>
                  </div>
                  <button type="button" disabled={!!refreshing[supplier.slug]}
                    onClick={() => void refreshBalance(supplier)}
                    className="ml-auto flex items-center gap-1 rounded border border-green-600 px-3 py-1.5 text-sm text-green-700 disabled:opacity-50">
                    <RefreshCw size={14} className={refreshing[supplier.slug] ? "animate-spin" : ""} />
                    {refreshing[supplier.slug] ? "Refreshing…" : "Refresh"}
                  </button>
                  {refreshErrors[supplier.slug] && <p role="alert" className="w-full text-xs text-red-700">{refreshErrors[supplier.slug]}</p>}
                </div>
              )}
              <div className="mt-4 flex flex-wrap gap-3">
                <a href={supplier.usageUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 rounded border border-green-600 px-3 py-1.5 text-sm text-green-700">Check usage <ExternalLink size={14} /></a>
                <a href={supplier.loginUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 rounded border border-slate-300 px-3 py-1.5 text-sm">Open login <ExternalLink size={14} /></a>
              </div>
              <div className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
                <div><span className="text-slate-500">Portal username</span><div className="flex items-center gap-2"><span className="break-all">{supplier.portalUsername || "Not set"}</span>{supplier.portalUsername && <button type="button" aria-label="Copy portal username" onClick={() => void navigator.clipboard.writeText(supplier.portalUsername!)}><Copy size={15} /></button>}</div></div>
                {(["api-key", "portal-password"] as const).map((field) => {
                  const exists = field === "api-key" ? supplier.hasApiKey : supplier.hasPortalPassword;
                  const value = revealed[`${supplier.slug}:${field}`];
                  return <div key={field}>
                    <span className="text-slate-500">{field === "api-key" ? "API key" : "Portal password"}</span>
                    <div className="flex items-center gap-2"><span className="max-w-44 truncate">{exists ? (value || "••••••••") : "Not set"}</span>
                      {exists && <button type="button" aria-label={value ? "Hide credential" : "Reveal credential"} onClick={() => void toggleReveal(supplier, field)}>{value ? <EyeOff size={15} /> : <Eye size={15} />}</button>}
                      {exists && <button type="button" aria-label="Copy credential" onClick={() => void copyCredential(supplier, field)}><Copy size={15} /></button>}
                    </div>
                  </div>;
                })}
              </div>
            </section>
          ))}
        </div>
      )}
      {editing && form && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={`Edit ${editing.name}`}>
        <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
          <h3 className="text-lg font-semibold">Edit {editing.name}</h3>
          <div className="mt-4 space-y-3">
            {([
              ["loginUrl", "Login URL"], ["usageUrl", "Usage URL"],
              ["portalUsername", "Portal username"], ["apiKey", "New API key"],
              ["portalPassword", "New portal password"],
            ] as [keyof Form, string][]).map(([key, label]) => <label key={key} className="block text-sm font-medium">
              {label}
              <input type={key === "portalPassword" || key === "apiKey" ? "password" : "text"} value={form[key]}
                onChange={(event) => setForm({ ...form, [key]: event.target.value })}
                placeholder={key === "apiKey" || key === "portalPassword" ? "Leave blank to keep existing value" : undefined}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 font-normal" />
            </label>)}
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => { setEditing(null); setForm(null); }} className="rounded border border-slate-300 px-4 py-2">Cancel</button>
            <button type="button" disabled={saving} onClick={() => void save()} className="rounded bg-green-700 px-4 py-2 text-white disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>
          </div>
        </div>
      </div>}
    </div>
  );
};

export default AdminSupplierSettings;
