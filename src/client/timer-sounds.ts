import type { ActiveTimer, TimerSession, TimerSounds } from '../shared/models.js';
import { api } from './api.js';
import { readPreference } from './preferences.js';

const labels = {start:'開始',focus:'集中終了',short:'短休憩・単発休憩の終了',long:'長休憩の終了',tick:'毎秒のチック音'} as const;
const tones = {off:'なし',bell:'ベル',chime:'チャイム',clock:'古時計','high-tick':'高音チック'} as const;
type Phase = keyof typeof labels;
type Tone = keyof typeof tones;
const choices = Object.keys(labels) as Phase[];
const completionChoices=['focus','short','long'] as const;
const off:TimerSounds={start:'off',focus:'off',short:'off',long:'off',tick:'off'};
let preferences:TimerSounds=off;
let saving=false, initializing=false;
let audio:AudioContext|undefined;
const buffers=new Map<string,AudioBuffer>();
const loading=new Map<string,Promise<void>>();
type Completion=Pick<TimerSession,'id'|'kind'|'break_type'|'ended_at'>;
const observed=new Map<string,number>();
const recentMs=20_000;
let activeSince=Infinity, session=0, polling=false;
let lastTick:{segment:string;remaining:number}|undefined;

function toneChoices(phase:Phase):Tone[]{
  return phase==='tick'?['off','clock','high-tick']:['off','bell','chime'];
}

function updateControls(){
  for(const select of document.querySelectorAll<HTMLSelectElement>('[data-timer-sound]')){
    select.value=preferences[select.dataset.timerSound as Phase];
    select.disabled=saving;
  }
}

export function syncTimerSounds(saved:TimerSounds|null) {
  if(saving)return;
  if(saved){
    preferences=saved;
  }else if(!initializing){
    const legacy=Object.fromEntries(choices.flatMap(phase=>{
      const tone=readPreference('timer-sound.'+phase) as Tone|null;
      return tone&&toneChoices(phase).includes(tone)?[[phase,tone]]:[];
    }));
    if(Object.keys(legacy).length){
      initializing=true;
      const current=session;
      void api<TimerSounds>('/timer/sounds','PUT',{...legacy,initialize:true}).then(result=>{
        if(current===session&&!saving)syncTimerSounds(result);
      }).catch(()=>{}).finally(()=>{if(current===session)initializing=false;});
    }
  }
  updateControls();
  if(audio)void preloadSounds();
}

export async function setTimerSound(phase:string,value:string) {
  if(saving||!Object.hasOwn(labels,phase))return;
  saving=true;
  const current=session;
  for(const select of document.querySelectorAll<HTMLSelectElement>('[data-timer-sound]'))select.disabled=true;
  try{
    if(value!=='off')void unlockAudio();
    const saved=await api<TimerSounds>('/timer/sounds','PUT',{[phase]:value});
    if(current===session)preferences=saved;
  }finally{
    if(current===session){
      saving=false;
      updateControls();
      if(audio)void preloadSounds();
    }
  }
}

export function renderTimerSounds() {
  return `<section class="panel"><h2>タイマーの音</h2><p class="muted">この設定はWebとCLIで共通です。</p><div class="timer-sound-settings">
    ${choices.map(phase=>`<div class="row"><label>${labels[phase]}<select data-timer-sound="${phase}" ${saving?'disabled':''}>
      ${toneChoices(phase).map(value=>
        `<option value="${value}" ${preferences[phase]===value?'selected':''}>${tones[value]}</option>`).join('')}
      </select></label><button type="button" data-act="preview-timer-sound" data-id="${phase}" aria-label="${labels[phase]}の音を試聴">試聴</button></div>`).join('')}
  </div></section>`;
}

async function unlockAudio() {
  if(!window.AudioContext)return;
  try{
    audio??=new AudioContext();
    if(audio.state!=='running')await audio.resume();
  }catch{/* Playback depends on permission and device availability. */}
}

const sampleName=(tone:Tone,second:number)=>tone==='clock'||tone==='high-tick'?`${tone}-${second%2}`:tone;

