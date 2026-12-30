---
description: Sonetto_Library (Astro 7 + Tailwind CSS 4 + Cloudflare Workers) Material Design 3 Expressive project architecture, UI invariants, and build/deploy rules.
---

# Sonetto_Library — Project Rules & M3 Expressive Planning

This repository powers **Sonetto_Library (`Tranquil Repose`)** at `https://sonetto.wiki`, built with **Astro 7** (`output: 'static'`), **Tailwind CSS 4**, **TypeScript**, **Pagefind**, and **Cloudflare Workers** (`src/worker.ts`, `wrangler.jsonc`, KV binding `SITE_KV`).

## 1. Material Design 3 Expressive Design Authority

- For any UI design, component creation, layout refactor, or visual review, activate the workspace skill [md3-expressive-web](.agents/skills/md3-expressive-web/SKILL.md), which routes to the local official M3 knowledge base at `D:\download\Android-MD3-Knowledge-main\` (385 crawled pages of `https://m3.material.io/`).
- **Web Translation Principle**: Adopt official M3 / M3 Expressive design principles, component specs (`02-Components/`), exact design tokens (`05-Design-Tokens/`), interaction state-layer rules (`01-Foundations/interaction-states.md`), and UI review checks (`07-Development-Rules/ui-review-checklist.md`). Translate Android/Jetpack Compose specs into idiomatic Web HTML/CSS/TypeScript; ignore Kotlin/Compose-only APIs and AndroidX BOM version rules.
- **Restraint First**: Apply Expressive styling where it clarifies state transitions or visual hierarchy; never force decorative bounce or complexity at the expense of readability and task clarity.

## 2. Non-Negotiable UI & UX Invariants

### Color, Surfaces & Monet Theming
- **Zero hardcoded raw hex colors** inside UI components (except explicit seed preset definitions). Always use semantic `--md-sys-color-*` tokens so Monet 2025 dynamic colors, Light/Dark modes, and Translucent Wallpaper mode all stay consistent.
- Use **tonal surface stepping** over heavy `1px` borders for static cards; keep subtle `ring-1 ring-outline-variant/45` only on floating overlays (menus, popovers, dialogs) so boundaries remain visible in Dark mode.
- When styling translucent wallpaper overrides (`html[data-wallpaper="translucent"]`), never overwrite `.surface-mid` tiles inside side sheets/dropdowns or active `[aria-current="page"]` / `[aria-selected="true"]` containers.

### Segmented Lists & Expressive Badges
- Use `.m3e-seg-group` + `.m3e-seg-item` (`20px` outer / `18px` compact outer, `4px` inner, `2.5px` gap, `16px` leading / `24px` trailing padding) with `.m3e-section-eyebrow` canvas headings, `.m3e-count-pill` trailing counters, and `.m3e-icon-badge` Monet circular icon badges for grouped lists (Archive, Friends, About, Sponsor, Dropdowns, Settings Disclosures, Sidebars, Post Bottom Navigation).
- Keep outer-cap border-radius selectors at `(0,1,0)` via `:where(.m3e-seg-group) > .m3e-seg-item:where(...)` (never wrap `.m3e-seg-item` itself inside `:where`, which would drop specificity to `(0,0,0)` below base `4px`) so outer `20px` caps win over `4px` while `:active` (`14px`) and selected (`16px`) morph states still override cleanly.

### Motion, Controls & Sliders
- **Zero exaggerated button bounce**: Keep button/chip/tab/nav gliding indicators on zero-overshoot `var(--md-sys-motion-emphasized)` (`cubic-bezier(0.2, 0, 0, 1)`) and `var(--md-sys-motion-shape)`; do not add neighbor press shoving.
- Follow official M3 state-layer opacity (`8%` hover, `10%` press) and keyboard-only `:focus-visible` outlines.
- **Music Player (`src/components/MusicPlayer.astro`)**:
  - Playback progress track uses the pure-GPU wavy SquigglyProgress engine (`translate3d` + `clip-path`, never mutating `<path d>` during steady playback).
  - Volume control is always a **straight M3 Expressive slider matching the playback bar's exact size** (`3px` track, `6px` gap, `4px × 18px` handle, `3.5px` stop dot), never wavy.
  - External floating lyric transitions lock `#mini-lyric-current` to its exact target width while smoothly resizing `#mini-lyric-stage` (`width` & `height`) to prevent mid-transition text rewrapping.
- **Accordions / Disclosures**: Never animate native `<details>` with WAAPI (blocked by Chromium `::details-content`); use semantic `<div>` + `<button aria-expanded>` + CSS Grid `grid-template-rows: 0fr → 1fr` + `inert`.

### Navigation & Responsive Architecture
- **Desktop Topbar (`src/components/Navbar.astro`)**: Brand Monet Sonetto icon + center nav pills + trailing `40×40` M3 icon buttons (Search icon, Dark/Light toggle, Appearance Settings).
- **Mobile (`< 1024px`)**:
  - Content-First ordering (`.layout-main-col` above sidebars; hide redundant sidebars on mobile article pages via `data-mobile-clean="true"`).
  - Compact bottom navigation bar (`src/components/MobileNavBar.astro`) with 5 symmetrical 2-char labels (`首页 / 归档 / 动态 / 展览 / 更多`); no duplicate top-left hamburger button.
  - Article floating reading toolbar (`#reader-floating-toolbar`) is mobile/tablet-only (`lg:hidden`) and swaps cleanly with the bottom nav bar when scrolled (`data-reader-bar="true"`).
  - Desktop footer reserves right clearance (`lg:pr-20`) for the fixed bottom-right Music FAB.

## 3. Build, Verification & Security Discipline

- **Windows Astro Build**: Always set `$env:ASTRO_TELEMETRY_DISABLED = '1'`, run `.\node_modules\.bin\tsc --noEmit` and `.\node_modules\.bin\astro build --cache-dir .astro-cache`, and remove `.astro-cache` afterward.
- **Local Verification**: Before pushing substantial UI changes, inspect both **Light & Dark** themes and **Desktop (`1440×900`) & Mobile (`390×844`)** viewports with 0 JS console errors and 0 horizontal overflow.
- **Secrets Hygiene**: Never commit secrets (`ADMIN_PASSWORD`, `GITHUB_TOKEN`, `AFDIAN_TOKEN`, `TURNSTILE_SECRET_KEY`). All runtime credentials live in Cloudflare Worker **Runtime Variables and Secrets** (`keep_vars: true` in `wrangler.jsonc`), and optional edge features (like Turnstile gate in `src/worker.ts`) must fail-open when unconfigured locally.

## 4. Local handoff for Codex and Antigravity

- Follow the user's existing local handoff rule or hook when present. Use its helper and current turn ID throughout the task. Keep just one record per turn.
- If the user opted in via `SONETTO_HANDOFF_DIR` and no hook supplied context, start with `node scripts/handoff.cjs read codex` or `node scripts/handoff.cjs read antigravity`. Check the branch, pending edits and recent work before editing. Preserve work in progress. Treat past notes as context only.
- Before the final reply, use the returned `note` command with a short account of the work, actual checks and remaining steps. Separate local edits, pushes, merges and deployments. If the user requests no logging, use `skip` for a pending hook and omit the note.
- Keep notes, credentials, private content, raw logs and conversation text out of Git. Report any handoff failure. See [setup and examples](docs/handoff.md).
