"use client";

import { useMemo, useState } from "react";

import { Card, CardContent, CardHeader, CardTitle, Input } from "@/components/ui";

export type PersonalizationUserRow = {
  id: string;
  platformKey: string;
  orgName: string;
  tId: string;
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
};

type Props = {
  rows: PersonalizationUserRow[];
  /** Distinct personalize Page_View users (summed across selected months, same as Feature usage). */
  personalizePageViewUsers?: number;
  /** Sum of personalize Page_View.count for selected months. */
  personalizePageViews?: number | null;
};

const th =
  "whitespace-nowrap px-2 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide text-gray-600";
const td = "whitespace-nowrap px-2 py-1.5 text-xs text-gray-900";
const tdMuted = "whitespace-nowrap px-2 py-1.5 text-xs text-gray-600";
const groupTh =
  "whitespace-nowrap px-2 py-1 text-center text-[10px] font-bold uppercase tracking-wider text-[#1f00a3] bg-[#1f00a3]/8 border-b border-[#1f00a3]/20";
const totalTh =
  "whitespace-nowrap px-2 py-2 text-left text-xs font-bold text-[#1f00a3] bg-[#1f00a3]/12 border-y-2 border-[#1f00a3]/40";

function yn(value: boolean) {
  return value ? (
    <span className="font-semibold text-emerald-700">Y</span>
  ) : (
    <span className="text-gray-300">—</span>
  );
}

function countCell(value: number) {
  return value > 0 ? String(value) : <span className="text-gray-300">—</span>;
}

function formatCount(value: number) {
  return value.toLocaleString();
}

