import { api } from './api.js';
import { readPreference, savePreference } from './preferences.js';
const labels = { start: '開始', focus: '集中終了', short: '短休憩・単発休憩の終了', long: '長休憩の終了', tick: '毎秒のチック音' };
const tones = { off: 'なし', bell: 'ベル', chime: 'チャイム', clock: '古時計' };
const choices = Object.keys(labels);
const completionChoices = ['focus', 'short', 'long'];
const preferences = Object.fromEntries(choices.map(phase => [phase, readTone(readPreference('timer-sound.' + phase))]));
let audio;
const observed = new Map();
const recentMs = 20_000;
let activeSince = Infinity, session = 0, polling = false;
let lastTick;
function readTone(value) {
    return value && Object.hasOwn(tones, value) ? value : 'off';
}
export function setTimerSound(phase, value) {
    if (!Object.hasOwn(labels, phase))
        return;
    const key = phase;
    preferences[key] = readTone(value);
    savePreference('timer-sound.' + key, preferences[key]);
}
export function renderTimerSounds() {
    return `<section class="panel"><h2>タイマーの音</h2><div class="timer-sound-settings">
    ${choices.map(phase => `<div class="row"><label>${labels[phase]}<select data-timer-sound="${phase}">
      ${Object.entries(tones).filter(([value]) => value === 'off' || (phase === 'tick' ? value === 'clock' : value !== 'clock')).map(([value, name]) => `<option value="${value}" ${preferences[phase] === value ? 'selected' : ''}>${name}</option>`).join('')}
      </select></label><button type="button" data-act="preview-timer-sound" data-id="${phase}" aria-label="${labels[phase]}の音を試聴">試聴</button></div>`).join('')}
  </div></section>`;
}
export async function prepareTimerSound() {
    if (!choices.some(phase => preferences[phase] !== 'off') || !window.AudioContext)
        return;
    try {
        audio ??= new AudioContext();
        if (audio.state !== 'running')
            await audio.resume();
    }
    catch { /* Playback depends on permission and device availability. */ }
}
function play(tone, second = 0) {
    if (tone === 'off' || audio?.state !== 'running')
        return false;
    const context = audio;
    const start = context.currentTime;
    if (tone === 'clock') {
        const oscillator = context.createOscillator(), envelope = context.createGain();
        oscillator.type = 'triangle';
        oscillator.frequency.setValueAtTime(second % 2 ? 345 : 240, start);
        oscillator.frequency.exponentialRampToValueAtTime(96, start + 0.045);
        envelope.gain.setValueAtTime(0.07, start);
        envelope.gain.exponentialRampToValueAtTime(0.001, start + 0.065);
        oscillator.connect(envelope).connect(context.destination);
        oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
        oscillator.start(start);
        oscillator.stop(start + 0.07);
        return true;
    }
    const notes = tone === 'bell' ? [880, 660] : [523.25, 659.25, 783.99];
    notes.forEach((frequency, index) => {
        const start = context.currentTime + index * 0.14;
        const oscillator = context.createOscillator(), envelope = context.createGain();
        oscillator.frequency.value = frequency;
        envelope.gain.setValueAtTime(0.001, start);
        envelope.gain.exponentialRampToValueAtTime(0.12, start + 0.016);
        envelope.gain.exponentialRampToValueAtTime(0.001, start + 0.24);
        oscillator.connect(envelope).connect(context.destination);
        oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
        oscillator.start(start);
        oscillator.stop(start + 0.25);
    });
    return true;
}
export async function previewTimerSound(phase) {
    if (!Object.hasOwn(labels, phase) || preferences[phase] === 'off')
        return 'なしを選択中です';
    await prepareTimerSound();
    return play(preferences[phase]) ? '' : 'このブラウザでは音を再生できません';
}
function timerTone(timer) {
    return preferences[timer.kind === 'focus' ? 'focus' : timer.break_type === 'long' ? 'long' : 'short'];
}
export function resetTimerSounds(serverTime) {
    activeSince = serverTime ? Date.parse(serverTime) + 1 : Infinity;
    observed.clear();
    lastTick = undefined;
    session++;
}
export function updateTimerSound(timer, remaining, serverTime) {
    const previous = lastTick;
    lastTick = undefined;
    if (!timer || timer.status !== 'running' || !timer.segment_started_at || remaining <= 0)
        return;
    const segment = timer.id + ':' + timer.segment_started_at;
    lastTick = { segment, remaining };
    if (document.hidden)
        return;
    if (previous?.segment === segment) {
        if (previous.remaining > remaining)
            play(preferences.tick, remaining);
    }
    else if (!timer.elapsed_seconds && !timer.elapsed_milliseconds) {
        const started = Date.parse(timer.segment_started_at);
        if (started >= activeSince && serverTime - started <= recentMs)
            play(preferences.start);
    }
}
function playCompletions(history, serverNow) {
    const serverTime = Date.parse(serverNow);
    const cutoff = Math.max(activeSince, serverTime - recentMs);
    for (const [id, time] of observed)
        if (time < cutoff)
            observed.delete(id);
    let sound = 'off';
    for (const timer of history) {
        const ended = Date.parse(timer.ended_at ?? '');
        if (!(ended >= cutoff && ended <= serverTime) || observed.has(timer.id))
            continue;
        observed.set(timer.id, ended);
        if (sound === 'off')
            sound = timerTone(timer);
    }
    if (!document.hidden)
        play(sound);
}
export function playCompletedTimer(history, serverNow) {
    playCompletions(history.filter(timer => timer.status === 'completed'), serverNow);
}
export async function pollCompletedTimers() {
    if (polling || document.hidden || !navigator.onLine || audio?.state !== 'running' || !completionChoices.some(phase => preferences[phase] !== 'off'))
        return;
    const current = session;
    polling = true;
    try {
        const recent = await api('/timer/completions');
        if (current === session)
            playCompletions(recent.history, recent.server_now);
    }
    catch { /* Sounds resume when connectivity returns. */ }
    finally {
        polling = false;
    }
}
