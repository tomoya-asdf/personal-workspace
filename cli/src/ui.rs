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
use dialoguer::{theme::ColorfulTheme, Select};
use std::io::{self, IsTerminal, Stdout, Write};
use unicode_width::UnicodeWidthChar;

pub const TITLE: &str = concat!("Personal Workspace  v", env!("CARGO_PKG_VERSION"));
pub type Item<'a> = (&'a str, &'a str);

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
    if items.is_empty() {
        return Ok(None);
    }
    let (width, height) = terminal::size().unwrap_or((0, 0));
    if !io::stdin().is_terminal() || !io::stdout().is_terminal() || width < 24 || height < 8 {
        let theme = ColorfulTheme::default();
        let labels: Vec<_> = items.iter().map(|item| item.0).collect();
        return Ok(Select::with_theme(&theme)
            .with_prompt(format!("{TITLE} | {detail}"))
            .items(&labels)
            .default(selected)
            .interact_opt()?);
    }

    let mut screen = Screen::enter()?;
    let mut selected = selected;
    let mut first = 0;
    let mut redraw = true;
    let mut layout = Layout::new(width, height);
    loop {
        if redraw {
            let selected_row = selected / layout.columns;
            first = first
                .min(selected_row)
                .max((selected_row + 1).saturating_sub(layout.rows));
            layout.draw(&mut screen.0, detail, items, selected, first)?;
        }
        redraw = true;
        let last = items.len() - 1;
        match event::read()? {
            Event::Key(key) if matches!(key.kind, KeyEventKind::Press | KeyEventKind::Repeat) => {
                match key.code {
                    KeyCode::Enter => return Ok(Some(selected)),
                    KeyCode::Esc => return Ok(None),
                    KeyCode::Char('c' | 'C') if key.modifiers.contains(KeyModifiers::CONTROL) => {
                        return Err(io::Error::from(io::ErrorKind::Interrupted).into());
                    }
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
                        return Ok(Some(index));
                    }
                    redraw = false;
                }
                MouseEventKind::ScrollDown => selected = (selected + layout.columns).min(last),
                MouseEventKind::ScrollUp => selected = selected.saturating_sub(layout.columns),
                _ => redraw = false,
            },
            Event::Resize(width, height) => {
                layout = Layout::new(width, height);
                first = 0;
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
}

impl Layout {
    const TOP: u16 = 4;

    fn new(width: u16, height: u16) -> Self {
        let inside = width.saturating_sub(1).min(104);
        let columns = if width >= 74 { 2 } else { 1 };
        let card_height = if height >= 22 { 3 } else { 1 };
        Self {
            x: (width - inside) / 2,
            width: inside,
            height,
            columns,
            rows: usize::from((height.saturating_sub(Self::TOP + 2) / card_height).max(1)),
            card_height,
            card_width: (inside.saturating_sub(2) / columns as u16).saturating_sub(1),
        }
    }

    fn hit(&self, x: u16, y: u16, first: usize) -> Option<usize> {
        let row = y.checked_sub(Self::TOP)?;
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
        out: &mut Stdout,
        detail: &str,
        items: &[Item<'_>],
        selected: usize,
        first: usize,
    ) -> io::Result<()> {
        queue!(out, Clear(ClearType::All))?;
        if self.height < 7 || self.width < 12 {
            queue!(out, MoveTo(0, 0), Print("Resize window"))?;
            return out.flush();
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
            let y = Self::TOP + (offset / self.columns) as u16 * self.card_height;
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
        let footer = format!(
            "  矢印 選択   Enter / クリック 決定   Esc 終了    {} / {}",
            selected + 1,
            items.len()
        );
        line(
            out,
            (self.x, self.height - 1),
            self.width,
            &footer,
            (GOLD, PANEL),
        )?;
        out.flush()
    }
}

fn line(
    out: &mut Stdout,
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
        let layout = Layout::new(90, 26);
        let left = layout.x + 1;
        let right = left + layout.card_width + 1;
        assert_eq!(layout.hit(left, 4, 0), Some(0));
        assert_eq!(layout.hit(right, 5, 0), Some(1));
        assert_eq!(layout.hit(right, 7, 2), Some(7));
        assert_eq!(layout.hit(left + layout.card_width, 4, 0), None);
        assert_eq!(layout.hit(right, 6, 0), None);
    }
}
