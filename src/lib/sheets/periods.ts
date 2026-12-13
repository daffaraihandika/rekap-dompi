import "server-only";
import { financePeriod } from "@/lib/finance/portfolio";

const months = [
  ["jan", "januari", "january"], ["feb", "februari", "february"], ["mar", "maret", "march"],
  ["apr", "april"], ["mei", "may"], ["jun", "juni", "june"], ["jul", "juli", "july"],
  ["agu", "ags", "agt", "agustus", "aug", "august"], ["sep", "sept", "september"],
  ["okt", "oktober", "oct", "october"], ["nov", "november"], ["des", "desember", "dec", "december"],
];
const rangeTitle = /^(\d{1,2})\s+([a-z]+)\.?(?:\s+(\d{4}))?\s*[-–—]\s*(\d{1,2})\s+([a-z]+)\.?\s+(\d{4})$/i;
const dayInMs = 86_400_000;

function isoDate(year: number, month: number, day: number) {
  if (year < 1000 || year > 9999 || month < 1 || day < 1) return;
  const date = new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
  if (date === [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-")) return date;
}

function candidate(title: string) {
  const match = title.trim().match(rangeTitle);
  if (!match) return;
  const [, startDay, startName, startYear, endDay, endName, endYear] = match;
  const startMonth = months.findIndex((aliases) => aliases.includes(startName.toLowerCase())) + 1;
  const endMonth = months.findIndex((aliases) => aliases.includes(endName.toLowerCase())) + 1;
  const year = Number(endYear);
  const from = isoDate(startYear ? Number(startYear) : year - Number(startMonth > endMonth), startMonth, Number(startDay));
  const to = isoDate(year, endMonth, Number(endDay));
  if (!from || !to || from > to) return;
  const days = Array.from({ length: 31 }, (_, index) => index + 1).filter((day) => {
    const period = financePeriod(from, day);
    return period.start === from && Date.parse(period.end) - dayInMs === Date.parse(to);
  });
  if (days.length) return { from, days };
}

export function periodTabTitle({ start, end }: ReturnType<typeof financePeriod>) {
  const last = new Date(Date.parse(end) - dayInMs).toISOString().slice(0, 10);
  const labels = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const label = (date: string, withYear: boolean) => {
    const [year, month, day] = date.split("-").map(Number);
    return day + " " + labels[month - 1] + (withYear ? " " + year : "");
  };
  return label(start, start.slice(0, 4) !== last.slice(0, 4)) + " - " + label(last, true);
}

export function matchesPeriodTitle(title: string, start: string, day: number) {
  const period = candidate(title);
  return period?.from === start && period.days.includes(day);
}

export function suggestSheetPeriods(tabs: { sheetId: number; title: string }[], preferred: number, saved: Record<string, number>) {
  const matches = tabs.flatMap(({ sheetId, title }) => {
    const period = candidate(title);
    return period ? [{ sheetId, ...period }] : [];
  });

  let periodDay = preferred;
  if (!Object.keys(saved).length) {
    const score = (day: number) => new Set(matches.filter((match) => match.days.includes(day)).map((match) => match.from)).size;
    let best = score(preferred);
    for (let day = 1; day <= 31; day++) {
      const count = score(day);
      if (count > best) {
        best = count;
        periodDay = day;
      }
    }
  }

  const savedIds = new Set(Object.values(saved));
  const byDate = new Map<string, number[]>();
  for (const { sheetId, from, days } of matches) {
    if (from in saved || savedIds.has(sheetId) || !days.includes(periodDay)) continue;
    const ids = byDate.get(from) ?? [];
    ids.push(sheetId);
    byDate.set(from, ids);
  }
  const dates: Record<number, string> = Object.fromEntries(Object.entries(saved).map(([date, id]) => [id, date]));
  let detected = 0;
  for (const [date, ids] of byDate) {
    if (ids.length !== 1) continue;
    dates[ids[0]] = date;
    detected++;
  }
  return { periodDay, dates, detected };
}
