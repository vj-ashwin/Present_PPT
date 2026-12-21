"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ApiClientError } from "@/lib/api/client";
import type { UserDetailData } from "@/lib/admin/types";
import { parseCount, postAdmin } from "./admin-post";

const KEYS = ["ppt", "outline", "source", "regen"] as const;
const LABELS = { ppt: "Decks", outline: "Outlines", source: "Sources", regen: "Regens" } as const;
const input = "h-9 w-full rounded-md border border-slate-300 px-2 text-sm";

type Destructive = "deleteData" | "removeUser" | null;

export function UserControls({
  detail,
  onChanged,
  onRemoved,
}: {
  detail: UserDetailData;
  onChanged: () => void;
  onRemoved: () => void;
}) {
  const { user, control } = detail;
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [duration, setDuration] = useState("indefinite");
  const [customHours, setCustomHours] = useState("");
  const [limits, setLimits] = useState<Record<string, string>>(
    Object.fromEntries(KEYS.map((k) => [k, control.limits[k]?.toString() ?? ""])),
  );
  const [credits, setCredits] = useState<Record<string, string>>({});
  const [destructive, setDestructive] = useState<Destructive>(null);
  const [typedEmail, setTypedEmail] = useState("");

  if (user.role === "admin") {
    return (
      <p className="text-sm text-slate-600">
        Admin accounts can not be controlled from the panel.
      </p>
    );
  }

  const run = async (name: string, body: Record<string, unknown>) => {
    if (reason.trim().length < 3) {
      setNotice({ tone: "error", text: "Enter a reason (at least 3 characters) first." });
      return false;
    }
    setBusy(name);
    setNotice(null);
    try {
      const result = await postAdmin(`/api/admin/users/${encodeURIComponent(user.uid)}/actions`, {
        ...body,
        reason: reason.trim(),
      });
      setNotice({ tone: "success", text: result.message });
      return true;
    } catch (caught) {
      setNotice({
        tone: "error",
        text: caught instanceof ApiClientError ? caught.message : "The action failed.",
      });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const act = async (name: string, body: Record<string, unknown>) => {
    if (await run(name, { action: name, ...body })) onChanged();
  };

  const collect = (values: Record<string, string>): Record<string, number | null> | null => {
    const out: Record<string, number | null> = {};
    for (const key of KEYS) {
      const parsed = parseCount(values[key] ?? "");
      if (parsed === "invalid") {
        setNotice({ tone: "error", text: "Limits must be whole numbers from 0 to 1000." });
        return null;
      }
      out[key] = parsed;
    }
    return out;
  };

  const block = () => {
    const hours =
      duration === "indefinite"
        ? null
        : duration === "custom"
          ? Number(customHours)
          : Number(duration);
    if (hours !== null && (!Number.isInteger(hours) || hours < 1)) {
      setNotice({ tone: "error", text: "Enter the block length in whole hours." });
      return;
    }
    void act("block", { hours });
  };

  const confirmDestructive = async () => {
    if (!destructive) return;
    const ok = await run(destructive, { action: destructive, confirmEmail: typedEmail });
    setDestructive(null);
    setTypedEmail("");
    if (ok) (destructive === "removeUser" ? onRemoved : onChanged)();
  };

  const disabled = busy !== null;
  const section = "space-y-2 rounded-lg border border-slate-200 p-3";

  return (
    <section aria-labelledby="controls-heading" className="space-y-4">
      <h3 id="controls-heading" className="text-sm font-semibold text-slate-900">
        Controls
      </h3>
      <label className="block text-xs text-slate-600">
        Reason (required, saved in the audit log)
        <input
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={300}
          className={`${input} mt-1`}
        />
      </label>
      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}

      <div className={section}>
        <p className="text-xs font-medium text-slate-700">Access</p>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Block length"
            value={duration}
            onChange={(event) => setDuration(event.target.value)}
            className="h-9 rounded-md border border-slate-300 px-2 text-sm"
          >
            <option value="indefinite">Until unblocked</option>
            <option value="1">1 hour</option>
            <option value="24">1 day</option>
            <option value="168">7 days</option>
            <option value="custom">Custom hours</option>
          </select>
          {duration === "custom" ? (
            <input
              aria-label="Custom block hours"
              value={customHours}
              onChange={(event) => setCustomHours(event.target.value)}
              placeholder="Hours"
              className="h-9 w-24 rounded-md border border-slate-300 px-2 text-sm"
            />
          ) : null}
          <Button variant="secondary" size="sm" disabled={disabled} loading={busy === "block"} onClick={block}>
            Block AI usage
          </Button>
          <Button variant="secondary" size="sm" disabled={disabled} loading={busy === "unblock"} onClick={() => void act("unblock", {})}>
            Unblock
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          {user.status === "suspended" ? (
            <Button variant="secondary" size="sm" disabled={disabled} loading={busy === "unsuspend"} onClick={() => void act("unsuspend", {})}>
              Re-enable account
            </Button>
          ) : (
            <Button variant="secondary" size="sm" disabled={disabled} loading={busy === "suspend"} onClick={() => void act("suspend", {})}>
              Suspend account
            </Button>
          )}
          <Button variant="secondary" size="sm" disabled={disabled} loading={busy === "signOut"} onClick={() => void act("signOut", {})}>
            Sign out everywhere
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={disabled}
            loading={busy === "setOwnKeyOnly"}
            onClick={() => void act("setOwnKeyOnly", { value: !control.ownKeyOnly })}
          >
            {control.ownKeyOnly ? "Allow shared keys again" : "Require own API key"}
          </Button>
        </div>
      </div>

      <div className={section}>
        <p className="text-xs font-medium text-slate-700">Daily limits (empty = use the global default, 0 = block)</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {KEYS.map((key) => (
            <label key={key} className="text-xs text-slate-600">
              {LABELS[key]}
              <input
                value={limits[key] ?? ""}
                onChange={(event) => setLimits({ ...limits, [key]: event.target.value })}
                className={`${input} mt-1`}
              />
            </label>
          ))}
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={disabled}
          loading={busy === "setLimits"}
          onClick={() => {
            const values = collect(limits);
            if (values) void act("setLimits", { limits: values });
          }}
        >
          Save limits
        </Button>
      </div>

      <div className={section}>
        <p className="text-xs font-medium text-slate-700">Grant extra credits for today</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {KEYS.map((key) => (
            <label key={key} className="text-xs text-slate-600">
              {LABELS[key]}
              <input
                value={credits[key] ?? ""}
                onChange={(event) => setCredits({ ...credits, [key]: event.target.value })}
                className={`${input} mt-1`}
              />
            </label>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={disabled}
            loading={busy === "grantCredits"}
            onClick={() => {
              const values = collect(credits);
              if (values) void act("grantCredits", { credits: values });
            }}
          >
            Grant credits
          </Button>
          <Button variant="secondary" size="sm" disabled={disabled} loading={busy === "resetToday"} onClick={() => void act("resetToday", {})}>
            Reset today&apos;s usage
          </Button>
          <Button variant="secondary" size="sm" disabled={disabled || !detail.hasOwnKey} loading={busy === "removeApiKey"} onClick={() => void act("removeApiKey", {})}>
            Remove saved API key
          </Button>
        </div>
      </div>

      <div className={section}>
        <p className="text-xs font-medium text-slate-700">Danger zone</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="destructive" size="sm" disabled={disabled} onClick={() => setDestructive("deleteData")}>
            Delete user data
          </Button>
          <Button variant="destructive" size="sm" disabled={disabled} onClick={() => setDestructive("removeUser")}>
            Remove user
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={destructive !== null}
        title={destructive === "removeUser" ? "Remove this user?" : "Delete this user's data?"}
        description={
          destructive === "removeUser"
            ? "This permanently deletes the account and every project, source, deck and key. It can not be undone."
            : "This permanently deletes every project, source, deck and key. The account stays. It can not be undone."
        }
        confirmLabel={destructive === "removeUser" ? "Remove user" : "Delete data"}
        busy={busy === destructive}
        confirmDisabled={typedEmail.trim().toLowerCase() !== (user.email ?? "").toLowerCase() || reason.trim().length < 3}
        onConfirm={() => void confirmDestructive()}
        onCancel={() => {
          setDestructive(null);
          setTypedEmail("");
        }}
      >
        <label className="mt-3 block text-xs text-slate-600">
          Type {user.email} to confirm (a reason is also required)
          <input
            value={typedEmail}
            onChange={(event) => setTypedEmail(event.target.value)}
            className={`${input} mt-1`}
          />
        </label>
      </ConfirmDialog>
    </section>
  );
}