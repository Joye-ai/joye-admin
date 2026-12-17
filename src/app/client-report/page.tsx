"use client";

import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  PersonalizationUsersTable,
  type PersonalizationUserRow,
} from "@/components/client-report/PersonalizationUsersTable";
import { WellbeingDashboard } from "@/components/client-report/WellbeingDashboard";
import { WellbeingMonthlyExportButton } from "@/components/client-report/WellbeingMonthlyExportButton";
import { Layout } from "@/components/layout";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Loader,
  MultiSelect,
  SearchableSelect,
} from "@/components/ui";
import { ROUTES } from "@/constants";
import { get, post } from "@/helpers/api";
import { useAppSelector } from "@/store";
import type { WellbeingMonthlyExcelInput } from "@/utils/wellbeingMonthlyExcel";

interface OrganizationOption {
  _id: string;
  name: string;
  tId: string;
  inactive?: boolean;
}

interface WellbeingMonthRow {
  id: string;
  orgName: string;
  tId: string;
  department: string | null;
  officeLocation: string | null;
  month: number;
  year: number;
  wellbeingIndex: number | null;
  brew: number | null;
  brewCount: number | null;
  starRating: number | null;
  starRatingCount: number | null;
  stressBustersStartCount: number | null;
  gratitude: number | null;
  gratitudeCount: number | null;
  mm: number | null;
  mmCount: number | null;
  totalCount: number | null;
  helpful: number | null;
  notHelpful: number | null;
  effectiveness: number | null;
  userCount: number | null;
  usersWithData: number | null;
}

interface WellbeingAnalyticsRecord {
  platformKey: string;
  tId: string;
  department: string | null;
  officeLocation?: string | null;
  year: number;
  month: number;
  wellbeingIndex: number | null;
  brew: number | null;
  brewCount: number | null;
  starRating: number | null;
  starRatingCount: number | null;
  stressBustersStartCount?: number | null;
  gratitude: number | null;
  gratitudeCount: number | null;
  mm: number | null;
  mmCount: number | null;
  totalCount: number | null;
  helpful: number | null;
  notHelpful: number | null;
  effectiveness: number | null;
  userCount?: number | null;
  usersWithData?: number | null;
}

/** Period-weighted WI bar for Type 3 department/location charts. */
export type WiBreakdownBar = {
  label: string;
  wellbeingIndex: number;
  totalCount: number;
  /** True when totalCount ≤ 10 — shown at end as insufficient data. */
  insufficientData?: boolean;
};

const WI_BAR_MIN_TOTAL_COUNT = 10;

function aggregateWiBreakdownBars(
  records: WellbeingAnalyticsRecord[],
  keyField: "department" | "officeLocation",
): WiBreakdownBar[] {
  const byLabel = new Map<string, { weightedSum: number; weight: number }>();
  for (const record of records) {
    if (record.wellbeingIndex == null) continue;
    const raw = record[keyField];
    const label = String(raw ?? "").trim() || "Unassigned";
    const weight = record.totalCount != null && record.totalCount > 0 ? record.totalCount : 1;
    const existing = byLabel.get(label) || { weightedSum: 0, weight: 0 };
    existing.weightedSum += record.wellbeingIndex * weight;
    existing.weight += weight;
    byLabel.set(label, existing);
  }
  const byWi = (a: WiBreakdownBar, b: WiBreakdownBar) =>
    b.wellbeingIndex - a.wellbeingIndex || a.label.localeCompare(b.label);
  const bars = [...byLabel.entries()].map(([label, { weightedSum, weight }]) => ({
    label,
    wellbeingIndex: Number((weightedSum / weight).toFixed(1)),
    totalCount: weight,
    insufficientData: weight <= WI_BAR_MIN_TOTAL_COUNT,
  }));
  // n > 10 first (by WI); n ≤ 10 at the end (by WI), marked insufficient.
  const sufficient = bars.filter((b) => !b.insufficientData).sort(byWi);
  const insufficient = bars.filter((b) => b.insufficientData).sort(byWi);
  return [...sufficient, ...insufficient];
}

type WellbeingTableTotals = {
  wellbeingIndex: number | null;
  brew: number | null;
  brewCount: number | null;
  starRating: number | null;
  starRatingCount: number | null;
  gratitude: number | null;
  gratitudeCount: number | null;
  mm: number | null;
  mmCount: number | null;
  totalCount: number | null;
  helpful: number | null;
  notHelpful: number | null;
  effectiveness: number | null;
};

function computeWellbeingTableTotals(rows: WellbeingMonthRow[]): WellbeingTableTotals | null {
  if (!rows.length) return null;
  let wellbeingWeighted = 0;
  let wellbeingWeight = 0;
  let brewWeighted = 0;
  let brewWeight = 0;
  let starRatingWeighted = 0;
  let starRatingWeight = 0;
  let gratitudeWeighted = 0;
  let gratitudeWeight = 0;
  let mmWeighted = 0;
  let mmWeight = 0;
  let brewCount = 0;
  let starRatingCount = 0;
  let gratitudeCount = 0;
  let mmCount = 0;
  let totalCount = 0;
  let helpful = 0;
  let notHelpful = 0;
  for (const row of rows) {
    const rowBrewCount = row.brewCount || 0;
    const rowGratitudeCount = row.gratitudeCount || 0;
    const rowMmCount = row.mmCount || 0;
    if (row.brew != null && rowBrewCount > 0) {
      wellbeingWeighted += row.brew * rowBrewCount;
      wellbeingWeight += rowBrewCount;
      brewWeighted += row.brew * rowBrewCount;
      brewWeight += rowBrewCount;
    }
    if (row.gratitude != null && rowGratitudeCount > 0) {
      wellbeingWeighted += row.gratitude * rowGratitudeCount;
      wellbeingWeight += rowGratitudeCount;
      gratitudeWeighted += row.gratitude * rowGratitudeCount;
      gratitudeWeight += rowGratitudeCount;
    }
    if (row.mm != null && rowMmCount > 0) {
      wellbeingWeighted += row.mm * rowMmCount;
      wellbeingWeight += rowMmCount;
      mmWeighted += row.mm * rowMmCount;
      mmWeight += rowMmCount;
    }
    if (row.starRating != null && (row.starRatingCount || 0) > 0) {
      starRatingWeighted += row.starRating * (row.starRatingCount || 0);
      starRatingWeight += row.starRatingCount || 0;
    }
    brewCount += rowBrewCount;
    starRatingCount += row.starRatingCount || 0;
    gratitudeCount += rowGratitudeCount;
    mmCount += rowMmCount;
    totalCount += row.totalCount || 0;
    helpful += row.helpful || 0;
    notHelpful += row.notHelpful || 0;
  }
  const feedbackTotal = helpful + notHelpful;
  return {
    wellbeingIndex:
      wellbeingWeight > 0 ? Number((wellbeingWeighted / wellbeingWeight).toFixed(1)) : null,
    brew: brewWeight > 0 ? Number((brewWeighted / brewWeight).toFixed(1)) : null,
    brewCount: brewCount || null,
    starRating:
      starRatingWeight > 0 ? Number((starRatingWeighted / starRatingWeight).toFixed(1)) : null,
    starRatingCount: starRatingCount || null,
    gratitude:
      gratitudeWeight > 0 ? Number((gratitudeWeighted / gratitudeWeight).toFixed(1)) : null,
    gratitudeCount: gratitudeCount || null,
    mm: mmWeight > 0 ? Number((mmWeighted / mmWeight).toFixed(1)) : null,
    mmCount: mmCount || null,
    totalCount: totalCount || null,
    helpful: helpful || null,
    notHelpful: notHelpful || null,
    effectiveness: feedbackTotal > 0 ? Number(((helpful / feedbackTotal) * 100).toFixed(1)) : null,
  };
}

/** Collapse month rows into one summed row per unique attribute (department or location). */
function sumWellbeingRowsByAttribute(
  rows: WellbeingMonthRow[],
  keyField: "department" | "officeLocation",
): WellbeingMonthRow[] {
  const groups = new Map<string, WellbeingMonthRow[]>();
  for (const row of rows) {
    const attr = String(row[keyField] ?? "").trim() || "Unassigned";
    const key = `${row.tId}::${attr}`;
    const list = groups.get(key) || [];
    list.push(row);
    groups.set(key, list);
  }
  const out: WellbeingMonthRow[] = [];
  for (const [, group] of groups) {
    const first = group[0];
    const totals = computeWellbeingTableTotals(group);
    const attr = String(first[keyField] ?? "").trim() || "Unassigned";
    out.push({
      id: `${first.tId}-${attr}-sum`,
      orgName: first.orgName,
      tId: first.tId,
      department: keyField === "department" ? attr : null,
      officeLocation: keyField === "officeLocation" ? attr : null,
      month: 0,
      year: first.year,
      wellbeingIndex: totals?.wellbeingIndex ?? null,
      brew: totals?.brew ?? null,
      brewCount: totals?.brewCount ?? null,
      starRating: totals?.starRating ?? null,
      starRatingCount: totals?.starRatingCount ?? null,
      stressBustersStartCount:
        group.reduce((s, r) => s + (r.stressBustersStartCount || 0), 0) || null,
      gratitude: totals?.gratitude ?? null,
      gratitudeCount: totals?.gratitudeCount ?? null,
      mm: totals?.mm ?? null,
      mmCount: totals?.mmCount ?? null,
      totalCount: totals?.totalCount ?? null,
      helpful: totals?.helpful ?? null,
      notHelpful: totals?.notHelpful ?? null,
      effectiveness: totals?.effectiveness ?? null,
      userCount: null,
      usersWithData: null,
    });
  }
  return out.sort(
    (a, b) =>
      a.orgName.localeCompare(b.orgName) ||
      String(a[keyField] || "").localeCompare(String(b[keyField] || "")),
  );
}

interface WellbeingAnalyticsResponse {
  year: number;
  months: number[];
  tIds: string[];
  records: WellbeingAnalyticsRecord[];
}

interface EmotionalDriverAnalyticsRecord {
  platformKey: string;
  tId: string;
  year: number;
  month: number;
  driverKey: string;
  driverTitle: string;
  avgScore: number | null;
  usersWithData: number;
  userCount: number;
}

interface EmotionalCategoryAnalyticsRecord {
  platformKey: string;
  tId: string;
  year: number;
  month: number;
  categoryKey: string;
  categoryTitle: string;
  polarity: "negative" | "positive";
  avgScore: number | null;
  usersWithData: number;
  pctAtOrAboveThreshold: number | null;
  usersAtOrAboveThreshold: number;
  userCount: number;
  suppressed: boolean;
  suppressReason: string | null;
  threshold: number;
  layer2MinEligible: number;
}

interface EmotionalDriverAnalyticsResponse {
  year: number;
  months: number[];
  platformKey: string;
  tIds: string[];
  records: EmotionalDriverAnalyticsRecord[];
  categoryRecords?: EmotionalCategoryAnalyticsRecord[];
}

interface FeatureUsageAnalyticsRecord {
  platformKey: string;
  tId: string;
  year: number;
  month: number;
  page: string;
  label: string;
  usersWithFeature: number;
  totalViews: number | null;
  userCount: number;
}

interface FeatureUsageAnalyticsResponse {
  year: number;
  months: number[];
  platformKey: string;
  tIds: string[];
  records: FeatureUsageAnalyticsRecord[];
}

interface FeatureUsageRow {
  id: string;
  platformKey: string;
  orgName: string;
  tId: string;
  month: number;
  year: number;
  page: string;
  label: string;
  usersWithFeature: number;
  totalViews: number | null;
  userCount: number;
}

interface PersonalizationAnalyticsRecord {
  platformKey: string;
  tId: string;
  orgName: string;
  employeeId: string;
  email: string;
  department: string | null;
  officeLocation: string | null;
  aiProfileSet: boolean;
  aiProfileLastUpdated: string | null;
  aiProfileAnsweredCount: number;
  aiProfileQ1Answered: boolean;
  aiProfileQ2Answered: boolean;
  aiProfileQ3Answered: boolean;
  aiProfileQ4Answered: boolean;
  aiProfileQ5Answered: boolean;
  aiProfileQ6Answered: boolean;
  aiProfileQ7Answered: boolean;
  notificationDays: string;
  notificationDaysCount: number;
  notificationDiDaysCount: number;
  notificationFrDaysCount: number;
  notificationDiEnabled: boolean;
  notificationFrEnabled: boolean;
  diMonday: boolean;
  diTuesday: boolean;
  diWednesday: boolean;
  diThursday: boolean;
  diFriday: boolean;
  frMonday: boolean;
  frWednesday: boolean;
  frFriday: boolean;
  pwaDiTue: number;
  pwaDiWed: number;
  pwaDiThu: number;
  pwaDiFri: number;
  pwaDailySuggestion: number;
  pwaMwf: number;
  pwaByb: number;
  pwaHappyGoal: number;
}

