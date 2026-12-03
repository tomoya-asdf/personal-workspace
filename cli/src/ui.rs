use anyhow::Result;
use crossterm::{
    cursor::{Hide, MoveTo, Show},
    event::{
        self, DisableMouseCapture, EnableMouseCapture, Event, KeyCode, KeyEventKind, KeyModifiers,
        MouseButton, MouseEventKind,
    },
    execute, queue,
    style::{
        Attribute, Color, Print, ResetColor, SetAttribute, SetBackgroundColor, SetForegroundColor,
    },
    terminal::{self, Clear, ClearType, EnterAlternateScreen, LeaveAlternateScreen},
};
use dialoguer::{theme::ColorfulTheme, Input, Select};
use std::{
    collections::VecDeque,
    io::{self, IsTerminal, Stdout, StdoutLock, Write},
    sync::Mutex,
    time::{Duration, Instant},
};
use unicode_width::UnicodeWidthChar;

pub const TITLE: &str = concat!("Personal Workspace  v", env!("CARGO_PKG_VERSION"));
pub type Item<'a> = (&'a str, &'a str);

#[derive(Debug)]
pub struct BackToMenu;

impl std::fmt::Display for BackToMenu {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("メニューに戻る")
    }
}

impl std::error::Error for BackToMenu {}

#[derive(Default)]
pub struct Notices(Mutex<NoticeQueue>);

#[derive(Default)]
struct NoticeQueue {
    pending: VecDeque<String>,
    visible: Option<(String, Instant)>,
}

impl Notices {
    pub fn show(&self, message: String) {
        {
            let mut queue = self.0.lock().unwrap();
            if queue.pending.len() == 50 {
                queue.pending.pop_front();
            }
            queue.pending.push_back(message);
        }
        if io::stdout().is_terminal() {
            let mut out = io::stdout().lock();
            let _ = out.write_all(b"\x07");
            let _ = out.flush();
        }
    }

    fn current(&self) -> String {
        let mut queue = self.0.lock().unwrap();
        if queue
            .visible
            .as_ref()
            .is_none_or(|(_, shown)| shown.elapsed() >= Duration::from_secs(3))
        {
            if let Some(message) = queue.pending.pop_front() {
                queue.visible = Some((message, Instant::now()));
            }
        }
        queue
            .visible
            .as_ref()
            .map(|(message, _)| message.clone())
            .unwrap_or_default()
    }
}

const INK: Color = Color::Rgb {
    r: 17,
    g: 37,
    b: 42,
};
const PANEL: Color = Color::Rgb {
    r: 23,
    g: 44,
    b: 53,
};
const CARD: Color = Color::Rgb {
    r: 32,
    g: 57,
    b: 65,
};
const MINT: Color = Color::Rgb {
    r: 183,
    g: 225,
    b: 203,
};
const MUTED: Color = Color::Rgb {
    r: 177,
    g: 205,
    b: 201,
};
const GOLD: Color = Color::Rgb {
    r: 228,
    g: 179,
    b: 109,
};

