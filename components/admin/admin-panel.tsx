"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { GlobalControls } from "@/components/admin/global-controls";
import { UserControls } from "@/components/admin/user-controls";
import { LoadingState } from "@/components/ui/loading-state";
import { useRequireAuth } from "@/components/ui/use-auth";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type {
  AuditListData,
  LogListData,
  OverviewData,
  UsageTotals,
  UserDetailData,
  UserListData,
  UserRow,
} from "@/lib/admin/types";

type Tab = "overview" | "users" | "logs" | "audit";
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "users", label: "Users" },
  { id: "logs", label: "Logs" },
  { id: "audit", label: "Audit" },
];

function useAdminData<T>(path: string | null) {
  const [version, setVersion] = useState(0);
  const key = path === null ? null : `${path}#${version}`;
  const [result, setResult] = useState<{
    key: string;
    data: T | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (!path || key === null) return;
    let active = true;
    apiFetch(path)
      .then((response) => response.json() as Promise<T>)
      .then((body) => active && setResult({ key, data: body, error: null }))
      .catch((caught) => {
        if (!active) return;
        setResult({
          key,
          data: null,
          error:
            caught instanceof ApiClientError && caught.status === 404
              ? "This page is for administrators only."
              : caught instanceof ApiClientError
                ? caught.message
                : "Could not load admin data.",
        });
      });
    return () => {
      active = false;
    };
  }, [path, key]);

  const current = result && result.key === key ? result : null;
  return {
    // Keep showing the previous data while a reload runs so open forms and notices survive.
    data: current ? current.data : (result?.data ?? null),
    error: current?.error ?? null,
    loading: key !== null && current === null && result === null,
    reload: useCallback(() => setVersion((v) => v + 1), []),
  };
}

async function fetchPage<T>(path: string): Promise<T> {
  return (await apiFetch(path)).json() as Promise<T>;
}
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "-");

function Status({ loading, error, reload }: { loading: boolean; error: string | null; reload: () => void }) {
  if (loading) return <LoadingState label="Loading." />;
  if (error) {
    return (
      <Alert
        tone="error"
        action={
          <button type="button" onClick={reload} className="underline">
            Retry
          </button>
        }
      >
        {error}
      </Alert>
    );
  }
  return null;
}

function UsageCells({ totals }: { totals: UsageTotals }) {
  return (
    <>
      <td className="py-1.5 pr-3">{totals.pptCount}</td>
      <td className="py-1.5 pr-3">{totals.outlineCount}</td>
      <td className="py-1.5 pr-3">{totals.sourceCount}</td>
      <td className="py-1.5 pr-3">{totals.regenCount}</td>
    </>
  );
}

const USAGE_HEAD = ["Decks", "Outlines", "Sources", "Regens"];

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <p className="text-xs text-slate-600">{label}</p>
      <p className="mt-1 text-xl font-semibold text-slate-900">{value}</p>
    </div>
  );
}