interface PersonalizationAnalyticsResponse {
  year: number;
  months: number[];
  platformKey: string;
  tIds: string[];
  records: PersonalizationAnalyticsRecord[];
}

interface DriverMonthRow {
  id: string;
  platformKey: string;
  orgName: string;
  tId: string;
  month: number;
  year: number;
  userCount: number;
  drivers: Record<string, { title: string; avgScore: number | null; usersWithData: number }>;
}

interface CategoryMonthRow {
  id: string;
  platformKey: string;
  orgName: string;
  tId: string;
  month: number;
  year: number;
  userCount: number;
  categories: Record<
    string,
    {
      title: string;
      polarity: "negative" | "positive";
      avgScore: number | null;
      usersWithData: number;
      usersAtOrAboveThreshold: number;
      pctAtOrAboveThreshold: number | null;
      suppressed: boolean;
    }
  >;
}

type AnalyticsStatus = "pending" | "processing" | "complete" | "failed";

interface OrganizationAnalyticsSummaryRow {
  registeredUsers: number | null;
  activeUsers: number | null;
  repeatUsers: number | null;
  totalActivity: number | null;
  reportedUsersCount: number | null;
  detailedRowsCount: number | null;
  activePercent: number | null;
  repeatPercent: number | null;
  activityPerUser: number | null;
  averageUserTenure: number | null;
  status: AnalyticsStatus;
  [key: string]: number | string | null | undefined;
}

interface OrganizationAnalyticsRecord {
  tId: string;
  periodType: "summary" | "week" | "month";
  status: AnalyticsStatus;
}

interface OrganizationAnalyticsTenantResult {
  tId: string;
  records: OrganizationAnalyticsRecord[];
  summaryRow: OrganizationAnalyticsSummaryRow | null;
}

interface OrganizationAnalyticsResponse {
  reportBatchId?: string;
  triggered?: boolean;
  selectedWeek?: number;
  weeks?: number[];
  months?: number[];
  records: OrganizationAnalyticsRecord[];
  summaryRow: OrganizationAnalyticsSummaryRow | null;
  results?: OrganizationAnalyticsTenantResult[];
}

interface OrgSummaryResult {
  orgId: string;
  orgName: string;
  tId: string;
  summaryRow: OrganizationAnalyticsSummaryRow | null;
  status: string;
}

interface ChatMonthlyRow {
  year: number;
  month: number;
  type: string;
  sessionCount: number;
  totalTurns: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheCreationTokens: number;
  uniqueUsers: number;
}

interface ChatMonthlyResponse {
  records: ChatMonthlyRow[];
}

const CHAT_TYPE_LABELS: Record<string, string> = {
  brew: "Brew",
  "mindful-minute": "Mindful Minute",
  byb: "BYB",
  "quick-jl": "Quick JL",
  "today-great": "Make Today Great",
};

const mergeChatMonthlyRows = (rows: ChatMonthlyRow[]): ChatMonthlyRow[] => {
  const map = new Map<string, ChatMonthlyRow>();
  for (const row of rows) {
    const key = `${row.year}-${row.month}-${row.type}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...row });
      continue;
    }
    existing.sessionCount += row.sessionCount || 0;
    existing.totalTurns += row.totalTurns || 0;
    existing.totalInputTokens += row.totalInputTokens || 0;
    existing.totalOutputTokens += row.totalOutputTokens || 0;
    existing.totalCacheReadTokens += row.totalCacheReadTokens || 0;
    existing.totalCacheCreationTokens += row.totalCacheCreationTokens || 0;
    existing.uniqueUsers += row.uniqueUsers || 0;
  }
  return [...map.values()].sort(
    (a, b) => a.year - b.year || a.month - b.month || String(a.type).localeCompare(String(b.type)),
  );
};

/** Exact same Current Summary columns as Org Analytics. */
const SUMMARY_COLUMNS: Array<{ key: string; label: string; group: "meta" | "core" | "derived" }> = [
  { key: "orgName", label: "Organization", group: "meta" },
  { key: "tId", label: "tId", group: "meta" },
  { key: "status", label: "Status", group: "meta" },
  { key: "registeredUsers", label: "Registered Users Count", group: "core" },
  { key: "activeUsers", label: "Active Users", group: "core" },
  { key: "repeatUsers", label: "Repeat User", group: "core" },
  { key: "totalActivity", label: "Total Activity", group: "core" },
  { key: "detailedRowsCount", label: "Detailed Rows Count", group: "core" },
  { key: "activePercent", label: "Active%", group: "derived" },
  { key: "repeatPercent", label: "Repeat% (of active)", group: "derived" },
  { key: "activityPerUser", label: "Activity per user", group: "derived" },
];

const SUMMARY_PERCENT_KEYS = new Set(["activePercent", "repeatPercent"]);

const summaryHeaderClass = (group: string) => {
  if (group === "meta") return "bg-gray-100 text-gray-800";
  if (group === "core") return "bg-emerald-100 text-emerald-900";
  return "bg-sky-100 text-sky-900";
};

const getIsoWeek = (date: Date) => {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  return Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
};

const getCurrentIsoWeek = () => getIsoWeek(new Date());

/** ISO weeks that overlap the selected calendar months (completed weeks only for current year). */
const isoWeeksForMonths = (year: number, months: number[]): number[] => {
  const weeks = new Set<number>();
  const thisYear = new Date().getFullYear();
  const maxWeek = year < thisYear ? 53 : year > thisYear ? 0 : Math.max(0, getCurrentIsoWeek() - 1);
  for (const month of months) {
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 0));
    for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      const week = getIsoWeek(d);
      if (week >= 1 && week <= maxWeek) weeks.add(week);
    }
  }
  return [...weeks].sort((a, b) => a - b);
};

/**
 * Calendar lookback ending at year/month (inclusive), grouped by year for API payloads.
 * Used so dashboard 6-month / 3-month charts have data when only one month is selected.
 */
const monthsEndingAtByYear = (
  year: number,
  endMonth: number,
  count: number,
): Array<{ year: number; months: number[] }> => {
  const byYear = new Map<number, number[]>();
  let y = year;
  let m = endMonth;
  for (let i = 0; i < count; i++) {
    const list = byYear.get(y) || [];
    list.push(m);
    byYear.set(y, list);
    m -= 1;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
  }
  return [...byYear.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([yr, mos]) => ({
      year: yr,
      months: [...new Set(mos)].sort((a, b) => a - b),
    }));
};

const formatOrgNumber = (value?: number | null) =>
  value == null || Number.isNaN(Number(value)) ? "0" : Number(value).toLocaleString();

const formatOrgPercent = (value?: number | null) =>
  value == null || Number.isNaN(Number(value)) ? "0%" : `${Math.trunc(Number(value))}%`;

const statusClass = (status: string) => {
  switch (status) {
    case "complete":
      return "bg-green-100 text-green-800";
    case "generating":
    case "processing":
    case "pending":
      return "bg-[#1f00a3]/10 text-[#1f00a3]";
    case "failed":
      return "bg-red-100 text-red-800";
    default:
      return "bg-gray-100 text-gray-800";
  }
};

const renderStatusBadge = (status?: string | null) => {
  const label = status || "—";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${statusClass(label)}`}
    >
      {(label === "generating" || label === "processing" || label === "pending") && (
        <Loader size="sm" variant="primary" inline />
      )}
      {label}
    </span>
  );
};

const CATEGORY_ORDER = ["burnoutRisk", "stress", "belonging", "energy"] as const;

const CATEGORY_TITLES: Record<(typeof CATEGORY_ORDER)[number], string> = {
  burnoutRisk: "Burnout Risk",
  stress: "Stress",
  belonging: "Belonging",
  energy: "Energy",
};

const DRIVER_ORDER = [
  "workPressure",
  "burnoutRisk",
  "lonelinessRisk",
  "stressAnxietyRisk",
  "irritabilityRisk",
  "psychologicalSafety",
  "goodRelationships",
  "positivity",
  "goodMotivation",
  "recovery",
] as const;

const DRIVER_TITLES: Record<(typeof DRIVER_ORDER)[number], string> = {
  workPressure: "Work Pressure",
  burnoutRisk: "Burnout Risk",
  lonelinessRisk: "Loneliness Risk",
  stressAnxietyRisk: "Stress & Anxiety",
  irritabilityRisk: "Irritability",
  psychologicalSafety: "Psychological Safety",
  goodRelationships: "Good Relationships",
  positivity: "Positivity",
  goodMotivation: "Good Motivation",
  recovery: "Recovery",
};

const currentYear = new Date().getFullYear();
const currentMonth = new Date().getMonth() + 1;

const YEAR_OPTIONS = Array.from({ length: 6 }, (_, i) => {
  const y = String(currentYear - i);
  return { value: y, label: y };
});

const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const MONTH_OPTIONS = MONTH_LABELS.map((label, index) => ({
  value: String(index + 1),
  label,
}));

/** Tenants per wellbeing-analytics request (chunked fetching). */
const TENANT_BATCH_SIZE = 25;

const formatMonth = (month: number, year: number) => `${MONTH_LABELS[month - 1] || "—"} ${year}`;

const formatMetric = (value: number | null | undefined) => {
  if (value == null || Number.isNaN(value)) return "0.0";
  return Number(value).toFixed(1);
};

const formatPercent = (value: number | null | undefined) => {
  if (value == null || Number.isNaN(value)) return "0.0%";
  return `${Number(value).toFixed(1)}%`;
};

const formatCount = (value: number | null | undefined) => {
  if (value == null || Number.isNaN(value)) return "0";
  return String(Math.round(Number(value)));
};

const chunk = <T,>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

const COLUMN_INFO: Record<string, string> = {
  wellbeingIndex:
    "Count-weighted average of Brew, Gratitude, and Mindful Minute: (brew×brewCount + gratitude×gratitudeCount + mm×mmCount) ÷ (brewCount+gratitudeCount+mmCount). Brew/Gratitude = mean of non-null values. Mindful Minute = (yes×8 + no×3 + maybe×5.5) ÷ (yes+no+maybe).",
  mm: "Mindful Minute value = mean of (yes×8 + no×3 + maybe×5.5) ÷ (yes+no+maybe) for rows with yes/no/maybe answers that month.",
  effectiveness:
    "Effectiveness % = (count of Helpful) ÷ (Helpful + Not Helpful) × 100. From Feature_Feedback thumbs (likes / dislikes). Shown as 0 when there are no helpful/not-helpful responses that month.",
  starRating:
    'Average in-app star rating for the month (1–5). From Feature_Feedback where feature = "app" (ChatStarRating / app rating UI). Not Brew session averages.',
  starRatingCount: "Count of in-app Feature_Feedback app star ratings (1–5) in the month.",
  orgName: "Organization name for the selected tenant.",
  tId: "Tenant identifier (tId) used to scope analytics for this organization.",
  status: "Org Analytics summary status (complete / generating / failed).",
  registeredUsers: "Registered users count from Org Analytics current summary.",
  activeUsers: "Active users from Org Analytics current summary.",
  repeatUsers: "Repeat users from Org Analytics current summary.",
  totalActivity: "Total activity from Org Analytics current summary.",
  detailedRowsCount: "Detailed rows count from Org Analytics current summary.",
  activePercent: "Active% = Active Users ÷ Registered Users × 100.",
  repeatPercent: "Repeat% (of active) = Repeat Users ÷ Active Users × 100.",
  activityPerUser: "Activity per user from Org Analytics current summary.",
};

function ColumnInfoIcon({ info }: { info: string }) {
  const [tip, setTip] = useState<{ top: number; left: number } | null>(null);

  return (
    <span className="relative ml-1 inline-flex align-middle">
      <button
        type="button"
        className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-current/40 text-[9px] font-bold leading-none opacity-60 hover:opacity-100 focus:opacity-100 focus:outline-none"
        aria-label={info}
        onMouseEnter={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const width = 288;
          const padding = 8;
          const centerX = rect.left + rect.width / 2;
          const left = Math.min(
            Math.max(centerX, padding + width / 2),
            window.innerWidth - padding - width / 2,
          );
          setTip({ top: rect.bottom + 6, left });
        }}
        onMouseLeave={() => setTip(null)}
        onFocus={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const width = 288;
          const padding = 8;
          const centerX = rect.left + rect.width / 2;
          const left = Math.min(
            Math.max(centerX, padding + width / 2),
            window.innerWidth - padding - width / 2,
          );
          setTip({ top: rect.bottom + 6, left });
        }}
        onBlur={() => setTip(null)}
      >
        i
      </button>
      {tip && (
        <span
          role="tooltip"
          className="pointer-events-none fixed z-[100] w-72 -translate-x-1/2 whitespace-normal break-words rounded-md bg-gray-900 px-2.5 py-1.5 text-left text-[11px] font-normal normal-case leading-snug text-white shadow-lg"
          style={{ top: tip.top, left: tip.left }}
        >
          {info}
        </span>
      )}
    </span>
  );
}