export function PersonalizationUsersTable({
  rows,
  personalizePageViewUsers = 0,
  personalizePageViews = null,
}: Props) {
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const hay = [
        row.email,
        row.employeeId,
        row.orgName,
        row.tId,
        row.department || "",
        row.officeLocation || "",
        row.notificationDays,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rows, search]);

  const totals = useMemo(() => {
    const t = {
      users: filtered.length,
      aiProfileSet: 0,
      aiProfileAnsweredCount: 0,
      q1: 0,
      q2: 0,
      q3: 0,
      q4: 0,
      q5: 0,
      q6: 0,
      q7: 0,
      notificationDaysCount: 0,
      notificationDiDaysCount: 0,
      notificationFrDaysCount: 0,
      notificationDiEnabled: 0,
      notificationFrEnabled: 0,
      diMonday: 0,
      diTuesday: 0,
      diWednesday: 0,
      diThursday: 0,
      diFriday: 0,
      frMonday: 0,
      frWednesday: 0,
      frFriday: 0,
      pwaDiTue: 0,
      pwaDiWed: 0,
      pwaDiThu: 0,
      pwaDiFri: 0,
      pwaDailySuggestion: 0,
      pwaMwf: 0,
      pwaByb: 0,
      pwaHappyGoal: 0,
    };
    for (const row of filtered) {
      if (row.aiProfileSet) t.aiProfileSet += 1;
      t.aiProfileAnsweredCount += row.aiProfileAnsweredCount || 0;
      if (row.aiProfileQ1Answered) t.q1 += 1;
      if (row.aiProfileQ2Answered) t.q2 += 1;
      if (row.aiProfileQ3Answered) t.q3 += 1;
      if (row.aiProfileQ4Answered) t.q4 += 1;
      if (row.aiProfileQ5Answered) t.q5 += 1;
      if (row.aiProfileQ6Answered) t.q6 += 1;
      if (row.aiProfileQ7Answered) t.q7 += 1;
      t.notificationDaysCount += row.notificationDaysCount || 0;
      t.notificationDiDaysCount += row.notificationDiDaysCount || 0;
      t.notificationFrDaysCount += row.notificationFrDaysCount || 0;
      if (row.notificationDiEnabled) t.notificationDiEnabled += 1;
      if (row.notificationFrEnabled) t.notificationFrEnabled += 1;
      if (row.diMonday) t.diMonday += 1;
      if (row.diTuesday) t.diTuesday += 1;
      if (row.diWednesday) t.diWednesday += 1;
      if (row.diThursday) t.diThursday += 1;
      if (row.diFriday) t.diFriday += 1;
      if (row.frMonday) t.frMonday += 1;
      if (row.frWednesday) t.frWednesday += 1;
      if (row.frFriday) t.frFriday += 1;
      t.pwaDiTue += row.pwaDiTue || 0;
      t.pwaDiWed += row.pwaDiWed || 0;
      t.pwaDiThu += row.pwaDiThu || 0;
      t.pwaDiFri += row.pwaDiFri || 0;
      t.pwaDailySuggestion += row.pwaDailySuggestion || 0;
      t.pwaMwf += row.pwaMwf || 0;
      t.pwaByb += row.pwaByb || 0;
      t.pwaHappyGoal += row.pwaHappyGoal || 0;
    }
    return t;
  }, [filtered]);

  const setCount = totals.users;
  const pageViewUsers = personalizePageViewUsers;
  const setPctOfViews = pageViewUsers > 0 ? Math.min(100, (setCount / pageViewUsers) * 100) : null;

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle>Personalize — user settings</CardTitle>
          <p className="mt-1 text-xs text-gray-500">
            Users who set an AI profile and/or custom notification days. AI / notification columns
            are current settings (same rules as report-users). PWA columns are delivery counts for
            the selected months from User_Message_Log and User_Notification_Log.
          </p>
        </div>
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search email, employee, org…"
          className="w-full sm:w-72"
        />
      </CardHeader>
      <CardContent>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div
            className="inline-flex items-center gap-3 rounded-lg border border-[#1f00a3]/25 bg-[#1f00a3]/5 px-3 py-2 text-sm"
            title="Personalize Page_View users (selected months) vs users who configured AI profile / notification days"
          >
            <span className="text-xs font-semibold uppercase tracking-wide text-[#1f00a3]">
              Personalize
            </span>
            <span className="text-gray-700">
              Page views{" "}
              <span className="font-bold text-gray-900">{formatCount(pageViewUsers)}</span>
              {personalizePageViews != null && (
                <span className="text-gray-500"> ({formatCount(personalizePageViews)} views)</span>
              )}
            </span>
            <span className="text-gray-300">·</span>
            <span className="text-gray-700">
              Settings set <span className="font-bold text-gray-900">{formatCount(setCount)}</span>
            </span>
            {setPctOfViews != null && (
              <>
                <span className="text-gray-300">·</span>
                <span className="font-semibold text-[#1f00a3]">
                  {setPctOfViews.toFixed(1)}% set of page-view users
                </span>
              </>
            )}
          </div>
          <p className="text-xs text-gray-500">
            AI set{" "}
            <span className="font-semibold text-gray-800">{formatCount(totals.aiProfileSet)}</span>
            {" · "}
            DI enabled{" "}
            <span className="font-semibold text-gray-800">
              {formatCount(totals.notificationDiEnabled)}
            </span>
            {" · "}
            FR enabled{" "}
            <span className="font-semibold text-gray-800">
              {formatCount(totals.notificationFrEnabled)}
            </span>
          </p>
        </div>

        <div className="overflow-auto max-h-[36rem] rounded-md border border-gray-200">
          <table className="min-w-max border-separate border-spacing-0 text-left">
            <thead className="sticky top-0 z-20">
              <tr>
                <th className={`${groupTh} sticky left-0 z-30 bg-[#ebe6ff]`} colSpan={4}>
                  User
                </th>
                <th className={groupTh} colSpan={10}>
                  AI Profile
                </th>
                <th className={groupTh} colSpan={6}>
                  Notifications
                </th>
                <th className={groupTh} colSpan={5}>
                  Daily Inspiration
                </th>
                <th className={groupTh} colSpan={3}>
                  Fitness Rhythm
                </th>
                <th className={groupTh} colSpan={8}>
                  PWA deliveries
                </th>
              </tr>
              <tr className="bg-gray-50">
                <th className={`${th} sticky left-0 z-30 bg-gray-50`} title="Organization">
                  Org
                </th>
                <th className={th} title="Employee email">
                  Email
                </th>
                <th className={th} title="Employee Id">
                  Emp ID
                </th>
                <th className={th}>Dept</th>

                <th className={th} title="AI Profile Set">
                  Set
                </th>
                <th className={th} title="AI Profile Last Updated">
                  Updated
                </th>
                <th className={th} title="AI Profile Answered Count">
                  #
                </th>
                <th className={th} title="AI Profile Q1 Answered">
                  Q1
                </th>
                <th className={th} title="AI Profile Q2 Answered">
                  Q2
                </th>
                <th className={th} title="AI Profile Q3 Answered">
                  Q3
                </th>
                <th className={th} title="AI Profile Q4 Answered">
                  Q4
                </th>
                <th className={th} title="AI Profile Q5 Answered">
                  Q5
                </th>
                <th className={th} title="AI Profile Q6 Answered">
                  Q6
                </th>
                <th className={th} title="AI Profile Q7 Answered">
                  Q7
                </th>

                <th className={th} title="Notification Days">
                  Days
                </th>
                <th className={th} title="Notification Days Count">
                  Count
                </th>
                <th className={th} title="Notification Daily Inspiration Days Count">
                  DI #
                </th>
                <th className={th} title="Notification Fitness Rhythm Days Count">
                  FR #
                </th>
                <th className={th} title="Notification Daily Inspiration Enabled">
                  DI On
                </th>
                <th className={th} title="Notification Fitness Rhythm Enabled">
                  FR On
                </th>

                <th className={th} title="Daily Inspiration – Monday">
                  Mon
                </th>
                <th className={th} title="Daily Inspiration – Tuesday">
                  Tue
                </th>
                <th className={th} title="Daily Inspiration – Wednesday">
                  Wed
                </th>
                <th className={th} title="Daily Inspiration – Thursday">
                  Thu
                </th>
                <th className={th} title="Daily Inspiration – Friday">
                  Fri
                </th>

                <th className={th} title="Fitness Rhythm – Monday">
                  Mon
                </th>
                <th className={th} title="Fitness Rhythm – Wednesday">
                  Wed
                </th>
                <th className={th} title="Fitness Rhythm – Friday">
                  Fri
                </th>

                <th className={th} title="PWA DI Tue">
                  DI Tue
                </th>
                <th className={th} title="PWA DI Wed">
                  DI Wed
                </th>
                <th className={th} title="PWA DI Thu">
                  DI Thu
                </th>
                <th className={th} title="PWA DI Fri">
                  DI Fri
                </th>
                <th className={th} title="PWA Daily Suggestion">
                  Daily Sug
                </th>
                <th className={th} title="PWA MWF">
                  MWF
                </th>
                <th className={th} title="PWA BYB">
                  BYB
                </th>
                <th className={th} title="PWA Happy Goal">
                  Happy Goal
                </th>
              </tr>
              {filtered.length > 0 && (
                <tr>
                  <th className={`${totalTh} sticky left-0 z-30 bg-[#ebe6ff]`}>Total</th>
                  <th className={totalTh}>{formatCount(totals.users)} users</th>
                  <th className={totalTh}>—</th>
                  <th className={totalTh}>—</th>
                  <th className={totalTh}>{formatCount(totals.aiProfileSet)}</th>
                  <th className={totalTh}>—</th>
                  <th className={totalTh}>{formatCount(totals.aiProfileAnsweredCount)}</th>
                  <th className={totalTh}>{formatCount(totals.q1)}</th>
                  <th className={totalTh}>{formatCount(totals.q2)}</th>
                  <th className={totalTh}>{formatCount(totals.q3)}</th>
                  <th className={totalTh}>{formatCount(totals.q4)}</th>
                  <th className={totalTh}>{formatCount(totals.q5)}</th>
                  <th className={totalTh}>{formatCount(totals.q6)}</th>
                  <th className={totalTh}>{formatCount(totals.q7)}</th>
                  <th className={totalTh}>—</th>
                  <th className={totalTh}>{formatCount(totals.notificationDaysCount)}</th>
                  <th className={totalTh}>{formatCount(totals.notificationDiDaysCount)}</th>
                  <th className={totalTh}>{formatCount(totals.notificationFrDaysCount)}</th>
                  <th className={totalTh}>{formatCount(totals.notificationDiEnabled)}</th>
                  <th className={totalTh}>{formatCount(totals.notificationFrEnabled)}</th>
                  <th className={totalTh}>{formatCount(totals.diMonday)}</th>
                  <th className={totalTh}>{formatCount(totals.diTuesday)}</th>
                  <th className={totalTh}>{formatCount(totals.diWednesday)}</th>
                  <th className={totalTh}>{formatCount(totals.diThursday)}</th>
                  <th className={totalTh}>{formatCount(totals.diFriday)}</th>
                  <th className={totalTh}>{formatCount(totals.frMonday)}</th>
                  <th className={totalTh}>{formatCount(totals.frWednesday)}</th>
                  <th className={totalTh}>{formatCount(totals.frFriday)}</th>
                  <th className={totalTh}>{formatCount(totals.pwaDiTue)}</th>
                  <th className={totalTh}>{formatCount(totals.pwaDiWed)}</th>
                  <th className={totalTh}>{formatCount(totals.pwaDiThu)}</th>
                  <th className={totalTh}>{formatCount(totals.pwaDiFri)}</th>
                  <th className={totalTh}>{formatCount(totals.pwaDailySuggestion)}</th>
                  <th className={totalTh}>{formatCount(totals.pwaMwf)}</th>
                  <th className={totalTh}>{formatCount(totals.pwaByb)}</th>
                  <th className={totalTh}>{formatCount(totals.pwaHappyGoal)}</th>
                </tr>
              )}
            </thead>
            <tbody className="bg-white">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={36} className="px-3 py-8 text-center text-sm text-gray-500">
                    No personalization users for this selection
                  </td>
                </tr>
              ) : (
                filtered.map((row, index) => (
                  <tr key={row.id} className={index % 2 === 0 ? "bg-white" : "bg-gray-50/70"}>
                    <td
                      className={`${td} sticky left-0 z-10 ${
                        index % 2 === 0 ? "bg-white" : "bg-gray-50"
                      }`}
                      title={row.tId}
                    >
                      {row.orgName}
                    </td>
                    <td className={td} title={row.email}>
                      {row.email || "—"}
                    </td>
                    <td className={tdMuted}>{row.employeeId}</td>
                    <td className={tdMuted}>{row.department || "—"}</td>

                    <td className={td}>{yn(row.aiProfileSet)}</td>
                    <td className={tdMuted}>{row.aiProfileLastUpdated || "—"}</td>
                    <td className={td}>{row.aiProfileAnsweredCount}</td>
                    <td className={td}>{yn(row.aiProfileQ1Answered)}</td>
                    <td className={td}>{yn(row.aiProfileQ2Answered)}</td>
                    <td className={td}>{yn(row.aiProfileQ3Answered)}</td>
                    <td className={td}>{yn(row.aiProfileQ4Answered)}</td>
                    <td className={td}>{yn(row.aiProfileQ5Answered)}</td>
                    <td className={td}>{yn(row.aiProfileQ6Answered)}</td>
                    <td className={td}>{yn(row.aiProfileQ7Answered)}</td>

                    <td className={tdMuted} title={row.notificationDays}>
                      <span className="inline-block max-w-[10rem] truncate align-bottom">
                        {row.notificationDays || "—"}
                      </span>
                    </td>
                    <td className={td}>{row.notificationDaysCount}</td>
                    <td className={td}>{row.notificationDiDaysCount}</td>
                    <td className={td}>{row.notificationFrDaysCount}</td>
                    <td className={td}>{yn(row.notificationDiEnabled)}</td>
                    <td className={td}>{yn(row.notificationFrEnabled)}</td>

                    <td className={td}>{yn(row.diMonday)}</td>
                    <td className={td}>{yn(row.diTuesday)}</td>
                    <td className={td}>{yn(row.diWednesday)}</td>
                    <td className={td}>{yn(row.diThursday)}</td>
                    <td className={td}>{yn(row.diFriday)}</td>

                    <td className={td}>{yn(row.frMonday)}</td>
                    <td className={td}>{yn(row.frWednesday)}</td>
                    <td className={td}>{yn(row.frFriday)}</td>

                    <td className={td}>{countCell(row.pwaDiTue)}</td>
                    <td className={td}>{countCell(row.pwaDiWed)}</td>
                    <td className={td}>{countCell(row.pwaDiThu)}</td>
                    <td className={td}>{countCell(row.pwaDiFri)}</td>
                    <td className={td}>{countCell(row.pwaDailySuggestion)}</td>
                    <td className={td}>{countCell(row.pwaMwf)}</td>
                    <td className={td}>{countCell(row.pwaByb)}</td>
                    <td className={td}>{countCell(row.pwaHappyGoal)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
