import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Bell, Mail, X } from "lucide-react";
import API_BASE_URL from "../../config";
import "./UnsubscribeNotifications.css";

interface NotificationItem {
  id: number;
  contactId: number | null;
  contactName: string | null;
  email: string;
  source: "UnsubscribeByToken" | "OneClick" | "WebsiteContact" | "WebsiteContactRepeat" | "BounceBack" | "AutoReply";
  createdAt: string;
  isRead: boolean;
}

interface NotificationPage {
  items: NotificationItem[];
  unreadCount: number;
  hasMore: boolean;
  nextCursor: number | null;
}

interface NotificationPreference {
  sourceKey: string;
  isEnabled: boolean;
  voiceAlertEnabled: boolean;
}

const alertKey = (source: NotificationItem["source"]) =>
  source === "UnsubscribeByToken" || source === "OneClick" ? "Unsubscribes" : source;

const playAlert = (context: AudioContext | null) => {
  if (context?.state !== "running") return;
  try {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.08, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.25);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.25);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
  } catch { /* Browsers may block sound until the user interacts with the page. */ }
};

const mergeItems = (existing: NotificationItem[], incoming: NotificationItem[]) => {
  const byId = new Map(existing.map(item => [item.id, item]));
  incoming.forEach(item => byId.set(item.id, item));
  return Array.from(byId.values()).sort((a, b) => b.id - a.id);
};

const notificationText = (source: NotificationItem["source"]) =>
  source === "WebsiteContact" ? "was added from the website."
    : source === "WebsiteContactRepeat" ? "sent another enquiry from the website."
    : source === "BounceBack" ? "had an email bounce back."
    : source === "AutoReply" ? "sent an auto reply."
    : "unsubscribed.";

