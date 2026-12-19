---
name: md3-expressive-web
description: >-
  Material Design 3 and M3 Expressive design specification, token lookup, and UI
  review workflow for Sonetto_Library. Use when designing new pages/components,
  refining spacing, shapes, typography, motion, interaction states, segmented
  lists, sliders, navigation, or auditing UI quality in this web project.
---

# M3 Expressive Web Design & Audit Skill

This skill connects **Sonetto_Library** (Astro 5 + Tailwind CSS 4 + TypeScript) to the curated local Material Design 3 knowledge base at:

`D:\download\Android-MD3-Knowledge-main\`

The knowledge base indexes all **385** official pages of `https://m3.material.io/` (see `00-Metadata/site-map.md`). If the local folder is unavailable on another machine, fall back directly to `https://m3.material.io/`.

## Source & Translation Discipline

1. **Primary design authority**: `D:\download\Android-MD3-Knowledge-main\` (`01-Foundations/`, `02-Components/`, `05-Design-Tokens/`, `07-Development-Rules/ui-review-checklist.md`) backed by `https://m3.material.io/`.
2. **Respect knowledge-base caveats**:
   - Entries marked `⚠️ 推断` are inferences, not official requirements.
   - Entries marked `官方未给 dp` must not have arbitrary official numbers invented for them.
   - Ignore Kotlin / Jetpack Compose APIs, `@OptIn`, and AndroidX BOM version rules in `03-Android-Compose/` and `07-Development-Rules/compose-coding-rules.md`; translate design specs into Web CSS/HTML/TypeScript.
3. **Usability over decoration**: Use M3 Expressive patterns to communicate state continuity and hierarchy — never force bouncy motion or decorative complexity onto every surface.

## Task → Local Reference Routing (Read Before Implementing)

Open the matching file(s) under `D:\download\Android-MD3-Knowledge-main\` before making design decisions:

| Task | Read First (`D:\download\Android-MD3-Knowledge-main\...`) |
|---|---|
| Finding which note covers a `m3.material.io` page | `00-Metadata/site-map.md` |
| New screen / layout structure / breakpoints | `01-Foundations/design-principles.md` → `01-Foundations/layout.md` → `01-Foundations/desktop.md` |
| Color roles, light/dark contrast, Monet dynamic color | `01-Foundations/color-system.md` → `05-Design-Tokens/colors.json` |
| Corner radius scale & shape morphing | `01-Foundations/shape-system.md` → `05-Design-Tokens/shapes.json` |
| Typography & emphasized type scale | `01-Foundations/typography.md` → `05-Design-Tokens/typography.json` |
| Spacing & 4dp rhythm | `01-Foundations/spacing.md` |
| Motion easing, durations & physics | `01-Foundations/motion.md` → `05-Design-Tokens/motion.json` |
| Hover / focus / pressed / disabled state layers | `01-Foundations/interaction-states.md` |
| Elevation & dark-theme surface hierarchy | `01-Foundations/elevation.md` |
| Segmented lists & list slot padding (`56/72/88dp`, `24dp` trailing) | `02-Components/lists.md` |
| Cards vs Lists decision | `02-Components/cards.md` → `02-Components/lists.md` |
| Expressive component rules & restraint | `02-Components/expressive-components.md` |
| Buttons, Icon Buttons, Split Buttons, Button Groups | `02-Components/buttons.md`, `icon-buttons.md`, `split-button.md`, `button-group.md`, `segmented-button.md` |
| Sliders, Loading Indicators, Progress Indicators | `02-Components/slider.md`, `loading-indicator.md`, `progress-indicator.md` |
| Navigation Bar, Drawer, Rail, App Bars, Toolbars | `02-Components/navigation-bar.md`, `navigation-drawer.md`, `navigation-rail.md`, `app-bars.md`, `toolbars.md` |
| Search, Carousel, Snackbar, Side Sheet, Dialogs, Menus | `02-Components/search-bar.md`, `carousel.md`, `snackbar.md`, `side-sheet.md`, `dialogs.md`, `menus.md` |
| Accessibility (touch targets, keyboard, screen reader) | `01-Foundations/accessibility.md` |
| Final UI review & bug audit before sign-off | `07-Development-Rules/ui-review-checklist.md` |

## Android Spec → Sonetto_Library Web Mapping

| Official M3 Spec Concept | Web Implementation in `d:\download\website3.0` |
|---|---|
| `dp` measurements (e.g. `4dp`, `16dp`, `24dp`, `48dp`) | `1dp ≈ 1px` CSS pixels (`4px`, `16px`, `24px`, `48px`) |
| 10-step Shape Scale (`4/8/12/16/20/28/32/48/full`) | `--md-sys-shape-*` tokens & Tailwind `rounded-[...]` in `src/styles/global.css` |
| Expressive Segmented Lists (`20px`/`16px` outer, `4px` inner, `2.5px` gap, `24px` trailing pad) | `.m3e-seg-group` + `.m3e-seg-item` + `.m3e-section-eyebrow` + `.m3e-icon-badge` + `.m3e-count-pill` |
| State layers (`8%` hover, `10%` focus/press) | `color-mix(in srgb, var(--md-sys-color-on-*) 8%/10%, <surface>)` |
| Emphasized Type Scale | `.m3e-display-hero`, `.m3e-headline-emphasized`, `.m3e-title-emphasized`, `.m3e-label-emphasized` |
| `MaterialShapes` / `LoadingIndicator` | `src/components/ExpressiveShape.astro` (12 shapes) & `src/components/M3LoadingIndicator.astro` |
| Standard Slider vs Wavy Progress | `src/components/M3Slider.astro` (straight) vs `.m3e-wavy-bar` (media playback track only) |
| Floating Toolbar | `.m3e-floating-toolbar` (`src/pages/posts/[slug].astro`, mobile-only bottom bar) |
| Snackbar | `src/components/M3Snackbar.astro` via `window.__LUMINA__.showSnackbar()` |

## Pre-Release Self-Audit Workflow

Before declaring substantial UI work complete, walk through `07-Development-Rules/ui-review-checklist.md` adapted for Web:

1. **Four States**: Verify loading, empty (with actionable next step), error (readable + retry), and populated states.
2. **Theme Parity**: Inspect both **Light** and **Dark** modes plus **Translucent Wallpaper** mode; verify zero hardcoded hex values and clear elevation separation in Dark mode.
3. **Responsive & Overflow**: Test Desktop (`1440×900`) and Mobile (`390×844`); verify `0px` horizontal overflow, no overlapping fixed overlays (Music FAB, Back-to-Top, Footer, Mobile Nav Bar, Reader Toolbar, Snackbar).
4. **Interaction & Accessibility**: Verify `>= 48px` interactive targets (or `44px` compact mobile FABs), keyboard `:focus-visible` ring, semantic `aria-label` / `aria-expanded` / `aria-current`, `prefers-reduced-motion` support, and `0` console/page errors.
5. **Astro Lifecycle Safety**: Guard page setup scripts with `dataset.bound` and clean up global listeners with `AbortController` on `astro:before-swap`.
