const DAY_MS=86_400_000;
const JST_MS=9*3_600_000;

export function tokyoDate(time=Date.now()){
  return new Date(time+JST_MS).toISOString().slice(0,10);
}

export function addDays(day:string,days:number){
  return new Date(Date.parse(day)+days*DAY_MS);
}

export function isoDay(date:Date){
  return date.toISOString().slice(0,10);
}

export function tokyoStart(day:string){
  return new Date(Date.parse(day)-JST_MS).toISOString();
}
