import { CalendarDays } from "lucide-react";
import type { InputHTMLAttributes } from "react";
import { displayDate } from "./calendar-data";

export function CalendarDateInput(props: InputHTMLAttributes<HTMLInputElement> & { value: string }) {
  return <span className="calendar-date-input">
    <span aria-hidden="true">{props.value ? displayDate(props.value) : "选择日期"}</span>
    <CalendarDays size={17} aria-hidden="true" />
    <input {...props} type="date" />
  </span>;
}
