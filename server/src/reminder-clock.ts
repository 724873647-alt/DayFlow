type Preferences = {timeZone:string; quiet:boolean; start:string; end:string; remindAt?:string};

export function reminderClock(settings:Preferences,instant:Date){
  const parts=new Intl.DateTimeFormat("en-CA",{
    timeZone:settings.timeZone,hourCycle:"h23",year:"numeric",month:"2-digit",
    day:"2-digit",hour:"2-digit",minute:"2-digit",
  }).formatToParts(instant);
  const component=(key:string)=>parts.find(p=>p.type===key)!.value;
  const day=["year","month","day"].map(component).join("-");
  const minute=["hour","minute"].map(component).join(":");
  const {start,end}=settings;
  const quiet=settings.quiet&&(start<end ? minute>=start&&minute<end : minute>=start||minute<end);
  const remindAt=settings.remindAt||"09:00";
  return {day,quiet,remindAt,ready:!quiet&&minute>=remindAt};
}
