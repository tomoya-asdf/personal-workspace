import { mkdir, writeFile } from 'node:fs/promises';

const folder=new URL('../public/sounds/',import.meta.url);
const rate=24000;
const tau=2*Math.PI;
const ramp=(start,end,fraction)=>start*(end/start)**fraction;

function notes(frequencies){
  return time=>frequencies.reduce((sum,frequency,index)=>{
    const elapsed=time-index*0.14;
    if(elapsed<0||elapsed>=0.25)return sum;
    const gain=elapsed<0.016?ramp(0.001,0.12,elapsed/0.016):ramp(0.12,0.001,Math.min(1,(elapsed-0.016)/0.224));
    return sum+gain*Math.sin(tau*frequency*elapsed);
  },0);
}

function tick(from,to,sweep,duration,volume){
  const decay=Math.log(to/from)/sweep;
  return time=>{
    const glide=Math.min(time,sweep);
    const phase=from*Math.expm1(decay*glide)/decay+to*(time-glide);
    const wave=2/Math.PI*Math.asin(Math.sin(tau*phase));
    const gain=ramp(volume,0.001,Math.min(1,time/(duration-0.005)));
    return wave*gain;
  };
}

const tones={
  bell:[0.39,notes([880,660])],
  chime:[0.53,notes([523.25,659.25,783.99])],
  'clock-0':[0.07,tick(240,96,0.045,0.07,0.07)],
  'clock-1':[0.07,tick(345,96,0.045,0.07,0.07)],
  'high-tick-0':[0.05,tick(1240,720,0.022,0.05,0.06)],
  'high-tick-1':[0.05,tick(1490,880,0.022,0.05,0.06)],
};

await mkdir(folder,{recursive:true});
for(const [name,[duration,wave]] of Object.entries(tones)){
  const bytes=Math.round(duration*rate)*2;
  const wav=Buffer.alloc(44+bytes);
  wav.write('RIFF',0);
  wav.writeUInt32LE(wav.length-8,4);
  wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);
  wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(rate,24);
  wav.writeUInt32LE(rate*2,28);
  wav.writeUInt16LE(2,32);
  wav.writeUInt16LE(16,34);
  wav.write('data',36);
  wav.writeUInt32LE(bytes,40);
  for(let offset=0;offset<bytes;offset+=2){
    wav.writeInt16LE(Math.round(wave(offset/(2*rate))*32767),44+offset);
  }
  await writeFile(new URL(name+'.wav',folder),wav);
}
