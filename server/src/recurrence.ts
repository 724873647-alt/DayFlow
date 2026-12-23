import { z } from "zod";

export const rule = z.object({
  start:z.iso.date().refine(value=>value>="2000-01-01" && value<="9994-12-31"),
  frequency:z.enum(["daily","weekday","weekly","monthly"]),
  count:z.number().int().min(2).max(52)
});

// Generate civil dates, independent of DST. Reuse the anchor even after a short month.
export function occurrences({start,frequency,count}:z.infer<typeof rule>) {
  const anchor=new Date(start+"T00:00:00Z");
  const date=new Date(anchor);
  const days:string[]=[];
  while(days.length<count) {
    if(frequency!=="weekday" || ![0,6].includes(date.getUTCDay()))days.push(date.toISOString().slice(0,10));
    if(frequency==="monthly"){
      date.setUTCFullYear(anchor.getUTCFullYear(),anchor.getUTCMonth()+days.length+1,0);
      date.setUTCDate(Math.min(anchor.getUTCDate(),date.getUTCDate()));
    }else date.setUTCDate(date.getUTCDate()+(frequency==="weekly"?7:1));
  }
  return days;
}
