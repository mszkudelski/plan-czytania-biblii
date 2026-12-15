export type FrequencyKind = "daily" | "weekdays" | "custom";

export type Frequency = {
  kind: FrequencyKind;
  days: number[];
};

export type PlanSegment = {
  id: string;
  label: string;
  section: string;
  personalSource?: { segmentId: string; chapterIndex: number; dayId: string };
  // Missing on historical plans: retain their original progress index mapping.
  referenceVersion?: 1;
};

export type PlanDay = {
  id: string;
  index: number;
  date: string;
  title: string;
  segments: PlanSegment[];
};

export type PlanPause = { start: string; until: string | null; keepToday: boolean };
export type PersonalTempo = { version: number; planRevision: string; changes: Array<{ days: number[]; effectiveFrom: string }> };

export type Member = {
  dailySummary?: { date: string; status: string; percent: number };
  id: string;
  name: string;
  color: string;
  isAdmin: boolean;
  personalTempo?: PersonalTempo;
  readingStart?: { skippedSegmentIds: string[]; autoRecoveryAt?: string };
};

export type Group = {
  planPause?: { version: number; pauses: PlanPause[] };
  personalProjection?: { memberId: string; original: Group };
  id: string;
  // Analytics identity is independent of group access and participant identity.
  analyticsPlanId?: string;
  planTemplate?: "mcheyne_365" | "custom_csv" | "unknown";
  analyticsDisabled?: boolean;
  name: string;
  createdAt: string;
  startDate: string;
  frequency: Frequency;
  planDays: PlanDay[];
  planRevision?: string;
  planVersion?: number;
  planRestore?: { savedAt: string; expiresAt: string };
  // Append-only index for immutable progress logs, including older plans.
  progressSegmentIds?: string[];
  members: Member[];
  progress: Record<string, Record<string, string>>;
  chapterProgress?: Record<string, Record<string, number[]>>;
  // Completion dates reconstructed from immutable chapter operations.
  chapterCompletedAt?: Record<string, Record<string, Record<number, string>>>;
};

export type Credentials = {
  groupId: string;
  memberId: string;
  token: string;
  inviteToken?: string;
};

export type JoinInvite = {
  groupId: string;
  inviteToken: string;
};

export type ImportedRow = {
  title: string;
  date?: string;
  segments: Array<{ label: string; section: string }>;
};

export type MemberMetrics = {
  completedSegments: number;
  totalSegments: number;
  expectedSegments: number;
  progressPercent: number;
  paceDays: number;
  scopeComplete: boolean;
  completedDays: number;
  streak: number;
};