async function preloadSounds(){
  if(!audio)return;
  const context=audio;
  const samples=new Set(choices.flatMap(phase=>{
    const tone=preferences[phase];
    return tone==='off'?[]:[sampleName(tone,0),sampleName(tone,1)];
  }));
  await Promise.all([...samples].map(name=>{
    if(buffers.has(name))return;
    if(!loading.has(name)){
      const request=fetch('/sounds/'+name+'.wav').then(response=>{
        if(!response.ok)throw Error('Timer sound unavailable');
        return response.arrayBuffer();
      }).then(data=>context.decodeAudioData(data)).then(buffer=>{buffers.set(name,buffer);})
        .catch(()=>{}).finally(()=>{loading.delete(name);});
      loading.set(name,request);
    }
    return loading.get(name);
  }));
}

export async function prepareTimerSound(){
  if(choices.some(phase=>preferences[phase]!=='off')){
    await unlockAudio();
    await preloadSounds();
  }
}

function play(tone:Tone,second=0) {
  const buffer=buffers.get(sampleName(tone,second));
  if(!buffer||audio?.state!=='running')return false;
  const source=audio.createBufferSource();
  source.buffer=buffer;
  source.connect(audio.destination);
  source.onended=()=>source.disconnect();
  source.start();
  return true;
}

function playSignal(tone:Tone) {
  if(tone==='off'||play(tone)||!audio)return;
  const current=session;
  void preloadSounds().then(()=>{
    if(current===session&&!document.hidden)play(tone);
  });
}

export async function previewTimerSound(phase:string) {
  if(!Object.hasOwn(labels,phase)||preferences[phase as Phase]==='off')return 'なしを選択中です';
  await prepareTimerSound();
  return play(preferences[phase as Phase])?'':'このブラウザでは音を再生できません';
}

function timerTone(timer:Completion) {
  return preferences[timer.kind==='focus'?'focus':timer.break_type==='long'?'long':'short'];
}

export function resetTimerSounds(serverTime?:string) {
  activeSince=serverTime?Date.parse(serverTime)+1:Infinity;
  observed.clear();
  lastTick=undefined;
  preferences=off;
  saving=false;
  initializing=false;
  session++;
}

export function updateTimerSound(timer:ActiveTimer|null,remaining:number,serverTime:number) {
  const previous=lastTick;
  lastTick=undefined;
  if(!timer||timer.status!=='running'||!timer.segment_started_at||remaining<=0)return;
  const segment=timer.id+':'+timer.segment_started_at;
  lastTick={segment,remaining};
  if(document.hidden)return;
  if(previous?.segment===segment){
    if(previous.remaining>remaining)play(preferences.tick,remaining);
  }else if(!timer.elapsed_seconds&&!timer.elapsed_milliseconds){
    const started=Date.parse(timer.segment_started_at);
    if(started>=activeSince&&serverTime-started<=recentMs)playSignal(preferences.start);
  }
}

function playCompletions(history:Completion[],serverNow:string) {
  const serverTime=Date.parse(serverNow);
  const cutoff=Math.max(activeSince,serverTime-recentMs);
  for(const [id,time] of observed)if(time<cutoff)observed.delete(id);
  let sound:Tone='off';
  for(const timer of history){
    const ended=Date.parse(timer.ended_at??'');
    if(!(ended>=cutoff&&ended<=serverTime)||observed.has(timer.id))continue;
    observed.set(timer.id,ended);
    if(sound==='off')sound=timerTone(timer);
  }
  if(!document.hidden)playSignal(sound);
}

export function playCompletedTimer(history:TimerSession[],serverNow:string) {
  playCompletions(history.filter(timer=>timer.status==='completed'),serverNow);
}

export async function pollCompletedTimers() {
  if(polling||document.hidden||!navigator.onLine||audio?.state!=='running'||!completionChoices.some(phase=>preferences[phase]!=='off'))return;
  const current=session;
  polling=true;
  try{
    const recent=await api<{history:Completion[];server_now:string}>('/timer/completions');
    if(current===session)playCompletions(recent.history,recent.server_now);
  }catch{/* Sounds resume when connectivity returns. */}
  finally{polling=false;}
}
