use crate::{timer::Snapshot, ui::Notices, val};
use serde_json::Value;
use std::{
    sync::mpsc::{Receiver, RecvTimeoutError},
    time::{Duration, Instant},
};

pub(crate) struct Update {
    pub snapshot: Snapshot,
    pub preferences: Value,
    pub completion: Option<&'static str>,
}

fn sample(tone: &str, second: u64) -> Option<&'static [u8]> {
    let odd = second % 2 == 1;
    Some(match (tone, odd) {
        ("bell", _) => include_bytes!("../../public/sounds/bell.wav"),
        ("chime", _) => include_bytes!("../../public/sounds/chime.wav"),
        ("clock", false) => include_bytes!("../../public/sounds/clock-0.wav"),
        ("clock", true) => include_bytes!("../../public/sounds/clock-1.wav"),
        ("high-tick", false) => include_bytes!("../../public/sounds/high-tick-0.wav"),
        ("high-tick", true) => include_bytes!("../../public/sounds/high-tick-1.wav"),
        _ => return None,
    })
}

pub(crate) fn run(updates: Receiver<Update>, notices: &Notices) {
    let mut update: Option<Update> = None;
    let mut last_remaining = 0;
    let mut reported_failure = false;
    let mut play = |tone: &str, second| {
        if let Some(wav) = sample(tone, second) {
            if !play_wav(wav) && !reported_failure {
                notices
                    .show("タイマー音を再生できません。CLIの音声出力環境を確認してください".into());
                reported_failure = true;
            }
        }
    };
    loop {
        let ticking = update.as_ref().is_some_and(|state| {
            state.snapshot.segment().is_some()
                && state.snapshot.remaining_at(Instant::now()) > 0
                && sample(val(&state.preferences, "tick"), 0).is_some()
        });
        let incoming = if ticking {
            updates.recv_timeout(Duration::from_millis(50))
        } else {
            updates.recv().map_err(|_| RecvTimeoutError::Disconnected)
        };
        match incoming {
            Ok(next) => {
                let changed = update
                    .as_ref()
                    .is_some_and(|prior| prior.snapshot.segment() != next.snapshot.segment());
                if changed || update.is_none() {
                    last_remaining = 0;
                }
                if let Some(phase) = next.completion {
                    play(val(&next.preferences, phase), 0);
                }
                if changed && next.snapshot.just_started() {
                    play(val(&next.preferences, "start"), 0);
                }
                update = Some(next);
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        if let Some(state) = &update {
            let remaining = state.snapshot.remaining_at(Instant::now());
            if state.snapshot.segment().is_some() && remaining > 0 && remaining < last_remaining {
                play(val(&state.preferences, "tick"), remaining);
            }
            last_remaining = remaining;
        }
    }
}

#[cfg(windows)]
fn play_wav(wav: &[u8]) -> bool {
    use windows_sys::Win32::Media::Audio::{PlaySoundA, SND_MEMORY, SND_NODEFAULT, SND_SYNC};

    // Synchronous playback keeps the WAV buffer alive until WinMM has finished using it.
    unsafe {
        PlaySoundA(
            wav.as_ptr(),
            std::ptr::null_mut(),
            SND_MEMORY | SND_NODEFAULT | SND_SYNC,
        ) != 0
    }
}

#[cfg(not(windows))]
fn play_wav(wav: &[u8]) -> bool {
    use std::{
        io::Write,
        process::{Command, Stdio},
        thread,
    };

    let Ok(mut file) = tempfile::Builder::new().suffix(".wav").tempfile() else {
        return false;
    };
    if file.write_all(wav).is_err() {
        return false;
    }
    for player in ["paplay", "pw-play", "aplay"] {
        let Ok(mut child) = Command::new(player)
            .arg(file.path())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        else {
            continue;
        };
        let until = Instant::now() + Duration::from_secs(2);
        loop {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => return true,
                Ok(Some(_)) => break,
                Ok(None) if Instant::now() < until => thread::sleep(Duration::from_millis(15)),
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
            }
        }
    }
    false
}
