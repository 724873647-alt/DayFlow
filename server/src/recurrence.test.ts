import { expect, it } from "vitest";
import { occurrences,rule } from "./recurrence.js";
it("07-01 anchors month ends and leap dates without drift",()=>{
 expect(occurrences({frequency:"monthly",start:"2028-01-31",count:3})).toEqual(["2028-01-31","2028-02-29","2028-03-31"]);
 expect(occurrences({frequency:"weekday",start:"2027-01-02",count:2})).toEqual(["2027-01-04","2027-01-05"]);
 expect(occurrences({frequency:"weekly",start:"2026-12-30",count:2})).toEqual(["2026-12-30","2027-01-06"]);
 expect(rule.safeParse({frequency:"daily",start:"2031-02-29",count:2}).success).toBe(false);
 expect(rule.safeParse({frequency:"daily",start:"2031-02-28",count:53}).success).toBe(false);
});