pub fn dashboard(detail: &str, items: &[Item<'_>], selected: usize) -> Result<Option<usize>> {
    page(detail, items, selected, &[], None)
}

pub fn menu(
    detail: &str,
    items: &[Item<'_>],
    selected: usize,
    notices: &Notices,
) -> Result<Option<usize>> {
    Ok(choose(detail, items, selected, &[], Some(notices), true, None)?.selection())
}

pub fn input(prompt: &str, initial: &str) -> Result<String> {
    if !io::stdin().is_terminal() || !io::stdout().is_terminal() {
        return Ok(Input::with_theme(&ColorfulTheme::default())
            .with_prompt(prompt)
            .allow_empty(true)
            .with_initial_text(initial)
            .interact_text()?);
    }

    let screen = Screen::enter()?;
    let mut text: Vec<char> = initial.chars().collect();
    let mut cursor = text.len();
    loop {
        let (width, height) = terminal::size()?;
        if width > 5 && height > 3 {
            let width = width - 1;
            let field_width = usize::from(width - 2);
            let mut start = cursor;
            let mut offset = 0;
            while start > 0 {
                let columns = text[start - 1].width().unwrap_or(0);
                if offset + columns >= field_width {
                    break;
                }
                offset += columns;
                start -= 1;
            }
            let visible: String = text[start..].iter().collect();
            let mut out = screen.0.lock();
            queue!(out, Clear(ClearType::All))?;
            line(&mut out, (0, 0), width, TITLE, (MINT, PANEL))?;
            line(&mut out, (0, 1), width, prompt, (MUTED, PANEL))?;
            line(
                &mut out,
                (0, 2),
                width,
                &format!("  {visible}"),
                (MINT, CARD),
            )?;
            line(
                &mut out,
                (0, 3),
                width,
                "  Enter 確定   Esc メニュー",
                (GOLD, PANEL),
            )?;
            queue!(out, MoveTo(2 + offset as u16, 2), Show)?;
            out.flush()?;
        }
        let Event::Key(key) = event::read()? else {
            continue;
        };
        if !matches!(key.kind, KeyEventKind::Press | KeyEventKind::Repeat) {
            continue;
        }
        match key.code {
            KeyCode::Esc => return Err(BackToMenu.into()),
            KeyCode::Enter => return Ok(text.into_iter().collect()),
            KeyCode::Left => cursor = cursor.saturating_sub(1),
            KeyCode::Right => cursor = (cursor + 1).min(text.len()),
            KeyCode::Home => cursor = 0,
            KeyCode::End => cursor = text.len(),
            KeyCode::Backspace if cursor > 0 => {
                cursor -= 1;
                text.remove(cursor);
            }
            KeyCode::Delete if cursor < text.len() => {
                text.remove(cursor);
            }
            KeyCode::Char('a') if key.modifiers.contains(KeyModifiers::CONTROL) => cursor = 0,
            KeyCode::Char('e') if key.modifiers.contains(KeyModifiers::CONTROL) => {
                cursor = text.len()
            }
            KeyCode::Char(c)
                if !c.is_control() && !key.modifiers.contains(KeyModifiers::CONTROL) =>
            {
                text.insert(cursor, c);
                cursor += 1;
            }
            _ => {}
        }
    }
}

pub fn page(
    detail: &str,
    items: &[Item<'_>],
    selected: usize,
    entries: &[String],
    notices: Option<&Notices>,
) -> Result<Option<usize>> {
    Ok(choose(detail, items, selected, entries, notices, false, None)?.selection())
}

pub enum PageUpdate {
    Unchanged,
    Redraw(String, Vec<String>),
    Reload,
}

pub enum PageChoice {
    Selected(usize),
    Closed,
    Reload,
}

impl PageChoice {
    fn selection(self) -> Option<usize> {
        match self {
            Self::Selected(index) => Some(index),
            _ => None,
        }
    }
}

pub fn live_page(
    detail: &str,
    items: &[Item<'_>],
    entries: &[String],
    notices: &Notices,
    update: &mut impl FnMut() -> PageUpdate,
) -> Result<PageChoice> {
    choose(
        detail,
        items,
        0,
        entries,
        Some(notices),
        false,
        Some(update),
    )
}

fn choose(
    detail: &str,
    items: &[Item<'_>],
    selected: usize,
    entries: &[String],
    notices: Option<&Notices>,
    root: bool,
    mut update: Option<&mut dyn FnMut() -> PageUpdate>,
) -> Result<PageChoice> {
    if items.is_empty() {
        return Ok(PageChoice::Closed);
    }
    let (mut width, mut height) = terminal::size().unwrap_or((0, 0));
    if !io::stdin().is_terminal() || !io::stdout().is_terminal() {
        let theme = ColorfulTheme::default();
        let labels: Vec<_> = items.iter().map(|item| item.0).collect();
        for entry in entries {
            println!("{entry}");
        }
        return Ok(Select::with_theme(&theme)
            .with_prompt(format!("{TITLE} | {detail}"))
            .items(&labels)
            .default(selected)
            .interact_opt()?
            .map_or(PageChoice::Closed, PageChoice::Selected));
    }

    let screen = Screen::enter()?;
    let mut selected = selected;
    let mut first = 0;
    let mut entry = 0;
    let mut list_focused = false;
    let mut notice = notices.map(Notices::current).unwrap_or_default();
    let mut redraw = true;
    let mut layout = Layout::new(width, height, entries.len());
    let mut live: Option<(String, Vec<String>)> = None;
    loop {
        let (detail, entries) = live.as_ref().map_or((detail, entries), |(heading, rows)| {
            (heading.as_str(), rows.as_slice())
        });
        if redraw {
            let selected_row = selected / layout.columns;
            first = first
                .min(selected_row)
                .max((selected_row + 1).saturating_sub(layout.rows));
            let mut out = screen.0.lock();
            layout.draw(&mut out, detail, items, selected, first)?;
            layout.draw_entries(&mut out, entries, entry, list_focused)?;
            layout.draw_footer(&mut out, &notice, root)?;
            out.flush()?;
        }
        if !event::poll(Duration::from_millis(250))? {
            let latest = notices.map(Notices::current).unwrap_or_default();
            redraw = latest != notice;
            notice = latest;
            if let Some(update) = &mut update {
                match update() {
                    PageUpdate::Unchanged => {}
                    PageUpdate::Reload => return Ok(PageChoice::Reload),
                    PageUpdate::Redraw(detail, rows) => {
                        if rows.len() != entries.len() {
                            layout = Layout::new(width, height, rows.len());
                            entry = entry.min(rows.len().saturating_sub(1));
                            list_focused &= layout.entry_rows > 0;
                        }
                        live = Some((detail, rows));
                        redraw = true;
                    }
                }
            }
            continue;
        }
        redraw = true;
        let last = items.len() - 1;
        let last_entry = entries.len().saturating_sub(1);
        match event::read()? {
            Event::Key(key) if matches!(key.kind, KeyEventKind::Press | KeyEventKind::Repeat) => {
                match key.code {
                    KeyCode::Char('q' | 'Q') if !key.modifiers.contains(KeyModifiers::CONTROL) => {
                        return Err(BackToMenu.into());
                    }
                    KeyCode::Enter if !list_focused => return Ok(PageChoice::Selected(selected)),
                    KeyCode::Esc => return Ok(PageChoice::Closed),
                    KeyCode::Tab | KeyCode::BackTab
                        if entries.len() > 1 && layout.entry_rows > 0 =>
                    {
                        list_focused = !list_focused;
                    }
                    KeyCode::Up if list_focused => entry = entry.saturating_sub(1),
                    KeyCode::Down if list_focused => entry = (entry + 1).min(last_entry),
                    KeyCode::PageUp if list_focused => {
                        entry = entry.saturating_sub(layout.entry_rows)
                    }
                    KeyCode::PageDown if list_focused => {
                        entry = (entry + layout.entry_rows).min(last_entry)
                    }
                    KeyCode::Home if list_focused => entry = 0,
                    KeyCode::End if list_focused => entry = last_entry,
                    KeyCode::Down => selected = (selected + layout.columns).min(last),
                    KeyCode::Up => selected = selected.saturating_sub(layout.columns),
                    KeyCode::Right => selected = (selected + 1).min(last),
                    KeyCode::Left => selected = selected.saturating_sub(1),
                    KeyCode::PageDown => {
                        selected = (selected + layout.rows * layout.columns).min(last)
                    }
                    KeyCode::PageUp => {
                        selected = selected.saturating_sub(layout.rows * layout.columns)
                    }
                    KeyCode::Home => selected = 0,
                    KeyCode::End => selected = last,
                    _ => redraw = false,
                }
            }
            Event::Mouse(mouse) => match mouse.kind {
                MouseEventKind::Down(MouseButton::Left) => {
                    if let Some(index) = layout
                        .hit(mouse.column, mouse.row, first)
                        .filter(|&i| i <= last)
                    {
                        return Ok(PageChoice::Selected(index));
                    }
                    redraw = false;
                }
                MouseEventKind::ScrollDown if layout.in_entries(mouse.row) => {
                    entry = (entry + 1).min(last_entry);
                    list_focused = true;
                }
                MouseEventKind::ScrollUp if layout.in_entries(mouse.row) => {
                    entry = entry.saturating_sub(1);
                    list_focused = true;
                }
                MouseEventKind::ScrollDown => selected = (selected + layout.columns).min(last),
                MouseEventKind::ScrollUp => selected = selected.saturating_sub(layout.columns),
                _ => redraw = false,
            },
            Event::Resize(columns, lines) => {
                (width, height) = (columns, lines);
                layout = Layout::new(width, height, entries.len());
                first = 0;
                if layout.entry_rows == 0 {
                    list_focused = false;
                }
            }
            _ => redraw = false,
        }
    }
}

struct Screen(Stdout);

impl Screen {
    fn enter() -> io::Result<Self> {
        terminal::enable_raw_mode()?;
        let mut screen = Self(io::stdout());
        execute!(screen.0, EnterAlternateScreen, Hide, EnableMouseCapture)?;
        Ok(screen)
    }
}

impl Drop for Screen {
    fn drop(&mut self) {
        let _ = execute!(
            self.0,
            DisableMouseCapture,
            ResetColor,
            SetAttribute(Attribute::Reset),
            Show,
            LeaveAlternateScreen
        );
        let _ = terminal::disable_raw_mode();
    }
}

struct Layout {
    x: u16,
    width: u16,
    height: u16,
    columns: usize,
    rows: usize,
    card_height: u16,
    card_width: u16,
    entry_rows: usize,
    card_top: u16,
}

impl Layout {
    const TOP: u16 = 4;

    fn new(width: u16, height: u16, entries: usize) -> Self {
        let inside = width.saturating_sub(1).min(104);
        let columns = if width >= 74 { 2 } else { 1 };
        let card_height = if height >= 22 { 3 } else { 1 };
        let entry_rows = entries
            .min(usize::from(height.saturating_sub(9) / 2))
            .min(6);
        let card_top = Self::TOP
            + if entry_rows == 0 {
                0
            } else {
                entry_rows as u16 + 2
            };
        Self {
            x: (width - inside) / 2,
            width: inside,
            height,
            columns,
            rows: usize::from((height.saturating_sub(card_top + 2) / card_height).max(1)),
            card_height,
            card_width: (inside.saturating_sub(2) / columns as u16).saturating_sub(1),
            entry_rows,
            card_top,
        }
    }

    fn in_entries(&self, row: u16) -> bool {
        row >= Self::TOP && row < Self::TOP + self.entry_rows as u16 + 1 && self.entry_rows > 0
    }

    fn hit(&self, x: u16, y: u16, first: usize) -> Option<usize> {
        let row = y.checked_sub(self.card_top)?;
        let x = x.checked_sub(self.x + 1)?;
        let column = usize::from(x / (self.card_width + 1));
        let visible_row = usize::from(row / self.card_height);
        if column >= self.columns
            || visible_row >= self.rows
            || x % (self.card_width + 1) >= self.card_width
            || (self.card_height > 1 && row % self.card_height == 2)
        {
            return None;
        }
        Some((first + visible_row) * self.columns + column)
    }

    fn draw(
        &self,
        out: &mut StdoutLock<'_>,
        detail: &str,
        items: &[Item<'_>],
        selected: usize,
        first: usize,
    ) -> io::Result<()> {
        queue!(out, Clear(ClearType::All))?;
        if self.height < 7 || self.width < 12 {
            queue!(
                out,
                MoveTo(0, 0),
                Print("q 戻る / ウィンドウを広げてください")
            )?;
            return Ok(());
        }
        queue!(out, SetAttribute(Attribute::Bold))?;
        line(
            out,
            (self.x, 1),
            self.width,
            &format!("  ■  {TITLE}"),
            (MINT, PANEL),
        )?;
        queue!(out, SetAttribute(Attribute::NormalIntensity))?;
        line(
            out,
            (self.x, 2),
            self.width,
            &format!("     {detail}"),
            (MUTED, PANEL),
        )?;
        let start = first * self.columns;
        let end = (start + self.rows * self.columns).min(items.len());
        for (offset, &(label, description)) in items[start..end].iter().enumerate() {
            let x = self.x + 1 + (offset % self.columns) as u16 * (self.card_width + 1);
            let y = self.card_top + (offset / self.columns) as u16 * self.card_height;
            let active = start + offset == selected;
            let colors = if active { (INK, MINT) } else { (MINT, CARD) };
            let marker = if active { '›' } else { ' ' };
            line(
                out,
                (x, y),
                self.card_width,
                &format!(" {marker}  {label}"),
                colors,
            )?;
            if self.card_height > 1 {
                let colors = if active { (INK, MINT) } else { (MUTED, CARD) };
                line(
                    out,
                    (x, y + 1),
                    self.card_width,
                    &format!("    {description}"),
                    colors,
                )?;
            }
        }
        Ok(())
    }

    fn draw_footer(&self, out: &mut StdoutLock<'_>, notice: &str, root: bool) -> io::Result<()> {
        if self.height < 7 || self.width < 12 {
            return Ok(());
        }
        if !notice.is_empty() {
            line(
                out,
                (self.x, self.height - 2),
                self.width,
                notice,
                (MINT, PANEL),
            )?;
        }
        let footer = if root {
            "  q 終了   ↑↓←→ 選択   Enter 決定"
        } else if self.entry_rows > 1 {
            "  q メニュー   Tab 一覧 / 操作   ↑↓ 選択   Enter 決定"
        } else {
            "  q メニュー   ↑↓←→ 選択   Enter 決定"
        };
        line(
            out,
            (self.x, self.height - 1),
            self.width,
            footer,
            (GOLD, PANEL),
        )
    }

    fn draw_entries(
        &self,
        out: &mut StdoutLock<'_>,
        entries: &[String],
        selected: usize,
        focused: bool,
    ) -> io::Result<()> {
        if self.entry_rows == 0 || self.width < 12 {
            return Ok(());
        }
        let start = (selected + 1).saturating_sub(self.entry_rows);
        let end = (start + self.entry_rows).min(entries.len());
        line(
            out,
            (self.x, Self::TOP),
            self.width,
            &format!("  一覧  {}–{} / {}", start + 1, end, entries.len()),
            (if focused { GOLD } else { MINT }, PANEL),
        )?;
        for (offset, entry) in entries[start..end].iter().enumerate() {
            let colors = if focused && start + offset == selected {
                (INK, MINT)
            } else {
                (MUTED, CARD)
            };
            line(
                out,
                (self.x, Self::TOP + 1 + offset as u16),
                self.width,
                &format!("  {entry}"),
                colors,
            )?;
        }
        Ok(())
    }
}

fn line(
    out: &mut StdoutLock<'_>,
    (x, y): (u16, u16),
    width: u16,
    text: &str,
    (foreground, background): (Color, Color),
) -> io::Result<()> {
    let mut remaining = usize::from(width);
    let mut formatted = String::new();
    for ch in text.chars().filter(|c| !c.is_control()) {
        let columns = ch.width().unwrap_or(0);
        if columns > remaining {
            break;
        }
        formatted.push(ch);
        remaining -= columns;
    }
    formatted.push_str(&" ".repeat(remaining));
    queue!(
        out,
        MoveTo(x, y),
        SetForegroundColor(foreground),
        SetBackgroundColor(background),
        Print(formatted),
        ResetColor
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clicks_map_to_cards_and_ignore_gaps() {
        let layout = Layout::new(90, 26, 0);
        let left = layout.x + 1;
        let right = left + layout.card_width + 1;
        assert_eq!(layout.hit(left, 4, 0), Some(0));
        assert_eq!(layout.hit(right, 5, 0), Some(1));
        assert_eq!(layout.hit(right, 7, 2), Some(7));
        assert_eq!(layout.hit(left + layout.card_width, 4, 0), None);
        assert_eq!(layout.hit(right, 6, 0), None);
    }
}
