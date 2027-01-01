# status-bar

A vertical GTK4 status bar for Hyprland written in TypeScript with AGS.

The bar attaches to the right edge of every connected monitor with exclusive window layering. It shows Hyprland workspaces at the top and rotated quota, date, and time labels at the bottom.

## Widgets

- **Hyprland workspaces.** Subscribes to `AstalHyprland` and renders buttons for workspaces with positive IDs in ascending order. Clicking a button runs `hyprctl dispatch hl.dsp.focus({ workspace = <id> })`, and the focused workspace gets the `.current` CSS class.
- **Gemini and Codex quotas.** The label shows two percentages remaining, Gemini first and Codex second. It polls `agy usage --json` for Gemini's weekly quota and calls `account/rateLimits/read` on `codex app-server` for the ChatGPT plan quota every 5 minutes. The Codex percentage is the lowest remaining percentage across its reported windows. Hover for provider names, quota windows, and reset times. The bar shows either reading on its own if the other isn't available, and marks previous readings stale in the tooltip if a refresh fails.
- **Date and time.** Polls the local clock every 1000 ms and formats the date as `Day DD Mon` above `HH:MM`. `RotatedLabel` draws text rotated 90 degrees clockwise inside a GTK `drawingarea` using `PangoCairo`.

## Requirements

- AGS v3 with GTK4 and Astal support
- `ags` and `gnim` npm packages
- Hyprland with `AstalHyprland` and `hyprctl`
- `agy` CLI in `PATH` or `~/.local/bin/agy` for the Gemini quota widget
- `codex` CLI in `PATH` or `~/.local/bin/codex`, signed in with ChatGPT, for the Codex quota
- `Noto Sans` font for the default stylesheet

> [!NOTE]
> Workspace buttons invoke `hyprctl dispatch hl.dsp.focus({ workspace = <id> })`. If your Hyprland configuration does not register that dispatcher, change the argument in [widget/Bar.tsx](widget/Bar.tsx) to `workspace` before running.

## Installation and usage

1. Clone the repository and install packages:

```bash
git clone https://github.com/ireallywantthatname/status-bar.git
cd status-bar
npm install
```

2. Generate GObject introspection types for TypeScript:

```bash
ags types
```

3. Run the status bar from the repository root:

```bash
ags run app.ts
```

Or pass the project directory:

```bash
ags run -d .
```

> [!TIP]
> Without `-d`, `ags run` looks for an entry file in `~/.config/ags`. Symlink or copy this directory to `~/.config/ags` to run `ags run` with no arguments.

## Configuration and styling

Edit [widget/usage.ts](widget/usage.ts) to adjust quota polling. Edit [widget/Bar.tsx](widget/Bar.tsx) to adjust `TOP | RIGHT | BOTTOM` window anchoring, widget layout, or clock polling. Edit [style.scss](style.scss) to change the `#000000` background, `#c0c0c0` border and foreground colors, `Noto Sans` font, or `12px 8px` panel padding. Workspace buttons invert to `#c0c0c0` background and `#000000` text on hover, focus, active, checked, and `.current` states.

## Project structure

| File | Purpose |
| --- | --- |
| [app.ts](app.ts) | Entry point that loads `style.scss` and mounts `Bar` on each monitor. |
| [widget/Bar.tsx](widget/Bar.tsx) | Panel window and `Workspaces`, `Usage`, `Clock`, and `RotatedLabel` components. |
| [widget/usage.ts](widget/usage.ts) | Shared Gemini and Codex quota polls. |
| [style.scss](style.scss) | GTK4 styles for `window.Bar`, `.Panel`, labels, and workspace buttons. |
| [env.d.ts](env.d.ts) | TypeScript module declarations for `.scss`, `.css`, `.blp`, `inline:*`, and `SRC`. |
| [tsconfig.json](tsconfig.json) | Strict TypeScript configuration targeting ES2020 with the `ags/gtk4` JSX runtime. |
| [package.json](package.json) | Dependencies for `ags` and `gnim` along with Prettier options. |
