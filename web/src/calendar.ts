/** Tax calendar data and reminder helpers shared by the Calendar page, Home and the sidebar. */
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";

export interface TaxEvent {
  id: string;
  date: string;
  title: string;
  detail: string;
  who: string;
  tax_year: string;
  sources: Array<{ title: string; url: string }>;
  origin: string;
  verification: string;
  dismissed: boolean;
}
export interface TaxCalendar {
  name: string;
  note: string;
  compiled: string;
  events: TaxEvent[];
}

/** Days from today (local) to the event date; 0 means today, negative means past. */
export function daysUntil(date: string, now = new Date()): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const [y, m, d] = date.split("-").map(Number);
  return Math.round((new Date(y, m - 1, d).getTime() - today.getTime()) / 86_400_000);
}

export function whenText(days: number): string {
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days < 0) return days === -1 ? "Yesterday" : `${-days} days ago`;
  if (days < 60) return `In ${days} days`;
  const months = Math.round(days / 30.4);
  return months < 24 ? `In about ${months} months` : `In about ${Math.round(days / 365)} years`;
}

export const fmtLongDate = (date: string) =>
  new Date(date + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "long", year: "numeric" });

/** Events with reminders on that fall within the next `windowDays` days (today included). */
export const dueSoon = (cal: TaxCalendar | null, windowDays: number) =>
  (cal?.events ?? []).filter((e) => !e.dismissed && daysUntil(e.date) >= 0 && daysUntil(e.date) <= windowDays);

let listeners: Array<() => void> = [];
/** Tell every mounted calendar view to reload (after a reminder changes). */
export const calendarChanged = () => listeners.forEach((fn) => fn());

export function useCalendar() {
  const [cal, setCal] = useState<TaxCalendar | null>(null);
  const load = useCallback(() => {
    api.get<TaxCalendar>("/calendar").then(setCal).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    listeners.push(load);
    // Re-check once an hour so "today" and "tomorrow" stay right if the app stays open.
    const timer = setInterval(load, 3_600_000);
    return () => {
      listeners = listeners.filter((fn) => fn !== load);
      clearInterval(timer);
    };
  }, [load]);
  return cal;
}
