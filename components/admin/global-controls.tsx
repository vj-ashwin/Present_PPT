"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { MAINTENANCE_EVENT } from "@/components/ui/maintenance-banner";
import { ApiClientError } from "@/lib/api/client";
import type { OverviewData } from "@/lib/admin/types";
import { parseCount, postAdmin, type AdminActionResult } from "./admin-post";

const KEYS = ["ppt", "outline", "source", "regen"] as const;
const LABELS = { ppt: "Decks", outline: "Outlines", source: "Sources", regen: "Regens" } as const;
const input = "h-9 w-full rounded-md border border-slate-300 px-2 text-sm";
const PRESETS = ["7", "30", "90"];

export function GlobalControls({
  settings,
  tiers,
  onChanged,
}: {
  settings: OverviewData["settings"];
  tiers: OverviewData["tiers"];
  onChanged: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [message, setMessage] = useState(settings.maintenanceMessage ?? "");
  const [limits, setLimits] = useState<Record<string, string>>(
    Object.fromEntries(KEYS.map((k) => [k, settings.limits[k]?.toString() ?? ""])),
  );
  const [cap, setCap] = useState(settings.globalDailyCap?.toString() ?? "");
  const [denylist, setDenylist] = useState(settings.denylist.join("\n"));
  const initialPreset = PRESETS.includes(String(settings.logRetentionDays))
    ? String(settings.logRetentionDays)
    : "custom";
  const [preset, setPreset] = useState(initialPreset);
  const [customDays, setCustomDays] = useState(String(settings.logRetentionDays));

  const run = async (name: string, body: Record<string, unknown>, after?: (first: AdminActionResult) => Promise<void>) => {
    if (reason.trim().length < 3) {
      setNotice({ tone: "error", text: "Enter a reason (at least 3 characters) first." });
      return;
    }
    setBusy(name);
    setNotice(null);
    try {
      const result = await postAdmin("/api/admin/settings", { ...body, reason: reason.trim() });
      if (after) await after(result);
      setNotice({ tone: "success", text: result.message });
      window.dispatchEvent(new Event(MAINTENANCE_EVENT));
      onChanged();
    } catch (caught) {
      setNotice({
        tone: "error",
        text: caught instanceof ApiClientError ? caught.message : "The action failed.",
      });
    } finally {
      setBusy(null);
    }
  };

  const save = (name: string, patch: Record<string, unknown>) =>
    run(name, { action: "updateSettings", ...patch });

  const saveLimits = () => {
    const out: Record<string, number | null> = {};
    for (const key of KEYS) {
      const parsed = parseCount(limits[key] ?? "");
      if (parsed === "invalid" || (typeof parsed === "number" && parsed > 1000)) {
        setNotice({ tone: "error", text: "Limits must be whole numbers from 0 to 1000." });
        return;
      }
      out[key] = parsed;
    }
    const parsedCap = parseCount(cap);
    if (parsedCap === "invalid") {
      setNotice({ tone: "error", text: "The global cap must be a whole number." });
      return;
    }
    void save("limits", { limits: out, globalDailyCap: parsedCap });
  };

  const retentionDays = preset === "custom" ? Number(customDays) : Number(preset);

  const applyRetention = async (first: AdminActionResult) => {
    let cursor: number | undefined = first.done ? undefined : (first.nextCursor ?? undefined);
    let guard = 0;
    // Resumable: each call handles one bounded batch and returns where to continue.
    while (cursor && guard < 200) {
      const result = await postAdmin("/api/admin/settings", {
        action: "applyRetention",
        reason: reason.trim(),
        ...(cursor ? { cursor } : {}),
      });
      cursor = result.done ? undefined : (result.nextCursor ?? undefined);
      guard += 1;
    }
  };

  const section = "space-y-2 rounded-lg border border-slate-200 p-3";
  const disabled = busy !== null;

  return (
    <section aria-labelledby="global-controls-heading" className="space-y-4">
      <h2 id="global-controls-heading" className="text-base font-semibold text-slate-900">
        Global controls
      </h2>
      <label className="block text-xs text-slate-600">
        Reason (required, saved in the audit log)
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className={`${input} mt-1`} />
      </label>
      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}

      <div className={section}>
        <p className="text-xs font-medium text-slate-700">
          Free generation is {settings.pauseFreeGeneration ? "paused" : "running"}. Users with their own key are not affected.
        </p>
        <Button
          variant="secondary"
          size="sm"
          disabled={disabled}
          loading={busy === "pause"}
          onClick={() => void save("pause", { pauseFreeGeneration: !settings.pauseFreeGeneration })}
        >
          {settings.pauseFreeGeneration ? "Resume free generation" : "Pause free generation"}
        </Button>
      </div>

      <div className={section}>
        <label className="block text-xs font-medium text-slate-700">
          Maintenance banner (empty hides it)
          <input value={message} onChange={(e) => setMessage(e.target.value)} maxLength={300} className={`${input} mt-1`} />
        </label>
        <Button
          variant="secondary"
          size="sm"
          disabled={disabled}
          loading={busy === "banner"}
          onClick={() => void save("banner", { maintenanceMessage: message.trim() || null })}
        >
          Save banner
        </Button>
      </div>

      <div className={section}>
        <p className="text-xs font-medium text-slate-700">Free daily limits per user (empty = deployment default)</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {KEYS.map((key) => (
            <label key={key} className="text-xs text-slate-600">
              {LABELS[key]}
              <input value={limits[key] ?? ""} onChange={(e) => setLimits({ ...limits, [key]: e.target.value })} className={`${input} mt-1`} />
            </label>
          ))}
          <label className="text-xs text-slate-600">
            Global AI-call cap
            <input value={cap} onChange={(e) => setCap(e.target.value)} className={`${input} mt-1`} />
          </label>
        </div>
        <Button variant="secondary" size="sm" disabled={disabled} loading={busy === "limits"} onClick={saveLimits}>
          Save limits
        </Button>
      </div>

      <div className={section}>
        <p className="text-xs font-medium text-slate-700">Log retention</p>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Retention"
            value={preset}
            onChange={(e) => setPreset(e.target.value)}
            className="h-9 rounded-md border border-slate-300 px-2 text-sm"
          >
            {PRESETS.map((d) => (
              <option key={d} value={d}>{d} days</option>
            ))}
            <option value="custom">Custom</option>
          </select>
          {preset === "custom" ? (
            <input
              aria-label="Custom retention days"
              value={customDays}
              onChange={(e) => setCustomDays(e.target.value)}
              className="h-9 w-24 rounded-md border border-slate-300 px-2 text-sm"
            />
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            disabled={disabled || !Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 365}
            loading={busy === "retention"}
            onClick={() => void save("retention", { logRetentionDays: retentionDays })}
          >
            Save retention
          </Button>
          <Button variant="secondary" size="sm" disabled={disabled} loading={busy === "applyRetention"} onClick={() => void run("applyRetention", { action: "applyRetention" }, applyRetention)}>
            Apply to existing logs
          </Button>
        </div>
        <p className="text-xs text-slate-600">Currently {settings.logRetentionDays} days. Save first, then apply.</p>
      </div>

      <div className={section}>
        <p className="text-xs font-medium text-slate-700">Key cooldowns</p>
        {tiers.filter((row) => row.cooldownSeconds > 0).length === 0 ? (
          <p className="text-xs text-slate-600">No server key is cooling down.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {tiers
              .filter((row) => row.cooldownSeconds > 0)
              .map((row) => (
                <Button
                  key={`${row.tier}-${row.provider}`}
                  variant="secondary"
                  size="sm"
                  disabled={disabled}
                  loading={busy === `clear-${row.tier}-${row.provider}`}
                  onClick={() =>
                    void run(`clear-${row.tier}-${row.provider}`, {
                      action: "clearTierCooldown",
                      tier: row.tier,
                      provider: row.provider,
                    })
                  }
                >
                  Clear {row.tier} {row.provider} cooldown
                </Button>
              ))}
          </div>
        )}
      </div>

      <div className={section}>
        <label className="block text-xs font-medium text-slate-700">
          Denylist (one email or domain per line; matching users can not use AI features)
          <textarea
            value={denylist}
            onChange={(e) => setDenylist(e.target.value)}
            rows={4}
            className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm"
          />
        </label>
        <Button
          variant="secondary"
          size="sm"
          disabled={disabled}
          loading={busy === "denylist"}
          onClick={() =>
            void save("denylist", {
              denylist: denylist.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
            })
          }
        >
          Save denylist
        </Button>
      </div>
    </section>
  );
}