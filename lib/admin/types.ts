/** Shapes shared by the admin API routes and the admin panel. */
export type UserRole = "admin" | "own-key" | "free";
/** "restricted" means AI use is stopped for a reason other than a block or suspension. */
export type UserStatus = "active" | "restricted" | "blocked" | "suspended";

export interface UsageTotals {
  pptCount: number;
  outlineCount: number;
  sourceCount: number;
  regenCount: number;
  aiCalls: number;
}

export interface TierStatusRow {
  tier: "T1" | "T2" | "T3";
  provider: "gemini" | "nvidia";
  configured: boolean;
  cooldownSeconds: number;
  reason: "exhausted" | "invalid-key" | null;
}

export interface OverviewData {
  date: string;
  today: UsageTotals;
  activeUsersToday: number;
  trackedUsers: number;
  failuresToday: number | null;
  blockedToday: number | null;
  tiers: TierStatusRow[];
  settings: {
    logRetentionDays: number;
    pauseFreeGeneration: boolean;
    maintenanceMessage: string | null;
    limits: Partial<Record<"ppt" | "outline" | "source" | "regen", number>>;
    globalDailyCap: number | null;
    denylist: string[];
  };
}

export interface UserRow {
  uid: string;
  name: string | null;
  email: string | null;
  role: UserRole;
  status: UserStatus;
  /** Plain-language reasons the user is limited, e.g. "Blocked until 12/22". */
  restrictions: string[];
  createdAt: string | null;
  lastSignInAt: string | null;
  lastActiveAt: string | null;
  today: UsageTotals;
  lifetime: UsageTotals;
}

export interface UserListData {
  users: UserRow[];
  nextPageToken: string | null;
}

export interface ProjectRow {
  id: string;
  title: string;
  subject: string;
  sourceCount: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface DailyUsageRow extends UsageTotals {
  date: string;
}

export interface LogRow {
  id: string;
  uid: string | null;
  event: string;
  outcome: string;
  action: string | null;
  tier: string | null;
  provider: string | null;
  model: string | null;
  durationMs: number | null;
  errorCode: string | null;
  projectId: string | null;
  createdAt: string | null;
}

export interface UserDetailData {
  user: UserRow;
  control: {
    blocked: boolean;
    blockReason: string | null;
    blockedUntil: string | null;
    ownKeyOnly: boolean;
    limits: Partial<Record<"ppt" | "outline" | "source" | "regen", number>>;
    extraToday: Partial<Record<"ppt" | "outline" | "source" | "regen", number>>;
  };
  hasOwnKey: boolean;
  history: DailyUsageRow[];
  projects: ProjectRow[];
  recentEvents: LogRow[];
}

export interface LogListData {
  logs: LogRow[];
  nextCursor: string | null;
}

export interface AuditRow {
  id: string;
  adminUid: string;
  adminEmail: string | null;
  action: string;
  targetUid: string | null;
  targetEmail: string | null;
  reason: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string | null;
}

export interface AuditListData {
  entries: AuditRow[];
  nextCursor: string | null;
}