function Overview() {
  const { data, error, loading, reload } = useAdminData<OverviewData>("/api/admin/overview");
  return (
    <div className="space-y-6">
      <Status loading={loading} error={error} reload={reload} />
      {data ? (
        <>
          <section>
            <h2 className="text-base font-semibold text-slate-900">Today ({data.date})</h2>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Decks" value={data.today.pptCount} />
              <Stat label="Outlines" value={data.today.outlineCount} />
              <Stat label="Sources added" value={data.today.sourceCount} />
              <Stat label="Regenerations" value={data.today.regenCount} />
              <Stat label="Active users" value={data.activeUsersToday} />
              <Stat label="Tracked users" value={data.trackedUsers} />
              <Stat label="Failures" value={data.failuresToday ?? "-"} />
              <Stat label="Blocked attempts" value={data.blockedToday ?? "-"} />
            </div>
          </section>
          <section>
            <h2 className="text-base font-semibold text-slate-900">Server key tiers</h2>
            <p className="mt-1 text-xs text-slate-600">
              Requests use T1, then T2; only admins reach T3. Keys are never shown.
            </p>
            <table className="mt-3 w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-600">
                  <th className="py-1 font-medium">Tier</th>
                  <th className="py-1 font-medium">Provider</th>
                  <th className="py-1 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.tiers.map((row) => (
                  <tr key={`${row.tier}-${row.provider}`} className="border-b border-slate-100">
                    <td className="py-1.5">{row.tier}</td>
                    <td className="py-1.5">{row.provider === "gemini" ? "Gemini" : "NVIDIA"}</td>
                    <td className="py-1.5">
                      {!row.configured
                        ? "Not configured"
                        : row.cooldownSeconds > 0
                          ? `${row.reason === "invalid-key" ? "Key rejected" : "Quota used"}; retry in ${row.cooldownSeconds}s`
                          : "Available"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <GlobalControls
            settings={data.settings}
            tiers={data.tiers}
            onChanged={reload}
          />
        </>
      ) : null}
    </div>
  );
}

function UserDetail({ uid, onBack }: { uid: string; onBack: () => void }) {
  const { data, error, loading, reload } = useAdminData<UserDetailData>(
    `/api/admin/users/${encodeURIComponent(uid)}`,
  );
  return (
    <div className="space-y-5">
      <button type="button" onClick={onBack} className="text-sm underline">
        Back to users
      </button>
      <Status loading={loading} error={error} reload={reload} />
      {data ? (
        <>
          <section>
            <h2 className="text-base font-semibold text-slate-900">
              {data.user.name ?? data.user.email ?? data.user.uid}
            </h2>
            <p className="text-sm text-slate-700">
              {data.user.email} - {data.user.role} - {data.user.status}
            </p>
            {data.user.restrictions.length > 0 ? (
              <ul className="mt-1 list-inside list-disc text-sm text-slate-700">
                {data.user.restrictions.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
            <p className="text-xs text-slate-600">
              Joined {fmtDate(data.user.createdAt)}; last sign-in {fmtDate(data.user.lastSignInAt)};
              last active {fmtDate(data.user.lastActiveAt)}
            </p>
            <p className="mt-1 text-xs text-slate-600">
              Own key: {data.hasOwnKey ? "yes" : "no"}. Own-key-only: {data.control.ownKeyOnly ? "yes" : "no"}.
              {data.control.blockReason ? ` Block reason: ${data.control.blockReason}.` : ""}
            </p>
          </section>
          <UserControls
            detail={data}
            onChanged={reload}
            onRemoved={onBack}
          />
          <section>
            <h3 className="text-sm font-semibold text-slate-900">Daily usage (last 30 days)</h3>
            {data.history.length === 0 ? (
              <p className="mt-1 text-sm text-slate-600">No usage yet.</p>
            ) : (
              <table className="mt-2 w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs text-slate-600">
                    <th className="py-1 font-medium">Date</th>
                    {USAGE_HEAD.map((h) => (
                      <th key={h} className="py-1 font-medium">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.history.map((row) => (
                    <tr key={row.date} className="border-b border-slate-100">
                      <td className="py-1.5 pr-3">{row.date}</td>
                      <UsageCells totals={row} />
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <section>
            <h3 className="text-sm font-semibold text-slate-900">Projects (titles and counts only)</h3>
            {data.projects.length === 0 ? (
              <p className="mt-1 text-sm text-slate-600">No projects.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100 text-sm">
                {data.projects.map((project) => (
                  <li key={project.id} className="flex justify-between py-1.5">
                    <span>{project.title}</span>
                    <span className="text-xs text-slate-600">
                      {project.sourceCount} sources - updated {fmtDate(project.updatedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h3 className="text-sm font-semibold text-slate-900">Recent events</h3>
            {data.recentEvents.length === 0 ? (
              <p className="mt-1 text-sm text-slate-600">No events.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100 text-sm">
                {data.recentEvents.map((log) => (
                  <li key={log.id} className="flex justify-between py-1.5">
                    <span>
                      {log.event} {log.action ? `(${log.action})` : ""} - {log.outcome}
                      {log.errorCode ? ` - ${log.errorCode}` : ""}
                    </span>
                    <span className="text-xs text-slate-600">{fmtDate(log.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

function Users() {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [more, setMore] = useState<{ users: UserRow[]; token: string | null } | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  const base = new URLSearchParams();
  if (search) base.set("q", search);
  const { data, error, loading, reload } = useAdminData<UserListData>(
    selected ? null : `/api/admin/users?${base.toString()}`,
  );

  const rows = [...(data?.users ?? []), ...(more?.users ?? [])];
  const nextToken = more ? more.token : (data?.nextPageToken ?? null);

  const loadMore = async () => {
    if (!nextToken) return;
    setMoreBusy(true);
    setMoreError(null);
    try {
      const params = new URLSearchParams(base);
      params.set("pageToken", nextToken);
      const page = await fetchPage<UserListData>(`/api/admin/users?${params.toString()}`);
      setMore({ users: [...(more?.users ?? []), ...page.users], token: page.nextPageToken });
    } catch (caught) {
      setMoreError(caught instanceof ApiClientError ? caught.message : "Could not load more users.");
    } finally {
      setMoreBusy(false);
    }
  };

  if (selected) return <UserDetail uid={selected} onBack={() => setSelected(null)} />;
  return (
    <div className="space-y-4">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setMore(null);
          setSearch(query.trim());
        }}
      >
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find a user by exact email"
          aria-label="Find a user by exact email"
          className="h-9 flex-1 rounded-md border border-slate-300 px-3 text-sm"
        />
        <button type="submit" className="h-9 rounded-md border border-slate-300 px-3 text-sm">
          Search
        </button>
        {search ? (
          <button
            type="button"
            className="h-9 px-2 text-sm underline"
            onClick={() => {
              setQuery("");
              setSearch("");
              setMore(null);
            }}
          >
            Clear
          </button>
        ) : null}
      </form>
      <Status loading={loading} error={error} reload={reload} />
      {!loading && !error && rows.length === 0 ? (
        <p className="text-sm text-slate-600">No users found.</p>
      ) : null}
      {rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-600">
                <th className="py-1 pr-3 font-medium">User</th>
                <th className="py-1 pr-3 font-medium">Role</th>
                <th className="py-1 pr-3 font-medium">Status</th>
                {USAGE_HEAD.map((h) => (
                  <th key={h} className="py-1 pr-3 font-medium">{h} today</th>
                ))}
                <th className="py-1 font-medium">Last active</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((user) => (
                <tr key={user.uid} className="border-b border-slate-100">
                  <td className="py-1.5 pr-3">
                    <button type="button" className="text-left underline" onClick={() => setSelected(user.uid)}>
                      {user.email ?? user.uid}
                    </button>
                  </td>
                  <td className="py-1.5 pr-3">{user.role}</td>
                  <td className="py-1.5 pr-3">
                    <span className={user.status === "active" ? "" : "font-medium"}>{user.status}</span>
                    {user.restrictions.map((item) => (
                      <span key={item} className="block text-xs text-slate-600">{item}</span>
                    ))}
                  </td>
                  <UsageCells totals={user.today} />
                  <td className="py-1.5">{fmtDate(user.lastActiveAt ?? user.lastSignInAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {moreError ? <Alert tone="error">{moreError}</Alert> : null}
      {nextToken && !loading ? (
        <button
          type="button"
          disabled={moreBusy}
          className="h-9 rounded-md border border-slate-300 px-3 text-sm"
          onClick={loadMore}
        >
          {moreBusy ? "Loading." : "Load more"}
        </button>
      ) : null}
    </div>
  );
}

function Logs() {
  const [event, setEvent] = useState("");
  const [outcome, setOutcome] = useState("");
  const [more, setMore] = useState<{ logs: LogListData["logs"]; cursor: string | null } | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  const base = new URLSearchParams();
  if (event) base.set("event", event);
  if (outcome) base.set("outcome", outcome);
  const { data, error, loading, reload } = useAdminData<LogListData>(
    `/api/admin/logs?${base.toString()}`,
  );

  const rows = [...(data?.logs ?? []), ...(more?.logs ?? [])];
  const nextCursor = more ? more.cursor : (data?.nextCursor ?? null);

  const loadMore = async () => {
    if (!nextCursor) return;
    setMoreBusy(true);
    setMoreError(null);
    try {
      const params = new URLSearchParams(base);
      params.set("cursor", nextCursor);
      const page = await fetchPage<LogListData>(`/api/admin/logs?${params.toString()}`);
      setMore({ logs: [...(more?.logs ?? []), ...page.logs], cursor: page.nextCursor });
    } catch (caught) {
      setMoreError(caught instanceof ApiClientError ? caught.message : "Could not load more logs.");
    } finally {
      setMoreBusy(false);
    }
  };
  const select = "h-9 rounded-md border border-slate-300 px-2 text-sm";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Event"
          value={event}
          className={select}
          onChange={(e) => {
            setMore(null);
            setEvent(e.target.value);
          }}
        >
          <option value="">All events</option>
          {["action_started", "action_failed", "action_blocked", "export", "source_removed", "tier_unavailable"].map((v) => (
            <option key={v} value={v}>{v}</option>
          ))}
        </select>
        <select
          aria-label="Outcome"
          value={outcome}
          className={select}
          onChange={(e) => {
            setMore(null);
            setOutcome(e.target.value);
          }}
        >
          <option value="">All outcomes</option>
          {["ok", "failed", "blocked"].map((v) => (
            <option key={v} value={v}>{v}</option>
          ))}
        </select>
      </div>
      <Status loading={loading} error={error} reload={reload} />
      {!loading && !error && rows.length === 0 ? <p className="text-sm text-slate-600">No log entries.</p> : null}
      {rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-600">
                {["Time", "Event", "Outcome", "Action", "Tier", "Error", "User"].map((h) => (
                  <th key={h} className="py-1 pr-3 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((log) => (
                <tr key={log.id} className="border-b border-slate-100">
                  <td className="py-1.5 pr-3">{fmtDate(log.createdAt)}</td>
                  <td className="py-1.5 pr-3">{log.event}</td>
                  <td className="py-1.5 pr-3">{log.outcome}</td>
                  <td className="py-1.5 pr-3">{log.action ?? "-"}</td>
                  <td className="py-1.5 pr-3">{log.tier ?? "-"}</td>
                  <td className="py-1.5 pr-3">{log.errorCode ?? "-"}</td>
                  <td className="py-1.5 font-mono text-xs">{log.uid ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {moreError ? <Alert tone="error">{moreError}</Alert> : null}
      {nextCursor && !loading ? (
        <button
          type="button"
          disabled={moreBusy}
          className="h-9 rounded-md border border-slate-300 px-3 text-sm"
          onClick={loadMore}
        >
          {moreBusy ? "Loading." : "Load more"}
        </button>
      ) : null}
    </div>
  );
}

function Audit() {
  const { data, error, loading, reload } = useAdminData<AuditListData>("/api/admin/audit");
  return (
    <div className="space-y-4">
      <Status loading={loading} error={error} reload={reload} />
      {data && data.entries.length === 0 ? (
        <p className="text-sm text-slate-600">No admin actions recorded yet.</p>
      ) : null}
      {data && data.entries.length > 0 ? (
        <ul className="divide-y divide-slate-100 text-sm">
          {data.entries.map((entry) => (
            <li key={entry.id} className="py-2">
              <p>
                {entry.adminEmail ?? entry.adminUid} - {entry.action} - {entry.targetEmail ?? entry.targetUid ?? "global"}
              </p>
              <p className="text-xs text-slate-600">
                {fmtDate(entry.createdAt)}
                {entry.reason ? ` - ${entry.reason}` : ""}
              </p>
              {entry.before || entry.after ? (
                <p className="break-all font-mono text-xs text-slate-600">
                  {entry.before ? `before ${JSON.stringify(entry.before)} ` : ""}
                  {entry.after ? `after ${JSON.stringify(entry.after)}` : ""}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function AdminPanel() {
  const { user, loading } = useRequireAuth();
  const [tab, setTab] = useState<Tab>("overview");

  if (loading || !user) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-8">
        <LoadingState label="Loading admin." />
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <header>
        <h1 className="text-xl font-semibold text-slate-900">Admin</h1>
        <p className="text-sm text-slate-600">
          Usage, users and activity. Metadata only: no document text, prompts, slides or keys.
        </p>
      </header>
      <nav aria-label="Admin sections" className="flex gap-4 border-b border-slate-200">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={tab === item.id ? "page" : undefined}
            onClick={() => setTab(item.id)}
            className={`-mb-px border-b-2 pb-2 text-sm ${
              tab === item.id
                ? "border-slate-900 font-medium text-slate-900"
                : "border-transparent text-slate-600"
            }`}
          >
            {item.label}
          </button>
        ))}
      </nav>
      {tab === "overview" ? <Overview /> : null}
      {tab === "users" ? <Users /> : null}
      {tab === "logs" ? <Logs /> : null}
      {tab === "audit" ? <Audit /> : null}
    </main>
  );
}