const notificationTime = (value: string) => {
  const utcValue = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value}Z`;
  const date = new Date(utcValue);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
};

const UnsubscribeNotifications: React.FC<{ clientId?: string; token: string | null }> = ({ clientId, token }) => {
  const [open, setOpen] = useState(false);
  const [feed, setFeed] = useState<{ items: NotificationItem[]; hasMore: boolean; cursor: number | null }>({ items: [], hasMore: false, cursor: null });
  const { items, hasMore, cursor } = feed;
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadEmailCount, setUnreadEmailCount] = useState<number | null>(null);
  const [emailCountError, setEmailCountError] = useState(false);
  const [preferences, setPreferences] = useState<NotificationPreference[]>([]);
  const preferencesRef = useRef<NotificationPreference[]>([]);
  const seenNotificationId = useRef<number | null>(null);
  const previousEmailCount = useRef<number | null>(null);
  const alertAudio = useRef<AudioContext | null>(null);

  useEffect(() => {
    const enableAudio = () => {
      try {
        const context = alertAudio.current ?? (alertAudio.current = new AudioContext());
        if (context.state !== "running") void context.resume().catch(() => {});
      } catch {
        // The browser can disable Web Audio.
      }
    };
    window.addEventListener("click", enableAudio, true);
    window.addEventListener("keydown", enableAudio, true);
    return () => {
      window.removeEventListener("click", enableAudio, true);
      window.removeEventListener("keydown", enableAudio, true);
      const context = alertAudio.current;
      alertAudio.current = null;
      if (context && context.state !== "closed") void context.close().catch(() => {});
    };
  }, []);
  const emailEnabled = preferences.find(item => item.sourceKey === "UnreadEmails")?.isEnabled !== false;
  const totalUnread = unreadCount + (emailEnabled ? unreadEmailCount ?? 0 : 0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingRead, setMarkingRead] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const wrapper = useRef<HTMLDivElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  const abort = useRef<AbortController | null>(null);
  const base = `${API_BASE_URL}/api/Notification?clientId=${encodeURIComponent(clientId || "")}`;

  useEffect(() => {
    if (!clientId) return;
    const controller = new AbortController();
    const loadSettings = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/Notification/settings?clientId=${encodeURIComponent(clientId)}`, { signal: controller.signal });
        if (!response.ok) return;
        const data: NotificationPreference[] = await response.json();
        preferencesRef.current = data;
        setPreferences(data);
        setRefresh(value => value + 1);
      } catch { /* Keep notifications available if preferences cannot load. */ }
    };
    const onChanged = (event: Event) => {
      if ((event as CustomEvent<string>).detail === clientId) void loadSettings();
    };
    void loadSettings();
    const timer = window.setInterval(loadSettings, 30000);
    window.addEventListener("notification-settings-changed", onChanged);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener("notification-settings-changed", onChanged); };
  }, [clientId]);

  const request = async (url: string, signal: AbortSignal, init?: RequestInit, authenticated = false) => {
    const response = await fetch(url, { ...init, signal, headers: {
      ...(authenticated && token ? { Authorization: `Bearer ${token}` } : {}), Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    } });
    if (!response.ok) throw new Error("Could not load notifications. Please try again.");
    return response;
  };

  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    setLoadingMore(false);
    setMarkingRead(false);
    let pending = false;
    const load = async () => {
      if (!clientId || pending) {
        if (!clientId) setLoading(false);
        return;
      }
      pending = true;
      try {
        const response = await request(base, controller.signal);
        const page: NotificationPage = await response.json();
        if (controller.signal.aborted) return;
        const newestId = page.items[0]?.id ?? 0;
        if (seenNotificationId.current !== null && newestId > seenNotificationId.current &&
          page.items.some(item => item.id > seenNotificationId.current! && preferencesRef.current.find(p => p.sourceKey === alertKey(item.source))?.voiceAlertEnabled)) {
          playAlert(alertAudio.current);
        }
        seenNotificationId.current = Math.max(seenNotificationId.current ?? 0, newestId);
        setFeed({ items: page.items.filter(item => item.isRead === false), hasMore: page.hasMore, cursor: page.nextCursor });
        setUnreadCount(page.unreadCount);
        setError("");
      } catch {
        if (!controller.signal.aborted) setError("Could not load notifications. Please try again.");
      } finally {
        pending = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(load, 30000);
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", load);
    };
    // The header keys this component by account and token to isolate account state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, token, refresh]);

  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    const loadUnreadEmails = async () => {
      if (!clientId || !token || pending) return;
      pending = true;
      try {
        const response = await request(`${API_BASE_URL}/api/Inbox/unread-count?clientId=${encodeURIComponent(clientId)}`, controller.signal, undefined, true);
        const data = await response.json();
        const count = data.grandTotalUnreadCount;
        if (!Number.isSafeInteger(count) || count < 0) throw new Error("Invalid unread count");
        if (!controller.signal.aborted) {
          if (previousEmailCount.current !== null && count > previousEmailCount.current &&
            preferencesRef.current.find(item => item.sourceKey === "UnreadEmails")?.voiceAlertEnabled &&
            preferencesRef.current.find(item => item.sourceKey === "UnreadEmails")?.isEnabled !== false) playAlert(alertAudio.current);
          previousEmailCount.current = count;
          setUnreadEmailCount(count);
          setEmailCountError(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setUnreadEmailCount(null);
          setEmailCountError(true);
        }
      } finally { pending = false; }
    };
    void loadUnreadEmails();
    const timer = window.setInterval(loadUnreadEmails, 30000);
    window.addEventListener("focus", loadUnreadEmails);
    document.addEventListener("visibilitychange", loadUnreadEmails);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", loadUnreadEmails);
      document.removeEventListener("visibilitychange", loadUnreadEmails);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, token, refresh]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); bell.current?.focus(); }
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const loadMore = async () => {
    const signal = abort.current?.signal;
    if (!signal || !cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const response = await request(`${base}&beforeId=${cursor}`, signal);
      const page: NotificationPage = await response.json();
      if (signal.aborted) return;
      setFeed(previous => previous.cursor !== cursor ? previous : {
        items: mergeItems(previous.items, page.items.filter(item => item.isRead === false)), hasMore: page.hasMore, cursor: page.nextCursor,
      });
      setUnreadCount(page.unreadCount);
      setError("");
    } catch {
      if (!signal.aborted) setError("Could not load more notifications. Please try again.");
    } finally {
      if (!signal.aborted) setLoadingMore(false);
    }
  };

  const markAllRead = async () => {
    const signal = abort.current?.signal;
    if (!signal || !clientId || !token || markingRead) return;
    setMarkingRead(true);
    try {
      await request(base.replace("?", "/read?"), signal, {
        method: "POST",
      }, true);
      if (signal.aborted) return;
      abort.current?.abort();
      setFeed({ items: [], hasMore: false, cursor: null });
      setUnreadCount(0);
      setError("");
      setRefresh(value => value + 1);
    } catch {
      if (!signal.aborted) setError("Could not mark notifications as read. Please try again.");
    } finally {
      setMarkingRead(false);
    }
  };

  return <div className="unsubscribe-notifications" ref={wrapper}>
    <button type="button" className="unsubscribe-notifications__bell" ref={bell}
      aria-label={`Notifications${totalUnread ? `, ${totalUnread} unread` : ""}`}
      title="Notifications" aria-expanded={open} aria-controls="unsubscribe-notifications-panel"
      onClick={() => { setOpen(value => !value); if (!open) setRefresh(value => value + 1); }}>
      <Bell size={21} aria-hidden="true" />
      {totalUnread > 0 && <span className="unsubscribe-notifications__badge" aria-hidden="true">{totalUnread > 99 ? "99+" : totalUnread}</span>}
    </button>
    {open && <section id="unsubscribe-notifications-panel" className="unsubscribe-notifications__panel" aria-label="Notifications">
      <div className="unsubscribe-notifications__heading"><h2>Notifications</h2>
        <button type="button" aria-label="Close notifications" onClick={() => { setOpen(false); bell.current?.focus(); }}><X size={18} /></button>
      </div>
      {emailEnabled && <Link className="unsubscribe-notifications__emails" to="/main?tab=Mail&mailSubTab=Inbox" onClick={() => setOpen(false)}>
        <Mail size={19} aria-hidden="true" /><span>Unread emails</span>
        <strong>{unreadEmailCount !== null ? unreadEmailCount.toLocaleString() : emailCountError ? "Unavailable" : "Loading…"}</strong>
      </Link>}
      {unreadCount > 0 && <div className="unsubscribe-notifications__toolbar"><span>Activity</span>
        {token && <button type="button" disabled={markingRead} onClick={markAllRead}>{markingRead ? "Saving…" : "Mark all as read"}</button>}
      </div>}
      {error && <div className="unsubscribe-notifications__status" role="alert">{error} <button type="button" onClick={() => setRefresh(value => value + 1)}>Retry</button></div>}
      {loading && <p className="unsubscribe-notifications__status">Loading notifications…</p>}
      <ul className="unsubscribe-notifications__list">{items.map(item => <li key={item.id} className={item.isRead ? "" : "is-unread"}>
        <span className="unsubscribe-notifications__dot" aria-label={item.isRead ? "Read" : "Unread"} />
        <div><p>{item.source === "BounceBack" || item.source === "AutoReply"
          ? <Link className="unsubscribe-notifications__contact" to={`/main?tab=Mail&mailSubTab=Dashboard&mailDashboardTab=Details&mailDateRange=all&mailActivity=${item.source === "BounceBack" ? "bounce" : "autoReply"}`} onClick={() => setOpen(false)}>{item.contactName || item.email}</Link>
          : item.contactId
          ? <Link className="unsubscribe-notifications__contact" to={`/contact-details/${item.contactId}?clientId=${clientId}`} onClick={() => setOpen(false)}>{item.contactName || item.email}</Link>
          : <strong>{item.contactName || item.email}</strong>} {notificationText(item.source)}</p>
          {item.contactName && <span className="unsubscribe-notifications__email">{item.email}</span>}
          <time dateTime={item.createdAt}>{notificationTime(item.createdAt)}</time>
        </div>
      </li>)}</ul>
      {hasMore && <button type="button" className="unsubscribe-notifications__more" disabled={loadingMore} onClick={loadMore}>{loadingMore ? "Loading…" : "Load more"}</button>}
    </section>}
  </div>;
};

export default UnsubscribeNotifications;