function HeaderWithInfo({ label, infoKey }: { label: string; infoKey: string }) {
  return (
    <span className="inline-flex items-center">
      {label}
      <ColumnInfoIcon info={COLUMN_INFO[infoKey] || `How ${label} is calculated.`} />
    </span>
  );
}

export default function WellbeingAnalyticsPage() {
  const router = useRouter();
  const { isAuthenticated } = useAppSelector((state) => state.auth);
  const requestRef = useRef(0);

  const [platformOptions, setPlatformOptions] = useState<{ key: string; name: string }[]>([]);
  const [organisationOptions, setOrganisationOptions] = useState<OrganizationOption[]>([]);
  const [platform, setPlatform] = useState("");
  const [tenantIds, setTenantIds] = useState<string[]>([]);
  const [year, setYear] = useState(String(currentYear));
  const [months, setMonths] = useState<string[]>([String(currentMonth)]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [officeLocations, setOfficeLocations] = useState<string[]>([]);
  const [departmentOptions, setDepartmentOptions] = useState<string[]>([]);
  const [officeLocationOptions, setOfficeLocationOptions] = useState<string[]>([]);
  const [loadingAttributes, setLoadingAttributes] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [rows, setRows] = useState<WellbeingMonthRow[]>([]);
  const [departmentRows, setDepartmentRows] = useState<WellbeingMonthRow[]>([]);
  const [locationRows, setLocationRows] = useState<WellbeingMonthRow[]>([]);
  const [departmentTableSearch, setDepartmentTableSearch] = useState("");
  const [locationTableSearch, setLocationTableSearch] = useState("");
  const [driverRows, setDriverRows] = useState<DriverMonthRow[]>([]);
  const [categoryRows, setCategoryRows] = useState<CategoryMonthRow[]>([]);
  const [featureUsageRows, setFeatureUsageRows] = useState<FeatureUsageRow[]>([]);
  const [personalizationRows, setPersonalizationRows] = useState<PersonalizationUserRow[]>([]);
  const [departmentWiBars, setDepartmentWiBars] = useState<WiBreakdownBar[]>([]);
  const [locationWiBars, setLocationWiBars] = useState<WiBreakdownBar[]>([]);
  const [orgSummaryRows, setOrgSummaryRows] = useState<OrgSummaryResult[]>([]);
  const [orgPeriodSummaryRows, setOrgPeriodSummaryRows] = useState<OrgSummaryResult[]>([]);
  const [mauMonthlyRows, setMauMonthlyRows] = useState<
    Array<{ year: number; month: number; activeUsers: number }>
  >([]);
  const [chatMonthlyRows, setChatMonthlyRows] = useState<ChatMonthlyRow[]>([]);
  const [safetySituationRows, setSafetySituationRows] = useState<ChatMonthlyRow[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [tenantBatchProgress, setTenantBatchProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);

  const selectedOrgs = useMemo(
    () => organisationOptions.filter((org) => tenantIds.includes(org._id) && org.tId),
    [organisationOptions, tenantIds],
  );

  const exportTenantLabel = useMemo(() => {
    if (selectedOrgs.length === 1) return selectedOrgs[0].name;
    const selectable = organisationOptions.filter((org) => org.tId && !org.inactive);
    if (selectedOrgs.length > 1 && selectedOrgs.length === selectable.length) return "All";
    if (selectedOrgs.length > 1) return `${selectedOrgs.length}_Tenants`;
    return "Tenant";
  }, [selectedOrgs, organisationOptions]);

  const orgNameByTid = useMemo(() => {
    const map = new Map<string, string>();
    for (const org of organisationOptions) {
      if (org.tId) map.set(org.tId, org.name);
    }
    return map;
  }, [organisationOptions]);

  const tenantOptions = useMemo(
    () =>
      organisationOptions.map((org) => ({
        value: org._id,
        label: org.inactive ? `${org.name} (Inactive)` : org.name,
        secondaryLabel: org.tId ? `tId: ${org.tId}` : "tId: —",
        disabled: Boolean(org.inactive) || !org.tId,
      })),
    [organisationOptions],
  );

  const monthOptions = useMemo(() => {
    const selectedYear = Number(year) || currentYear;
    const maxMonth =
      selectedYear < currentYear ? 12 : selectedYear > currentYear ? 0 : currentMonth;
    return MONTH_OPTIONS.filter((option) => Number(option.value) <= maxMonth);
  }, [year]);

  useEffect(() => {
    const allowed = new Set(monthOptions.map((option) => option.value));
    setMonths((prev) => {
      const next = prev.filter((value) => allowed.has(value));
      if (next.length > 0) return next;
      const fallback = monthOptions[monthOptions.length - 1]?.value;
      return fallback ? [fallback] : [];
    });
  }, [monthOptions]);

  const fetchPlatforms = async () => {
    try {
      const data = await get<{ key: string; name: string }[]>("/admin/platform-data");
      if (data) setPlatformOptions(data);
    } catch (e) {
      console.error("Error fetching platforms:", e);
    }
  };

  const fetchOrganisations = async (platformKey: string) => {
    if (!platformKey) {
      setOrganisationOptions([]);
      return;
    }
    try {
      const data = await get<OrganizationOption[]>(`/admin/organization/${platformKey}`);
      if (data) {
        setOrganisationOptions(
          data.map((org) => ({
            _id: org._id,
            name: org.name,
            tId: org.tId,
            inactive: Boolean(org.inactive),
          })),
        );
      }
    } catch (e) {
      console.error("Error fetching organizations:", e);
      setOrganisationOptions([]);
    }
  };

  useEffect(() => {
    if (!isAuthenticated) {
      router.push(ROUTES.LOGIN);
      return;
    }
    fetchPlatforms();
  }, [isAuthenticated, router]);

  const fetchUserAttributes = useCallback(
    async (platformKey: string, orgs: OrganizationOption[]) => {
      if (!platformKey || orgs.length === 0) {
        setDepartmentOptions([]);
        setOfficeLocationOptions([]);
        setDepartments([]);
        setOfficeLocations([]);
        return;
      }
      setLoadingAttributes(true);
      try {
        const data = await post<{ departments: string[]; officeLocations: string[] }>(
          "/admin/organization-user-attributes",
          {
            platformKey,
            tIds: orgs.map((org) => org.tId),
          },
        );
        const nextDepartments = data?.departments || [];
        const nextLocations = data?.officeLocations || [];
        setDepartmentOptions(nextDepartments);
        setOfficeLocationOptions(nextLocations);
        setDepartments((prev) => prev.filter((value) => nextDepartments.includes(value)));
        setOfficeLocations((prev) => prev.filter((value) => nextLocations.includes(value)));
      } catch (e) {
        console.error("Error fetching user attributes:", e);
        setDepartmentOptions([]);
        setOfficeLocationOptions([]);
        setDepartments([]);
        setOfficeLocations([]);
      } finally {
        setLoadingAttributes(false);
      }
    },
    [],
  );

  useEffect(() => {
    setTenantIds([]);
    setDepartments([]);
    setOfficeLocations([]);
    setDepartmentOptions([]);
    setOfficeLocationOptions([]);
    setOrganisationOptions([]);
    setRows([]);
    setDepartmentRows([]);
    setLocationRows([]);
    setDriverRows([]);
    setCategoryRows([]);
    setFeatureUsageRows([]);
    setPersonalizationRows([]);
    setDepartmentWiBars([]);
    setLocationWiBars([]);
    setOrgSummaryRows([]);
    setOrgPeriodSummaryRows([]);
    setMauMonthlyRows([]);
    setChatMonthlyRows([]);
    setSafetySituationRows([]);
    setHasLoaded(false);
    if (platform) fetchOrganisations(platform);
  }, [platform]);

  useEffect(() => {
    if (!platform || selectedOrgs.length === 0) {
      setDepartmentOptions([]);
      setOfficeLocationOptions([]);
      setDepartments([]);
      setOfficeLocations([]);
      return;
    }
    fetchUserAttributes(platform, selectedOrgs);
  }, [platform, selectedOrgs, fetchUserAttributes]);

  const mapRecords = useCallback(
    (records: WellbeingAnalyticsRecord[]): WellbeingMonthRow[] =>
      records.map((record) => ({
        id: `${record.tId}-${record.department || record.officeLocation || "org"}-${record.year}-${record.month}`,
        orgName: orgNameByTid.get(record.tId) || record.tId,
        tId: record.tId,
        department: record.department,
        officeLocation: record.officeLocation ?? null,
        month: record.month,
        year: record.year,
        wellbeingIndex: record.wellbeingIndex,
        brew: record.brew,
        brewCount: record.brewCount,
        starRating: record.starRating ?? null,
        starRatingCount: record.starRatingCount ?? null,
        stressBustersStartCount: record.stressBustersStartCount ?? null,
        gratitude: record.gratitude,
        gratitudeCount: record.gratitudeCount,
        mm: record.mm,
        mmCount: record.mmCount,
        totalCount: record.totalCount,
        helpful: record.helpful,
        notHelpful: record.notHelpful,
        effectiveness:
          record.effectiveness != null
            ? record.effectiveness
            : record.helpful != null &&
                record.notHelpful != null &&
                record.helpful + record.notHelpful > 0
              ? Number(((record.helpful / (record.helpful + record.notHelpful)) * 100).toFixed(1))
              : null,
        userCount: record.userCount ?? null,
        usersWithData: record.usersWithData ?? null,
      })),
    [orgNameByTid],
  );

  const mapDriverRecords = useCallback(
    (records: EmotionalDriverAnalyticsRecord[]): DriverMonthRow[] => {
      const byKey = new Map<string, DriverMonthRow>();
      for (const record of records) {
        const id = `${record.platformKey}-${record.tId}-${record.year}-${record.month}`;
        const existing = byKey.get(id) || {
          id,
          platformKey: record.platformKey,
          orgName: orgNameByTid.get(record.tId) || record.tId,
          tId: record.tId,
          month: record.month,
          year: record.year,
          userCount: record.userCount,
          drivers: {},
        };
        existing.userCount = record.userCount;
        existing.drivers[record.driverKey] = {
          title: record.driverTitle,
          avgScore: record.avgScore,
          usersWithData: record.usersWithData,
        };
        byKey.set(id, existing);
      }
      return [...byKey.values()].sort(
        (a, b) => a.orgName.localeCompare(b.orgName) || a.month - b.month,
      );
    },
    [orgNameByTid],
  );

  const mapCategoryRecords = useCallback(
    (records: EmotionalCategoryAnalyticsRecord[]): CategoryMonthRow[] => {
      const byKey = new Map<string, CategoryMonthRow>();
      for (const record of records) {
        const id = `${record.platformKey}-${record.tId}-${record.year}-${record.month}-category`;
        const existing = byKey.get(id) || {
          id,
          platformKey: record.platformKey,
          orgName: orgNameByTid.get(record.tId) || record.tId,
          tId: record.tId,
          month: record.month,
          year: record.year,
          userCount: record.userCount,
          categories: {},
        };
        existing.userCount = record.userCount;
        existing.categories[record.categoryKey] = {
          title: record.categoryTitle,
          polarity: record.polarity,
          avgScore: record.avgScore,
          usersWithData: record.usersWithData,
          usersAtOrAboveThreshold: record.usersAtOrAboveThreshold,
          pctAtOrAboveThreshold: record.pctAtOrAboveThreshold,
          suppressed: record.suppressed,
        };
        byKey.set(id, existing);
      }
      return [...byKey.values()].sort(
        (a, b) => a.orgName.localeCompare(b.orgName) || a.month - b.month,
      );
    },
    [orgNameByTid],
  );

  const mapFeatureUsageRecords = useCallback(
    (records: FeatureUsageAnalyticsRecord[]): FeatureUsageRow[] =>
      records
        .map((record) => ({
          id: `${record.platformKey}-${record.tId}-${record.year}-${record.month}-${record.page}`,
          platformKey: record.platformKey,
          orgName: orgNameByTid.get(record.tId) || record.tId,
          tId: record.tId,
          month: record.month,
          year: record.year,
          page: record.page,
          label: record.label,
          usersWithFeature: record.usersWithFeature,
          totalViews: record.totalViews,
          userCount: record.userCount,
        }))
        .sort(
          (a, b) =>
            a.orgName.localeCompare(b.orgName) ||
            a.month - b.month ||
            b.usersWithFeature - a.usersWithFeature ||
            a.label.localeCompare(b.label),
        ),
    [orgNameByTid],
  );

  const mapPersonalizationRecords = useCallback(
    (records: PersonalizationAnalyticsRecord[]): PersonalizationUserRow[] =>
      records
        .map((record) => ({
          id: `${record.platformKey}-${record.tId}-${record.employeeId}`,
          platformKey: record.platformKey,
          orgName: orgNameByTid.get(record.tId) || record.orgName || record.tId,
          tId: record.tId,
          employeeId: record.employeeId,
          email: record.email,
          department: record.department,
          officeLocation: record.officeLocation,
          aiProfileSet: record.aiProfileSet,
          aiProfileLastUpdated: record.aiProfileLastUpdated,
          aiProfileAnsweredCount: record.aiProfileAnsweredCount,
          aiProfileQ1Answered: record.aiProfileQ1Answered,
          aiProfileQ2Answered: record.aiProfileQ2Answered,
          aiProfileQ3Answered: record.aiProfileQ3Answered,
          aiProfileQ4Answered: record.aiProfileQ4Answered,
          aiProfileQ5Answered: record.aiProfileQ5Answered,
          aiProfileQ6Answered: record.aiProfileQ6Answered,
          aiProfileQ7Answered: record.aiProfileQ7Answered,
          notificationDays: record.notificationDays,
          notificationDaysCount: record.notificationDaysCount,
          notificationDiDaysCount: record.notificationDiDaysCount,
          notificationFrDaysCount: record.notificationFrDaysCount,
          notificationDiEnabled: record.notificationDiEnabled,
          notificationFrEnabled: record.notificationFrEnabled,
          diMonday: record.diMonday,
          diTuesday: record.diTuesday,
          diWednesday: record.diWednesday,
          diThursday: record.diThursday,
          diFriday: record.diFriday,
          frMonday: record.frMonday,
          frWednesday: record.frWednesday,
          frFriday: record.frFriday,
          pwaDiTue: record.pwaDiTue,
          pwaDiWed: record.pwaDiWed,
          pwaDiThu: record.pwaDiThu,
          pwaDiFri: record.pwaDiFri,
          pwaDailySuggestion: record.pwaDailySuggestion,
          pwaMwf: record.pwaMwf,
          pwaByb: record.pwaByb,
          pwaHappyGoal: record.pwaHappyGoal,
        }))
        .sort(
          (a, b) =>
            a.orgName.localeCompare(b.orgName) ||
            Number(b.aiProfileSet) - Number(a.aiProfileSet) ||
            b.aiProfileAnsweredCount - a.aiProfileAnsweredCount ||
            a.email.localeCompare(b.email),
        ),
    [orgNameByTid],
  );

  /** Wellbeing table shows only the user-selected months; dashboard keeps lookback rows. */
  const tableRows = useMemo(() => {
    const selected = new Set(months.map(Number));
    const yearNum = Number(year) || currentYear;
    return rows.filter((row) => row.year === yearNum && selected.has(row.month));
  }, [rows, months, year]);

  /** Department table — one summed row per unique department across selected months. */
  const departmentTableRowsAll = useMemo(() => {
    const selected = new Set(months.map(Number));
    const yearNum = Number(year) || currentYear;
    const periodRows = departmentRows.filter(
      (row) => row.year === yearNum && selected.has(row.month),
    );
    return sumWellbeingRowsByAttribute(periodRows, "department");
  }, [departmentRows, months, year]);

  const departmentTableRows = useMemo(() => {
    const q = departmentTableSearch.trim().toLowerCase();
    if (!q) return departmentTableRowsAll;
    return departmentTableRowsAll.filter((row) =>
      String(row.department || "Unassigned")
        .toLowerCase()
        .includes(q),
    );
  }, [departmentTableRowsAll, departmentTableSearch]);

  /** Location table — one summed row per unique location across selected months. */
  const locationTableRowsAll = useMemo(() => {
    const selected = new Set(months.map(Number));
    const yearNum = Number(year) || currentYear;
    const periodRows = locationRows.filter(
      (row) => row.year === yearNum && selected.has(row.month),
    );
    return sumWellbeingRowsByAttribute(periodRows, "officeLocation");
  }, [locationRows, months, year]);

  const locationTableRows = useMemo(() => {
    const q = locationTableSearch.trim().toLowerCase();
    if (!q) return locationTableRowsAll;
    return locationTableRowsAll.filter((row) =>
      String(row.officeLocation || "Unassigned")
        .toLowerCase()
        .includes(q),
    );
  }, [locationTableRowsAll, locationTableSearch]);

  /** Feature usage table shows only selected months; dashboard keeps 6-month lookback. */
  const featureUsageTableRows = useMemo(() => {
    const selected = new Set(months.map(Number));
    const yearNum = Number(year) || currentYear;
    return featureUsageRows.filter((row) => row.year === yearNum && selected.has(row.month));
  }, [featureUsageRows, months, year]);

  /** Emotional tables show selected months only; dashboard Type 4 trends keep 6-month lookback. */
  const driverTableRows = useMemo(() => {
    const selected = new Set(months.map(Number));
    const yearNum = Number(year) || currentYear;
    return driverRows.filter((row) => row.year === yearNum && selected.has(row.month));
  }, [driverRows, months, year]);

  const categoryTableRows = useMemo(() => {
    const selected = new Set(months.map(Number));
    const yearNum = Number(year) || currentYear;
    return categoryRows.filter((row) => row.year === yearNum && selected.has(row.month));
  }, [categoryRows, months, year]);

  const wellbeingTableTotals = useMemo(() => computeWellbeingTableTotals(tableRows), [tableRows]);

  const departmentTableTotals = useMemo(
    () => computeWellbeingTableTotals(departmentTableRows),
    [departmentTableRows],
  );

  const locationTableTotals = useMemo(
    () => computeWellbeingTableTotals(locationTableRows),
    [locationTableRows],
  );

  const driverTableTotals = useMemo(() => {
    if (!driverTableRows.length) return null;
    const drivers: Record<string, { avgScore: number | null; usersWithData: number }> = {};
    for (const key of DRIVER_ORDER) {
      // Weighted avg = Σ(avgScore × usersWithData) / Σ(usersWithData)
      // Same method as Brew total and 4-category Total.
      // Weighted avg: ((s1×n1)+(s2×n2)+…) ÷ (n1+n2+…) — not a plain mean of scores.
      let scoreWeighted = 0;
      let usersWithData = 0;
      for (const row of driverTableRows) {
        const metric = row.drivers[key];
        if (!metric) continue;
        const count = Number(metric.usersWithData) || 0;
        if (metric.avgScore == null || count <= 0) continue;
        scoreWeighted += metric.avgScore * count;
        usersWithData += count;
      }
      drivers[key] = {
        avgScore: usersWithData > 0 ? Number((scoreWeighted / usersWithData).toFixed(2)) : null,
        usersWithData,
      };
    }
    const orgUsersByTid = new Map<string, number>();
    for (const row of driverTableRows) {
      orgUsersByTid.set(row.tId, Math.max(orgUsersByTid.get(row.tId) || 0, row.userCount || 0));
    }
    let orgUsers = 0;
    for (const count of orgUsersByTid.values()) orgUsers += count;
    return { drivers, orgUsers };
  }, [driverTableRows]);

  const categoryTableTotals = useMemo(() => {
    if (!categoryTableRows.length) return null;
    const categories: Record<
      string,
      {
        avgScore: number | null;
        usersWithData: number;
        usersAtOrAboveThreshold: number;
        pctAtOrAboveThreshold: number | null;
      }
    > = {};
    for (const key of CATEGORY_ORDER) {
      // Weighted avg = Σ(avgScore × usersWithData) / Σ(usersWithData)
      // Same method as Brew total: Σ(Brew × Brew Count) / Σ(Brew Count).
      // Weighted avg: ((s1×n1)+(s2×n2)+…) ÷ (n1+n2+…) — not a plain mean of scores.
      let scoreWeighted = 0;
      let usersWithData = 0;
      let atOrAbove = 0;
      for (const row of categoryTableRows) {
        const metric = row.categories[key];
        if (!metric) continue;
        const count = Number(metric.usersWithData) || 0;
        if (metric.avgScore == null || count <= 0) continue;
        scoreWeighted += metric.avgScore * count;
        usersWithData += count;
        atOrAbove += metric.usersAtOrAboveThreshold || 0;
      }
      categories[key] = {
        avgScore: usersWithData > 0 ? Number((scoreWeighted / usersWithData).toFixed(2)) : null,
        usersWithData,
        usersAtOrAboveThreshold: atOrAbove,
        pctAtOrAboveThreshold:
          usersWithData >= 10 ? Number(((atOrAbove / usersWithData) * 100).toFixed(1)) : null,
      };
    }
    const orgUsersByTid = new Map<string, number>();
    for (const row of categoryTableRows) {
      orgUsersByTid.set(row.tId, Math.max(orgUsersByTid.get(row.tId) || 0, row.userCount || 0));
    }
    let orgUsers = 0;
    for (const count of orgUsersByTid.values()) orgUsers += count;
    return { categories, orgUsers };
  }, [categoryTableRows]);

  const getWellbeingMonthlyExcelPayload = useCallback((): WellbeingMonthlyExcelInput => {
    const now = new Date();
    const monthShort = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    const sanitize = (value: string, fallback: string) =>
      String(value || "")
        .replace(/\(Inactive\)/gi, "")
        .replace(/[^A-Za-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "") || fallback;
    const platformLabel =
      platformOptions.find((p) => p.key === platform)?.name || platform || "Platform";
    const fileName = `Joye_WI_${sanitize(platformLabel, "Platform")}_${sanitize(exportTenantLabel, "Tenant")}_${now.getFullYear()}_${monthShort[now.getMonth()]}_${String(now.getDate()).padStart(2, "0")}_${String(now.getHours()).padStart(2, "0")}_${String(now.getMinutes()).padStart(2, "0")}.xlsx`;
    const hasEmotionalHealth = driverTableRows.length > 0 || categoryTableRows.length > 0;
    return {
      fileName,
      rows: tableRows.map((row) => ({
        orgName: row.orgName,
        tId: row.tId,
        monthLabel: formatMonth(row.month, row.year),
        wellbeingIndex: row.wellbeingIndex,
      })),
      totals: wellbeingTableTotals ? { wellbeingIndex: wellbeingTableTotals.wellbeingIndex } : null,
      emotionalHealth: hasEmotionalHealth
        ? {
            driverKeys: DRIVER_ORDER,
            driverTitles: DRIVER_TITLES,
            driverRows: driverTableRows.map((row) => ({
              platformKey: row.platformKey,
              orgName: row.orgName,
              tId: row.tId,
              monthLabel: formatMonth(row.month, row.year),
              userCount: row.userCount,
              drivers: Object.fromEntries(
                DRIVER_ORDER.map((key) => [
                  key,
                  {
                    avgScore: row.drivers[key]?.avgScore ?? null,
                    usersWithData: row.drivers[key]?.usersWithData ?? 0,
                  },
                ]),
              ),
            })),
            driverTotals: driverTableTotals,
            categoryKeys: CATEGORY_ORDER,
            categoryTitles: CATEGORY_TITLES,
            categoryRows: categoryTableRows.map((row) => ({
              platformKey: row.platformKey,
              orgName: row.orgName,
              tId: row.tId,
              monthLabel: formatMonth(row.month, row.year),
              userCount: row.userCount,
              categories: Object.fromEntries(
                CATEGORY_ORDER.map((key) => [
                  key,
                  {
                    avgScore: row.categories[key]?.avgScore ?? null,
                    usersWithData: row.categories[key]?.usersWithData ?? 0,
                    usersAtOrAboveThreshold: row.categories[key]?.usersAtOrAboveThreshold ?? 0,
                    pctAtOrAboveThreshold: row.categories[key]?.pctAtOrAboveThreshold ?? null,
                  },
                ]),
              ),
            })),
            categoryTotals: categoryTableTotals,
          }
        : null,
    };
  }, [
    platform,
    platformOptions,
    exportTenantLabel,
    year,
    tableRows,
    wellbeingTableTotals,
    driverTableRows,
    driverTableTotals,
    categoryTableRows,
    categoryTableTotals,
  ]);

  const handleWellbeingMonthlyExportError = useCallback((message: string) => {
    setError(message);
  }, []);

  const featureUsageTableTotals = useMemo(() => {
    if (!featureUsageTableRows.length) return null;
    let usersWithFeature = 0;
    let totalViews = 0;
    let hasViews = false;
    const orgUsersByTid = new Map<string, number>();
    for (const row of featureUsageTableRows) {
      usersWithFeature += row.usersWithFeature || 0;
      if (row.totalViews != null) {
        totalViews += row.totalViews;
        hasViews = true;
      }
      orgUsersByTid.set(row.tId, Math.max(orgUsersByTid.get(row.tId) || 0, row.userCount || 0));
    }
    let orgUsers = 0;
    for (const count of orgUsersByTid.values()) orgUsers += count;
    return {
      usersWithFeature,
      totalViews: hasViews ? totalViews : null,
      orgUsers,
    };
  }, [featureUsageTableRows]);

  /** Personalize page adoption from Feature usage (selected months) for the settings-set counter. */
  const personalizePageUsage = useMemo(() => {
    let users = 0;
    let views = 0;
    let hasViews = false;
    for (const row of featureUsageTableRows) {
      if (row.page !== "personalize") continue;
      users += row.usersWithFeature || 0;
      if (row.totalViews != null) {
        views += row.totalViews;
        hasViews = true;
      }
    }
    return { users, views: hasViews ? views : null };
  }, [featureUsageTableRows]);

  /** Pivot chat sessions: month rows × chat-type columns. */
  const pivotChatMonthly = useCallback((rows: ChatMonthlyRow[]) => {
    const typeSet = new Set<string>();
    const monthMap = new Map<
      string,
      { year: number; month: number; label: string; byType: Record<string, ChatMonthlyRow> }
    >();
    for (const row of rows) {
      const type = String(row.type || "unknown");
      typeSet.add(type);
      const key = `${row.year}-${String(row.month).padStart(2, "0")}`;
      const existing = monthMap.get(key) || {
        year: row.year,
        month: row.month,
        label: formatMonth(row.month, row.year),
        byType: {},
      };
      existing.byType[type] = row;
      monthMap.set(key, existing);
    }
    return {
      types: [...typeSet].sort((a, b) => a.localeCompare(b)),
      months: [...monthMap.values()].sort((a, b) => a.year - b.year || a.month - b.month),
    };
  }, []);

  const chatMonthlyPivot = useMemo(
    () => pivotChatMonthly(chatMonthlyRows),
    [chatMonthlyRows, pivotChatMonthly],
  );

  const safetySituationPivot = useMemo(
    () => pivotChatMonthly(safetySituationRows),
    [safetySituationRows, pivotChatMonthly],
  );

  const summaryTotalsRow = useMemo(() => {
    if (!orgSummaryRows.length) return null;

    let registeredUsers = 0;
    let activeUsers = 0;
    let repeatUsers = 0;
    let totalActivity = 0;
    let detailedRowsCount = 0;

    for (const row of orgSummaryRows) {
      const summary = row.summaryRow;
      if (!summary) continue;
      registeredUsers += summary.registeredUsers ?? 0;
      activeUsers += summary.activeUsers ?? 0;
      repeatUsers += summary.repeatUsers ?? 0;
      totalActivity += summary.totalActivity ?? 0;
      detailedRowsCount += summary.detailedRowsCount ?? 0;
    }

    return {
      orgName: "Total",
      tId: "—",
      status: "—",
      registeredUsers,
      activeUsers,
      repeatUsers,
      totalActivity,
      detailedRowsCount,
      activePercent: registeredUsers > 0 ? Math.trunc((activeUsers / registeredUsers) * 100) : 0,
      repeatPercent: activeUsers > 0 ? Math.trunc((repeatUsers / activeUsers) * 100) : 0,
      activityPerUser:
        repeatUsers > 0 ? Number(((totalActivity - activeUsers) / repeatUsers).toFixed(2)) : 0,
    } as Record<string, string | number | null>;
  }, [orgSummaryRows]);

  const orgSummaryCellValue = (row: OrgSummaryResult, key: string): string | number | null => {
    if (key === "orgName") return row.orgName;
    if (key === "tId") return row.tId;
    if (key === "status") return row.status;
    const value = row.summaryRow?.[key];
    if (value == null || typeof value === "object") return null;
    return value as string | number;
  };

  const formatOrgSummaryCell = (key: string, value: string | number | null) => {
    if (key === "status" && typeof value === "string") return value;
    if (key === "orgName" || key === "tId" || key === "status") {
      if (value == null || value === "") return "—";
      return String(value);
    }
    if (value == null || value === "") {
      if (SUMMARY_PERCENT_KEYS.has(key)) return formatOrgPercent(0);
      if (key === "activityPerUser") return "0.00";
      return formatOrgNumber(0);
    }
    if (typeof value === "string") return value;
    if (SUMMARY_PERCENT_KEYS.has(key)) return formatOrgPercent(value);
    if (key === "activityPerUser") return Number(value).toFixed(2);
    return formatOrgNumber(value);
  };

  const handleLoad = useCallback(async () => {
    setError("");
    if (!platform || selectedOrgs.length === 0 || !year || months.length === 0) {
      setError("Select platform, one or more tenants, year, and at least one month");
      return;
    }

    const requestId = ++requestRef.current;
    setLoading(true);
    setRows([]);
    setDepartmentRows([]);
    setLocationRows([]);
    setDriverRows([]);
    setCategoryRows([]);
    setFeatureUsageRows([]);
    setPersonalizationRows([]);
    setDepartmentWiBars([]);
    setLocationWiBars([]);
    setOrgSummaryRows([]);
    setOrgPeriodSummaryRows([]);
    setMauMonthlyRows([]);
    setChatMonthlyRows([]);
    setSafetySituationRows([]);
    setHasLoaded(true);

    const batches = chunk(selectedOrgs, TENANT_BATCH_SIZE);
    const allRecords: WellbeingAnalyticsRecord[] = [];
    const allDepartmentRecords: WellbeingAnalyticsRecord[] = [];
    const allPersonalizationRecords: PersonalizationAnalyticsRecord[] = [];
    const allLocationRecords: WellbeingAnalyticsRecord[] = [];
    const allDriverRecords: EmotionalDriverAnalyticsRecord[] = [];
    const allCategoryRecords: EmotionalCategoryAnalyticsRecord[] = [];
    const allFeatureUsageRecords: FeatureUsageAnalyticsRecord[] = [];
    const allOrgSummary: OrgSummaryResult[] = [];
    const allOrgPeriodSummary: OrgSummaryResult[] = [];
    const allMauMonthly = new Map<string, number>();
    const allChatMonthly: ChatMonthlyRow[] = [];
    const allSafetySituation: ChatMonthlyRow[] = [];
    const selectedMonths = months.map(Number).sort((a, b) => a - b);
    const yearNum = Number(year) || currentYear;
    // Dashboard charts need up to 6 months ending at the selected month (incl. prior year).
    const endMonth = selectedMonths[selectedMonths.length - 1];
    const startMonth = selectedMonths[0];
    const wellbeingLookbackByYear = monthsEndingAtByYear(yearNum, endMonth, 6);
    // Feature usage: keep 6-month lookback for Effectiveness/Personalize, and include every
    // selected month so Top Features matches the selected duration.
    const featureLookbackByYear = (() => {
      const byYear = new Map<number, Set<number>>();
      for (const slot of wellbeingLookbackByYear) {
        byYear.set(slot.year, new Set(slot.months));
      }
      const selected = byYear.get(yearNum) || new Set<number>();
      for (const m of selectedMonths) selected.add(m);
      byYear.set(yearNum, selected);
      return [...byYear.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([yr, mos]) => ({
          year: yr,
          months: [...mos].sort((a, b) => a - b),
        }));
    })();
    // Lifetime MAU = year-to-date (all months through now for current year; full year for past).
    const lifetimeMonths =
      yearNum < currentYear
        ? Array.from({ length: 12 }, (_, i) => i + 1)
        : yearNum > currentYear
          ? []
          : Array.from({ length: currentMonth }, (_, i) => i + 1);
    const chatStartDate = `${yearNum}-${String(startMonth).padStart(2, "0")}-01`;
    const chatEndDay = new Date(Date.UTC(yearNum, endMonth, 0)).getUTCDate();
    const chatEndDate = `${yearNum}-${String(endMonth).padStart(2, "0")}-${String(chatEndDay).padStart(2, "0")}`;
    let completedTenants = 0;

    /** Absorb monthly actives; optionally only one calendar month (chart chunks). */
    const absorbMauMonthActives = (
      summary: OrganizationAnalyticsSummaryRow | null | undefined,
      forYear: number,
      onlyMonth?: number,
    ) => {
      if (!summary) return;
      const monthsToRead =
        onlyMonth != null ? [onlyMonth] : Array.from({ length: 12 }, (_, i) => i + 1);
      for (const m of monthsToRead) {
        const raw = summary[`m${m} Active`];
        if (typeof raw !== "number") continue;
        const key = `${forYear}-${m}`;
        allMauMonthly.set(key, (allMauMonthly.get(key) || 0) + raw);
      }
    };

    const mapOrgSummaryResults = (
      response: OrganizationAnalyticsResponse | null,
      batch: typeof selectedOrgs,
    ): OrgSummaryResult[] => {
      if (!response) return [];
      const byTid = new Map((response.results || []).map((result) => [result.tId, result]));
      return batch.map((org) => {
        const result = byTid.get(org.tId);
        const summaryRow = result?.summaryRow ?? (batch.length === 1 ? response.summaryRow : null);
        const summaryRecord = (result?.records || response.records || []).find(
          (record) => record.tId === org.tId && record.periodType === "summary",
        );
        return {
          orgId: org._id,
          orgName: org.name,
          tId: org.tId,
          summaryRow,
          status: summaryRow?.status || summaryRecord?.status || "—",
        };
      });
    };

    try {
      for (let i = 0; i < batches.length; i++) {
        if (requestId !== requestRef.current) return;

        if (batches.length > 1) {
          setTenantBatchProgress({ current: i + 1, total: batches.length });
        }

        const batch = batches[i];
        const tIds = batch.map((org) => org.tId);
        const attributeFilters = {
          ...(departments.length ? { departments } : {}),
          ...(officeLocations.length ? { officeLocations } : {}),
        };

        const wellbeingRequests = wellbeingLookbackByYear.map((slot) =>
          post<WellbeingAnalyticsResponse>("/admin/wellbeing-analytics", {
            platformKey: platform,
            tIds,
            year: slot.year,
            months: slot.months,
            viewMode: "organization",
            ...attributeFilters,
          }),
        );

        const featureUsageRequests = featureLookbackByYear.map((slot) =>
          post<FeatureUsageAnalyticsResponse>("/admin/feature-usage-analytics", {
            platformKey: platform,
            tIds,
            year: slot.year,
            months: slot.months,
            ...attributeFilters,
          }),
        );

        // Same 6-month lookback as wellbeing — Type 4 risk/driver trend lines need prior months.
        const emotionalLookbackRequests = wellbeingLookbackByYear.map((slot) =>
          post<EmotionalDriverAnalyticsResponse>("/admin/emotional-drivers-analytics", {
            platformKey: platform,
            tIds,
            year: slot.year,
            months: slot.months,
            ...attributeFilters,
          }),
        );

        const periodWiPayload = {
          platformKey: platform,
          tIds,
          year: yearNum,
          months: selectedMonths,
          ...attributeFilters,
        };

        const requests: [
          Promise<WellbeingAnalyticsResponse[]>,
          Promise<EmotionalDriverAnalyticsResponse[]>,
          Promise<FeatureUsageAnalyticsResponse[]>,
          Promise<WellbeingAnalyticsResponse>,
          Promise<WellbeingAnalyticsResponse>,
          Promise<PersonalizationAnalyticsResponse>,
        ] = [
          Promise.all(wellbeingRequests),
          Promise.all(emotionalLookbackRequests),
          Promise.all(featureUsageRequests),
          post<WellbeingAnalyticsResponse>("/admin/wellbeing-analytics", {
            ...periodWiPayload,
            viewMode: "department",
          }),
          post<WellbeingAnalyticsResponse>("/admin/wellbeing-analytics", {
            ...periodWiPayload,
            viewMode: "location",
          }),
          post<PersonalizationAnalyticsResponse>("/admin/personalization-analytics", {
            platformKey: platform,
            tIds,
            year: yearNum,
            months: selectedMonths,
            ...attributeFilters,
          }),
        ];

        const chatMonthlyPromises = batch.map((org) =>
          post<ChatMonthlyResponse>("/admin/chat-monthly-consumption", {
            platform,
            organizationId: org._id,
            startDate: chatStartDate,
            endDate: chatEndDate,
            ...attributeFilters,
          }).catch((err) => {
            console.error(`Chat monthly consumption failed for ${org.name}:`, err);
            return null;
          }),
        );

        const safetySituationPromises = batch.map((org) =>
          post<ChatMonthlyResponse>("/admin/chat-monthly-consumption", {
            platform,
            organizationId: org._id,
            startDate: chatStartDate,
            endDate: chatEndDate,
            safetySituation: true,
            ...attributeFilters,
          }).catch((err) => {
            console.error(`Safety situation monthly failed for ${org.name}:`, err);
            return null;
          }),
        );

        const [coreResults, chatResults, safetyResults] = await Promise.all([
          Promise.all(requests),
          Promise.all(chatMonthlyPromises),
          Promise.all(safetySituationPromises),
        ]);

        const [
          wellbeingResponses,
          emotionalResponses,
          featureUsageResponses,
          departmentWiResponse,
          locationWiResponse,
          personalizationResponse,
        ] = coreResults;

        for (const wellbeingResponse of wellbeingResponses) {
          allRecords.push(...(wellbeingResponse?.records || []));
        }
        allDepartmentRecords.push(...(departmentWiResponse?.records || []));
        allLocationRecords.push(...(locationWiResponse?.records || []));
        for (const driversResponse of emotionalResponses) {
          allDriverRecords.push(...(driversResponse?.records || []));
          allCategoryRecords.push(...(driversResponse?.categoryRecords || []));
        }
        for (const featureUsageResponse of featureUsageResponses) {
          allFeatureUsageRecords.push(...(featureUsageResponse?.records || []));
        }
        allPersonalizationRecords.push(...(personalizationResponse?.records || []));
        for (const chatRes of chatResults) {
          allChatMonthly.push(...(chatRes?.records || []));
        }
        for (const safetyRes of safetyResults) {
          allSafetySituation.push(...(safetyRes?.records || []));
        }

        completedTenants += batch.length;

        if (requestId !== requestRef.current) return;
        setRows(mapRecords(allRecords));
        setDepartmentRows(mapRecords(allDepartmentRecords));
        setLocationRows(mapRecords(allLocationRecords));
        setDepartmentWiBars(aggregateWiBreakdownBars(allDepartmentRecords, "department"));
        setLocationWiBars(aggregateWiBreakdownBars(allLocationRecords, "officeLocation"));
        setDriverRows(mapDriverRecords(allDriverRecords));
        setCategoryRows(mapCategoryRecords(allCategoryRecords));
        setFeatureUsageRows(mapFeatureUsageRecords(allFeatureUsageRecords));
        setPersonalizationRows(mapPersonalizationRecords(allPersonalizationRecords));
        setChatMonthlyRows(mergeChatMonthlyRows(allChatMonthly));
        setSafetySituationRows(mergeChatMonthlyRows(allSafetySituation));

        // MAU: Period + Lifetime in parallel (mauLite is light enough). Chart is 1 request per
        // lookback year (all months in that year) instead of 6 sequential month calls.
        const periodWeeks = isoWeeksForMonths(yearNum, selectedMonths);
        const lifetimeWeeks = isoWeeksForMonths(yearNum, lifetimeMonths);
        const chartBatch = batch;
        const chartTIds = tIds;
        const publishMauChart = () => {
          setMauMonthlyRows(
            [...allMauMonthly.entries()].map(([key, activeUsers]) => {
              const [y, m] = key.split("-").map(Number);
              return { year: y, month: m, activeUsers };
            }),
          );
        };

        const mauStripTasks: Promise<void>[] = [];

        if (periodWeeks.length > 0) {
          mauStripTasks.push(
            (async () => {
              try {
                const periodOrgResponse = await post<OrganizationAnalyticsResponse>(
                  "/admin/organization-analytics",
                  {
                    platformKey: platform,
                    tIds,
                    year: yearNum,
                    weeks: periodWeeks,
                    includeSummary: true,
                    trigger: false,
                    mauLite: true,
                    summaryOnly: true,
                    ...attributeFilters,
                  },
                );
                if (requestId !== requestRef.current) return;
                allOrgPeriodSummary.push(...mapOrgSummaryResults(periodOrgResponse, batch));
                setOrgPeriodSummaryRows(
                  [...allOrgPeriodSummary].sort((a, b) => a.orgName.localeCompare(b.orgName)),
                );
              } catch (err) {
                console.error(`Period org analytics fetch failed for ${yearNum}:`, err);
                setError(
                  err instanceof Error
                    ? `MAU Period failed: ${err.message}`
                    : "MAU Period failed to load",
                );
              }
            })(),
          );
        }

        if (lifetimeWeeks.length > 0) {
          mauStripTasks.push(
            (async () => {
              try {
                const lifetimeOrgResponse = await post<OrganizationAnalyticsResponse>(
                  "/admin/organization-analytics",
                  {
                    platformKey: platform,
                    tIds,
                    year: yearNum,
                    weeks: lifetimeWeeks,
                    includeSummary: true,
                    trigger: false,
                    mauLite: true,
                    summaryOnly: true,
                    ...attributeFilters,
                  },
                );
                if (requestId !== requestRef.current) return;
                allOrgSummary.push(...mapOrgSummaryResults(lifetimeOrgResponse, batch));
                setOrgSummaryRows(
                  [...allOrgSummary].sort((a, b) => a.orgName.localeCompare(b.orgName)),
                );
              } catch (err) {
                console.error(`Lifetime org analytics fetch failed for ${yearNum}:`, err);
                setError(
                  err instanceof Error
                    ? `MAU Lifetime failed: ${err.message}`
                    : "MAU Lifetime failed to load",
                );
              }
            })(),
          );
        }

        await Promise.all(mauStripTasks);
        if (requestId !== requestRef.current) return;

        // Non-blocking chart: one mauLite includeMonths call per lookback year.
        void (async () => {
          await Promise.all(
            wellbeingLookbackByYear.map(async (slot) => {
              if (requestId !== requestRef.current) return;
              const chartMonths = [...slot.months].sort((a, b) => a - b);
              const weeksForMonths = isoWeeksForMonths(slot.year, chartMonths);
              if (!weeksForMonths.length || !chartMonths.length) return;
              try {
                const chartResponse = await post<OrganizationAnalyticsResponse>(
                  "/admin/organization-analytics",
                  {
                    platformKey: platform,
                    tIds: chartTIds,
                    year: slot.year,
                    weeks: weeksForMonths,
                    months: chartMonths,
                    includeSummary: false,
                    trigger: false,
                    mauLite: true,
                    summaryOnly: true,
                    includeMonths: true,
                    ...attributeFilters,
                  },
                );
                if (requestId !== requestRef.current) return;
                for (const row of mapOrgSummaryResults(chartResponse, chartBatch)) {
                  for (const month of chartMonths) {
                    absorbMauMonthActives(row.summaryRow, slot.year, month);
                  }
                }
                publishMauChart();
              } catch (err) {
                console.error(`MAU chart failed for ${slot.year}:`, err);
              }
            }),
          );
        })();
      }

      if (requestId !== requestRef.current) return;
      setHasLoaded(true);
    } catch (e) {
      if (requestId !== requestRef.current) return;
      console.error(e);
      const base = e instanceof Error ? e.message : "Failed to load client report";
      setError(
        allRecords.length > 0 ||
          allDriverRecords.length > 0 ||
          allFeatureUsageRecords.length > 0 ||
          allPersonalizationRecords.length > 0
          ? `${base} (${completedTenants} of ${selectedOrgs.length} tenants loaded.)`
          : base,
      );
      if (
        allRecords.length === 0 &&
        allDriverRecords.length === 0 &&
        allFeatureUsageRecords.length === 0 &&
        allPersonalizationRecords.length === 0
      ) {
        setRows([]);
        setDepartmentRows([]);
        setLocationRows([]);
        setDriverRows([]);
        setCategoryRows([]);
        setFeatureUsageRows([]);
        setPersonalizationRows([]);
        setDepartmentWiBars([]);
        setLocationWiBars([]);
        setOrgSummaryRows([]);
        setOrgPeriodSummaryRows([]);
        setMauMonthlyRows([]);
        setChatMonthlyRows([]);
        setSafetySituationRows([]);
        setHasLoaded(false);
      }
    } finally {
      if (requestId === requestRef.current) {
        setTenantBatchProgress(null);
        setLoading(false);
      }
    }
  }, [
    platform,
    selectedOrgs,
    year,
    months,
    departments,
    officeLocations,
    mapRecords,
    mapDriverRecords,
    mapCategoryRecords,
    mapFeatureUsageRecords,
    mapPersonalizationRecords,
  ]);

  return (
    <Layout
      title="Client Report"
      subtitle="Organization monthly wellbeing and emotional-driver metrics"
    >
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Filters</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <SearchableSelect
                label="Platform"
                options={platformOptions.map((p) => ({ value: p.key, label: p.name }))}
                value={platform}
                onChange={setPlatform}
                placeholder="Select Platform"
                emptyMessage="No platforms found"
                disabled={platformOptions.length === 0}
              />

              <MultiSelect
                label="Tenants"
                options={tenantOptions}
                value={tenantIds}
                onChange={setTenantIds}
                placeholder="Select one or more tenants..."
                searchPlaceholder="Search by org name or tId..."
                emptyMessage="No tenants found"
                disabled={organisationOptions.length === 0}
                allowSelectAll
                searchable
              />

              <SearchableSelect
                label="Year"
                options={YEAR_OPTIONS}
                value={year}
                onChange={setYear}
                placeholder="Select Year"
              />

              <MultiSelect
                label="Month"
                options={monthOptions}
                value={months}
                onChange={setMonths}
                placeholder="Select one or more months..."
                searchPlaceholder="Search months..."
                emptyMessage="No months available"
                disabled={monthOptions.length === 0}
                allowSelectAll
                searchable
              />

              <MultiSelect
                label="Departments"
                options={departmentOptions.map((value) => ({ value, label: value }))}
                value={departments}
                onChange={setDepartments}
                placeholder={
                  loadingAttributes
                    ? "Loading departments..."
                    : selectedOrgs.length === 0
                      ? "Select tenants first"
                      : "All departments"
                }
                searchPlaceholder="Search departments..."
                emptyMessage="No departments found for selected tenants"
                disabled={selectedOrgs.length === 0 || loadingAttributes}
                allowSelectAll
                searchable
              />

              <MultiSelect
                label="Locations"
                options={officeLocationOptions.map((value) => ({ value, label: value }))}
                value={officeLocations}
                onChange={setOfficeLocations}
                placeholder={
                  loadingAttributes
                    ? "Loading locations..."
                    : selectedOrgs.length === 0
                      ? "Select tenants first"
                      : "All locations"
                }
                searchPlaceholder="Search locations..."
                emptyMessage="No locations found for selected tenants"
                disabled={selectedOrgs.length === 0 || loadingAttributes}
                allowSelectAll
                searchable
              />
            </div>

            <p className="mt-4 text-xs text-gray-500">
              Loads organization-level wellbeing and emotional-driver metrics for the selected year
              and month(s). Department and location filters use each user&apos;s profile attributes
              for the selected organization(s); blank values appear as Unassigned. Wellbeing from
              User_Wellbeing_Data; drivers from User_Emotional_Health (Brew + Mindful Minute).
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                onClick={handleLoad}
                disabled={
                  loading || !platform || tenantIds.length === 0 || !year || months.length === 0
                }
                loading={loading}
              >
                {loading
                  ? tenantBatchProgress
                    ? `Loading batch ${tenantBatchProgress.current}/${tenantBatchProgress.total}…`
                    : "Loading..."
                  : "Load"}
              </Button>
              {loading && tenantBatchProgress && (
                <p className="text-xs text-gray-500">
                  Chunk size {TENANT_BATCH_SIZE} tenants ·{" "}
                  {Math.min(tenantBatchProgress.current * TENANT_BATCH_SIZE, selectedOrgs.length)}/
                  {selectedOrgs.length} tenants
                </p>
              )}
            </div>

            {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
          </CardContent>
        </Card>

        {hasLoaded && (
          <WellbeingDashboard
            year={Number(year) || currentYear}
            months={months.map(Number)}
            platformName={platformOptions.find((p) => p.key === platform)?.name || platform}
            tenantName={exportTenantLabel}
            wellbeingRows={rows}
            categoryRows={categoryRows}
            featureRows={featureUsageRows}
            orgSummaryRows={orgSummaryRows}
            orgPeriodSummaryRows={orgPeriodSummaryRows}
            mauMonthlyRows={mauMonthlyRows}
            chatMonthlyRows={chatMonthlyRows}
            departmentWiBars={departmentWiBars}
            locationWiBars={locationWiBars}
            selectedDepartments={departments}
            selectedLocations={officeLocations}
          />
        )}

        {hasLoaded && (
          <Card>
            <CardHeader>
              <CardTitle>Current Summary</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="mb-3 text-xs text-gray-500">
                Same columns as Org Analytics. Lifetime / year-to-date MAU (respects department and
                location filters), computed live for Client Report.
              </p>
              <div className="max-h-96 overflow-auto">
                <table className="min-w-full divide-y divide-gray-200 text-sm">
                  <thead className="sticky top-0 z-10">
                    <tr>
                      {SUMMARY_COLUMNS.map((col) => (
                        <th
                          key={col.key}
                          className={`whitespace-nowrap px-3 py-2 text-left text-xs font-semibold ${summaryHeaderClass(col.group)}`}
                        >
                          <span className="inline-flex items-center">
                            {col.label}
                            <ColumnInfoIcon
                              info={
                                COLUMN_INFO[col.key] ||
                                `${col.label} from Org Analytics current summary.`
                              }
                            />
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-100">
                    {summaryTotalsRow && orgSummaryRows.length > 0 && (
                      <tr className="border-y-2 border-[#1f00a3]/40 bg-[#1f00a3]/12">
                        {SUMMARY_COLUMNS.map((col) => (
                          <td
                            key={`total-${col.key}`}
                            className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]"
                          >
                            {col.key === "status"
                              ? "—"
                              : formatOrgSummaryCell(col.key, summaryTotalsRow[col.key] ?? null)}
                          </td>
                        ))}
                      </tr>
                    )}
                    {orgSummaryRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={SUMMARY_COLUMNS.length}
                          className="px-3 py-8 text-center text-gray-500"
                        >
                          No org-analytics summary for this selection. Generate it on Org Analytics
                          first, then reload.
                        </td>
                      </tr>
                    ) : (
                      orgSummaryRows.map((row) => (
                        <tr key={row.tId} className="hover:bg-gray-50">
                          {SUMMARY_COLUMNS.map((col) => {
                            const value = orgSummaryCellValue(row, col.key);
                            return (
                              <td
                                key={`${row.tId}-${col.key}`}
                                className="whitespace-nowrap px-3 py-2 text-left text-gray-900"
                              >
                                {col.key === "status"
                                  ? renderStatusBadge(typeof value === "string" ? value : null)
                                  : formatOrgSummaryCell(col.key, value)}
                              </td>
                            );
                          })}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {hasLoaded && (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <CardTitle>Organization monthly metrics</CardTitle>
                <WellbeingMonthlyExportButton
                  disabled={
                    tableRows.length === 0 && driverRows.length === 0 && categoryRows.length === 0
                  }
                  getPayload={getWellbeingMonthlyExcelPayload}
                  onError={handleWellbeingMonthlyExportError}
                />
              </div>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto max-h-[32rem]">
                <table className="min-w-full divide-y divide-gray-200 text-sm">
                  <thead className="sticky top-0 z-10 bg-gray-50">
                    <tr>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Organization
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        tId
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Month
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Wellbeing Index" infoKey="wellbeingIndex" />
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Brew
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Brew Count
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Gratitude
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Gratitude Count
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Mindful Minute value" infoKey="mm" />
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        MM Count
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Total Count
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Helpful
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Not Helpful
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Effectiveness %" infoKey="effectiveness" />
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Star Rating Avg" infoKey="starRating" />
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Star Rating Count" infoKey="starRatingCount" />
                      </th>
                    </tr>
                    {wellbeingTableTotals && tableRows.length > 0 && (
                      <tr className="border-y-2 border-[#1f00a3]/40 bg-[#1f00a3]/12">
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          Total
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(wellbeingTableTotals.wellbeingIndex)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(wellbeingTableTotals.brew)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(wellbeingTableTotals.brewCount)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(wellbeingTableTotals.gratitude)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(wellbeingTableTotals.gratitudeCount)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(wellbeingTableTotals.mm)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(wellbeingTableTotals.mmCount)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(wellbeingTableTotals.totalCount)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(wellbeingTableTotals.helpful)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(wellbeingTableTotals.notHelpful)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatPercent(wellbeingTableTotals.effectiveness)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(wellbeingTableTotals.starRating)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(wellbeingTableTotals.starRatingCount)}
                        </th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-100">
                    {tableRows.length === 0 ? (
                      <tr>
                        <td colSpan={16} className="px-3 py-8 text-center text-gray-500">
                          No rows for this selection
                        </td>
                      </tr>
                    ) : (
                      <>
                        {tableRows.map((row, index) => (
                          <tr
                            key={row.id}
                            className={index % 2 === 0 ? "bg-white" : "bg-gray-50/80"}
                          >
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {row.orgName}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-700">{row.tId}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatMonth(row.month, row.year)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatMetric(row.wellbeingIndex)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatMetric(row.brew)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatCount(row.brewCount)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatMetric(row.gratitude)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatCount(row.gratitudeCount)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatMetric(row.mm)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatCount(row.mmCount)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatCount(row.totalCount)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatCount(row.helpful)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatCount(row.notHelpful)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatPercent(row.effectiveness)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatMetric(row.starRating)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatCount(row.starRatingCount)}
                            </td>
                          </tr>
                        ))}
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {hasLoaded && (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <CardTitle>Department metrics (summed across selected months)</CardTitle>
                <Input
                  type="search"
                  value={departmentTableSearch}
                  onChange={(e) => setDepartmentTableSearch(e.target.value)}
                  placeholder="Search department name..."
                  className="!w-64 !py-1.5 !text-sm"
                />
              </div>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto max-h-[32rem]">
                <table className="min-w-full divide-y divide-gray-200 text-sm">
                  <thead className="sticky top-0 z-10 bg-gray-50">
                    <tr>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Organization
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        tId
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Department
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Month
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Wellbeing Index" infoKey="wellbeingIndex" />
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Brew
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Brew Count
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Gratitude
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Gratitude Count
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Mindful Minute value" infoKey="mm" />
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        MM Count
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Total Count
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Helpful
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Not Helpful
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Effectiveness %" infoKey="effectiveness" />
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Star Rating Avg" infoKey="starRating" />
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Star Rating Count" infoKey="starRatingCount" />
                      </th>
                    </tr>
                    {departmentTableTotals && departmentTableRows.length > 0 && (
                      <tr className="border-y-2 border-[#1f00a3]/40 bg-[#1f00a3]/12">
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          Total
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(departmentTableTotals.wellbeingIndex)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(departmentTableTotals.brew)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(departmentTableTotals.brewCount)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(departmentTableTotals.gratitude)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(departmentTableTotals.gratitudeCount)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(departmentTableTotals.mm)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(departmentTableTotals.mmCount)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(departmentTableTotals.totalCount)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(departmentTableTotals.helpful)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(departmentTableTotals.notHelpful)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatPercent(departmentTableTotals.effectiveness)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(departmentTableTotals.starRating)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(departmentTableTotals.starRatingCount)}
                        </th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-100">
                    {departmentTableRows.length === 0 ? (
                      <tr>
                        <td colSpan={17} className="px-3 py-8 text-center text-gray-500">
                          No department rows for this selection
                        </td>
                      </tr>
                    ) : (
                      departmentTableRows.map((row, index) => (
                        <tr key={row.id} className={index % 2 === 0 ? "bg-white" : "bg-gray-50/80"}>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {row.orgName}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-700">{row.tId}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {row.department?.trim() || "Unassigned"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">—</td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatMetric(row.wellbeingIndex)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatMetric(row.brew)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatCount(row.brewCount)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatMetric(row.gratitude)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatCount(row.gratitudeCount)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatMetric(row.mm)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatCount(row.mmCount)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatCount(row.totalCount)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatCount(row.helpful)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatCount(row.notHelpful)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatPercent(row.effectiveness)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatMetric(row.starRating)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatCount(row.starRatingCount)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {hasLoaded && (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <CardTitle>Location metrics (summed across selected months)</CardTitle>
                <Input
                  type="search"
                  value={locationTableSearch}
                  onChange={(e) => setLocationTableSearch(e.target.value)}
                  placeholder="Search location name..."
                  className="!w-64 !py-1.5 !text-sm"
                />
              </div>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto max-h-[32rem]">
                <table className="min-w-full divide-y divide-gray-200 text-sm">
                  <thead className="sticky top-0 z-10 bg-gray-50">
                    <tr>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Organization
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        tId
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Location
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Month
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Wellbeing Index" infoKey="wellbeingIndex" />
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Brew
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Brew Count
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Gratitude
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Gratitude Count
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Mindful Minute value" infoKey="mm" />
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        MM Count
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Total Count
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Helpful
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Not Helpful
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Effectiveness %" infoKey="effectiveness" />
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Star Rating Avg" infoKey="starRating" />
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        <HeaderWithInfo label="Star Rating Count" infoKey="starRatingCount" />
                      </th>
                    </tr>
                    {locationTableTotals && locationTableRows.length > 0 && (
                      <tr className="border-y-2 border-[#1f00a3]/40 bg-[#1f00a3]/12">
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          Total
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(locationTableTotals.wellbeingIndex)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(locationTableTotals.brew)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(locationTableTotals.brewCount)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(locationTableTotals.gratitude)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(locationTableTotals.gratitudeCount)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(locationTableTotals.mm)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(locationTableTotals.mmCount)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(locationTableTotals.totalCount)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(locationTableTotals.helpful)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(locationTableTotals.notHelpful)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatPercent(locationTableTotals.effectiveness)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatMetric(locationTableTotals.starRating)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(locationTableTotals.starRatingCount)}
                        </th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-100">
                    {locationTableRows.length === 0 ? (
                      <tr>
                        <td colSpan={17} className="px-3 py-8 text-center text-gray-500">
                          No location rows for this selection
                        </td>
                      </tr>
                    ) : (
                      locationTableRows.map((row, index) => (
                        <tr key={row.id} className={index % 2 === 0 ? "bg-white" : "bg-gray-50/80"}>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {row.orgName}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-700">{row.tId}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {row.officeLocation?.trim() || "Unassigned"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">—</td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatMetric(row.wellbeingIndex)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatMetric(row.brew)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatCount(row.brewCount)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatMetric(row.gratitude)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatCount(row.gratitudeCount)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatMetric(row.mm)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatCount(row.mmCount)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatCount(row.totalCount)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatCount(row.helpful)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatCount(row.notHelpful)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatPercent(row.effectiveness)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatMetric(row.starRating)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                            {formatCount(row.starRatingCount)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {hasLoaded && (
          <Card>
            <CardHeader>
              <CardTitle>Emotional health — organization monthly metrics (10 indicators)</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto max-h-[32rem]">
                <table className="min-w-full divide-y divide-gray-200 text-sm">
                  <thead className="sticky top-0 z-10 bg-gray-50">
                    <tr>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Platform
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Organization
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        tId
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Month
                      </th>
                      {DRIVER_ORDER.map((key) => (
                        <th
                          key={`${key}-score`}
                          className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700"
                          colSpan={2}
                        >
                          {DRIVER_TITLES[key]}
                        </th>
                      ))}
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Org users
                      </th>
                    </tr>
                    <tr>
                      <th className="px-3 py-1" />
                      <th className="px-3 py-1" />
                      <th className="px-3 py-1" />
                      <th className="px-3 py-1" />
                      {DRIVER_ORDER.map((key) => (
                        <Fragment key={`${key}-sub`}>
                          <th className="whitespace-nowrap px-3 py-1 text-left text-[10px] font-medium text-gray-500">
                            Avg
                          </th>
                          <th className="whitespace-nowrap px-3 py-1 text-left text-[10px] font-medium text-gray-500">
                            Users
                          </th>
                        </Fragment>
                      ))}
                      <th className="px-3 py-1" />
                    </tr>
                    {driverTableTotals && driverTableRows.length > 0 && (
                      <tr className="border-y-2 border-[#1f00a3]/40 bg-[#1f00a3]/12">
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          Total
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        {DRIVER_ORDER.map((key) => {
                          const metric = driverTableTotals.drivers[key];
                          return (
                            <Fragment key={`thead-total-driver-${key}`}>
                              <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                                {Number(
                                  metric?.avgScore == null || Number.isNaN(metric.avgScore)
                                    ? 0
                                    : metric.avgScore,
                                ).toFixed(2)}
                              </th>
                              <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                                {formatCount(metric?.usersWithData ?? 0)}
                              </th>
                            </Fragment>
                          );
                        })}
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(driverTableTotals.orgUsers)}
                        </th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-100">
                    {driverTableRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4 + DRIVER_ORDER.length * 2 + 1}
                          className="px-3 py-8 text-center text-gray-500"
                        >
                          No emotional-driver rows for this selection
                        </td>
                      </tr>
                    ) : (
                      <>
                        {driverTableRows.map((row, index) => (
                          <tr
                            key={row.id}
                            className={index % 2 === 0 ? "bg-white" : "bg-gray-50/80"}
                          >
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {row.platformKey}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {row.orgName}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-700">{row.tId}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatMonth(row.month, row.year)}
                            </td>
                            {DRIVER_ORDER.map((key) => {
                              const metric = row.drivers[key];
                              return (
                                <Fragment key={`${row.id}-${key}`}>
                                  <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                                    {Number(
                                      metric?.avgScore == null || Number.isNaN(metric.avgScore)
                                        ? 0
                                        : metric.avgScore,
                                    ).toFixed(2)}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                                    {formatCount(metric?.usersWithData ?? 0)}
                                  </td>
                                </Fragment>
                              );
                            })}
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatCount(row.userCount)}
                            </td>
                          </tr>
                        ))}
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {hasLoaded && (
          <Card>
            <CardHeader>
              <CardTitle>Emotional health — category indicators (4)</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="mb-4 text-xs text-gray-500">
                Negative: Burnout Risk, Stress. Positive: Belonging, Energy. Layer 1 needs ≥2 parent
                components. % ≥7.0 hidden when assessed users &lt; 10 (Layer 2).
              </p>
              <div className="overflow-x-auto max-h-[32rem]">
                <table className="min-w-full divide-y divide-gray-200 text-sm">
                  <thead className="sticky top-0 z-10 bg-gray-50">
                    <tr>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Platform
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Organization
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        tId
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Month
                      </th>
                      {CATEGORY_ORDER.map((key) => (
                        <th
                          key={`${key}-score`}
                          className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700"
                          colSpan={4}
                        >
                          {CATEGORY_TITLES[key]}
                          <span className="ml-1 font-normal text-gray-400">
                            {key === "burnoutRisk" || key === "stress" ? "(neg)" : "(pos)"}
                          </span>
                        </th>
                      ))}
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Org users
                      </th>
                    </tr>
                    <tr>
                      <th className="px-3 py-1" />
                      <th className="px-3 py-1" />
                      <th className="px-3 py-1" />
                      <th className="px-3 py-1" />
                      {CATEGORY_ORDER.map((key) => (
                        <Fragment key={`${key}-sub`}>
                          <th className="whitespace-nowrap px-3 py-1 text-left text-[10px] font-medium text-gray-500">
                            Avg
                          </th>
                          <th className="whitespace-nowrap px-3 py-1 text-left text-[10px] font-medium text-gray-500">
                            Users
                          </th>
                          <th className="whitespace-nowrap px-3 py-1 text-left text-[10px] font-medium text-gray-500">
                            Users ≥7
                          </th>
                          <th className="whitespace-nowrap px-3 py-1 text-left text-[10px] font-medium text-gray-500">
                            % ≥7
                          </th>
                        </Fragment>
                      ))}
                      <th className="px-3 py-1" />
                    </tr>
                    {categoryTableTotals && categoryTableRows.length > 0 && (
                      <tr className="border-y-2 border-[#1f00a3]/40 bg-[#1f00a3]/12">
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          Total
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        {CATEGORY_ORDER.map((key) => {
                          const metric = categoryTableTotals.categories[key];
                          return (
                            <Fragment key={`thead-total-category-${key}`}>
                              <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                                {Number(
                                  metric?.avgScore == null || Number.isNaN(metric.avgScore)
                                    ? 0
                                    : metric.avgScore,
                                ).toFixed(2)}
                              </th>
                              <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                                {formatCount(metric?.usersWithData ?? 0)}
                              </th>
                              <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                                {formatCount(metric?.usersAtOrAboveThreshold ?? 0)}
                              </th>
                              <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                                {metric?.pctAtOrAboveThreshold == null
                                  ? "0.0%"
                                  : `${Number(metric.pctAtOrAboveThreshold).toFixed(1)}%`}
                              </th>
                            </Fragment>
                          );
                        })}
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(categoryTableTotals.orgUsers)}
                        </th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-100">
                    {categoryTableRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4 + CATEGORY_ORDER.length * 4 + 1}
                          className="px-3 py-8 text-center text-gray-500"
                        >
                          No category rows for this selection
                        </td>
                      </tr>
                    ) : (
                      <>
                        {categoryTableRows.map((row, index) => (
                          <tr
                            key={row.id}
                            className={index % 2 === 0 ? "bg-white" : "bg-gray-50/80"}
                          >
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {row.platformKey}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {row.orgName}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-700">{row.tId}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatMonth(row.month, row.year)}
                            </td>
                            {CATEGORY_ORDER.map((key) => {
                              const metric = row.categories[key];
                              return (
                                <Fragment key={`${row.id}-${key}`}>
                                  <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                                    {Number(
                                      metric?.avgScore == null || Number.isNaN(metric.avgScore)
                                        ? 0
                                        : metric.avgScore,
                                    ).toFixed(2)}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                                    {formatCount(metric?.usersWithData ?? 0)}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                                    {formatCount(metric?.usersAtOrAboveThreshold ?? 0)}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                                    {metric?.suppressed || metric?.pctAtOrAboveThreshold == null
                                      ? "0.0%"
                                      : `${Number(metric.pctAtOrAboveThreshold).toFixed(1)}%`}
                                  </td>
                                </Fragment>
                              );
                            })}
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatCount(row.userCount)}
                            </td>
                          </tr>
                        ))}
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {hasLoaded && (
          <Card>
            <CardHeader>
              <CardTitle>Feature usage (page views)</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="mb-4 text-xs text-gray-500">
                Distinct users and total page views per feature from Page_View. Daily Brew users
                come from Brew (no view total).
              </p>
              <div className="overflow-x-auto max-h-[32rem]">
                <table className="min-w-full divide-y divide-gray-200 text-sm">
                  <thead className="sticky top-0 z-10 bg-gray-50">
                    <tr>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Platform
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Organization
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        tId
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Month
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Feature
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Page key
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Users
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Total views
                      </th>
                      <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                        Org users
                      </th>
                    </tr>
                    {featureUsageTableTotals && featureUsageTableRows.length > 0 && (
                      <tr className="border-y-2 border-[#1f00a3]/40 bg-[#1f00a3]/12">
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          Total
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          —
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(featureUsageTableTotals.usersWithFeature)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(featureUsageTableTotals.totalViews)}
                        </th>
                        <th className="whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold text-[#1f00a3]">
                          {formatCount(featureUsageTableTotals.orgUsers)}
                        </th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-100">
                    {featureUsageTableRows.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="px-3 py-8 text-center text-gray-500">
                          No feature usage rows for this selection
                        </td>
                      </tr>
                    ) : (
                      <>
                        {featureUsageTableRows.map((row, index) => (
                          <tr
                            key={row.id}
                            className={index % 2 === 0 ? "bg-white" : "bg-gray-50/80"}
                          >
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {row.platformKey}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {row.orgName}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-700">{row.tId}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatMonth(row.month, row.year)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {row.label}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-700">
                              {row.page}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatCount(row.usersWithFeature)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatCount(row.totalViews)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-gray-900">
                              {formatCount(row.userCount)}
                            </td>
                          </tr>
                        ))}
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {hasLoaded && (
          <PersonalizationUsersTable
            rows={personalizationRows}
            personalizePageViewUsers={personalizePageUsage.users}
            personalizePageViews={personalizePageUsage.views}
          />
        )}

        {hasLoaded && (
          <Card>
            <CardHeader>
              <CardTitle>Monthly Chat Consumption by Type</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="mb-3 text-xs text-gray-500">
                Sessions per month from User_Chat_session (type + date) for the selected tenants and
                months. Hover a cell for token / user detail. Total Tokens = input + output.
              </p>
              {chatMonthlyPivot.months.length === 0 ? (
                <p className="py-8 text-center text-sm text-gray-500">
                  No chat sessions for this selection
                </p>
              ) : (
                <div className="overflow-x-auto max-h-[28rem]">
                  <table className="min-w-full divide-y divide-gray-200 text-sm">
                    <thead className="sticky top-0 z-10 bg-gray-50">
                      <tr>
                        <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                          Month
                        </th>
                        {chatMonthlyPivot.types.map((type) => (
                          <th
                            key={type}
                            className="whitespace-nowrap px-3 py-2 text-right text-xs font-semibold text-gray-700"
                          >
                            {CHAT_TYPE_LABELS[type] || type}
                          </th>
                        ))}
                        <th className="whitespace-nowrap px-3 py-2 text-right text-xs font-semibold text-gray-700">
                          Total Sessions
                        </th>
                        <th className="whitespace-nowrap px-3 py-2 text-right text-xs font-semibold text-gray-700">
                          Total Tokens
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 bg-white">
                      {chatMonthlyPivot.months.map((m) => {
                        let monthSessions = 0;
                        let monthTokens = 0;
                        return (
                          <tr key={m.label} className="hover:bg-gray-50/80">
                            <td className="whitespace-nowrap px-3 py-2 font-medium text-gray-900">
                              {m.label}
                            </td>
                            {chatMonthlyPivot.types.map((type) => {
                              const cell = m.byType[type];
                              const sessions = cell?.sessionCount || 0;
                              const tokens =
                                (cell?.totalInputTokens || 0) + (cell?.totalOutputTokens || 0);
                              monthSessions += sessions;
                              monthTokens += tokens;
                              return (
                                <td
                                  key={type}
                                  className="whitespace-nowrap px-3 py-2 text-right text-gray-800"
                                  title={
                                    cell
                                      ? `Sessions: ${sessions.toLocaleString()}\nInput: ${(cell.totalInputTokens || 0).toLocaleString()}\nOutput: ${(cell.totalOutputTokens || 0).toLocaleString()}\nUsers: ${(cell.uniqueUsers || 0).toLocaleString()}`
                                      : undefined
                                  }
                                >
                                  {formatCount(sessions)}
                                </td>
                              );
                            })}
                            <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-gray-900">
                              {formatCount(monthSessions)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-gray-900">
                              {formatCount(monthTokens)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {hasLoaded && (
          <Card>
            <CardHeader>
              <CardTitle>Safety Counter Clicked</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="mb-3 text-xs text-gray-500">
                Chat sessions ended with a safety pause (`User_Chat_session.safetySituation = true`)
                for the selected tenants and months. Counts are the times the safety counter / pause
                was triggered, by chat type. Hover a cell for unique users.
              </p>
              {safetySituationPivot.months.length === 0 ? (
                <p className="py-8 text-center text-sm text-gray-500">
                  No safety situation sessions for this selection
                </p>
              ) : (
                <div className="overflow-x-auto max-h-[28rem]">
                  <table className="min-w-full divide-y divide-gray-200 text-sm">
                    <thead className="sticky top-0 z-10 bg-gray-50">
                      <tr>
                        <th className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-gray-700">
                          Month
                        </th>
                        {safetySituationPivot.types.map((type) => (
                          <th
                            key={type}
                            className="whitespace-nowrap px-3 py-2 text-right text-xs font-semibold text-gray-700"
                          >
                            {CHAT_TYPE_LABELS[type] || type}
                          </th>
                        ))}
                        <th className="whitespace-nowrap px-3 py-2 text-right text-xs font-semibold text-gray-700">
                          Total Triggers
                        </th>
                        <th className="whitespace-nowrap px-3 py-2 text-right text-xs font-semibold text-gray-700">
                          Unique Users
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 bg-white">
                      {safetySituationPivot.months.map((m) => {
                        let monthTriggers = 0;
                        let monthUsers = 0;
                        return (
                          <tr key={`safety-${m.label}`} className="hover:bg-gray-50/80">
                            <td className="whitespace-nowrap px-3 py-2 font-medium text-gray-900">
                              {m.label}
                            </td>
                            {safetySituationPivot.types.map((type) => {
                              const cell = m.byType[type];
                              const triggers = cell?.sessionCount || 0;
                              const users = cell?.uniqueUsers || 0;
                              monthTriggers += triggers;
                              monthUsers += users;
                              return (
                                <td
                                  key={type}
                                  className="whitespace-nowrap px-3 py-2 text-right text-gray-800"
                                  title={
                                    cell
                                      ? `Triggers: ${triggers.toLocaleString()}\nUsers: ${users.toLocaleString()}\nTurns: ${(cell.totalTurns || 0).toLocaleString()}`
                                      : undefined
                                  }
                                >
                                  {formatCount(triggers)}
                                </td>
                              );
                            })}
                            <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-gray-900">
                              {formatCount(monthTriggers)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-gray-900">
                              {formatCount(monthUsers)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </Layout>
  );
}
