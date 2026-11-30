# JobKit design rules

Short rules every page follows. They come from well-known guides (Google's Material 3, Apple's Human
Interface Guidelines, the book *Refactoring UI*, Nielsen Norman Group usability research and the WCAG
accessibility standard), written here in our own words. The code is in `web/app.css`.

## Layout
- **Respond to the space you have.** Layouts use container queries on the content area (`main`) and
  on cards, not the window width. Collapsing the sidebar or opening a drawer never breaks a page.
- **One page width** (about 1240 px), centred. Reading text stays near 70 characters a line (`.prose`,
  lesson pages).
- **Spacing scale of 4 and 8 px** (`--s-1` … `--s-7`). Related things sit close; groups are separated by
  more space than their insides.
- **Nothing overlaps.** Every flex child that holds text has `min-width: 0` so text can wrap; long words
  break (`overflow-wrap`). `scripts/layout_check.js` checks every page at 375, 768, 1024 and 1440 px with
  the sidebar open and collapsed, in light and dark.

## The side menu (researched 2026-11-30)

What the guidance says, and what JobKit does with it:

| Guidance | Source | In JobKit |
|---|---|---|
| A navigation rail holds 3 to 7 main destinations. | Material navigation rail ([Android docs](https://developer.android.com/develop/ui/compose/components/navigation-rail), [Material 2](https://m2.material.io/components/navigation-rail)) | The collapsed rail shows 6: Home, Job market, Plan, Courses, Jobs, Applications. |
| Each destination has an icon and a short label; do not shrink text to fit long labels. | Same | Each rail item shows a one-word label under the icon (data-rail), at 11 px. |
| Icon labels should be visible without hovering; icons alone are hard to recognise. | [NN/g: icon usability](https://www.nngroup.com/articles/icon-usability/) | No icon-only rail. Tooltips are extra, not the only label. |
| Hidden navigation is found less and used later. | [NN/g: hamburger menus](https://www.nngroup.com/articles/hamburger-menus/) | Desktop keeps the menu visible. Pages not in the rail are one click away in **More**, which is marked when the current page is inside it. |
| On small screens use a bottom bar or a modal drawer, not a rail. | Material rail guidance | Under 821 px: bottom bar with 5 items, and the full drawer. |
| Group items, keep the current page clearly marked. | Material drawer, Apple HIG sidebars | Groups: Your journey, Apply, You (can fold). The current page has a filled icon and tinted row; `aria-current="page"`. |

Other rules: 44 px targets in the rail, visible keyboard focus, the More pop-up works with arrow keys, Home/End and Escape (focus returns to More). The journey is one slim line of 5 parts (done, next, to do) with "3 of 5", not big numbered circles.

## Hierarchy
- **One main action per view** (the filled button). Other actions are outlined or ghost buttons.
- **A clear type scale**: page title 30 px, card title 17 px, body 14.5 px, small 13 px. Weight and colour
  show importance before size does.
- **Colour means something.** Each area of the app has its own colour (jobs blue, applications teal,
  learning green, market purple, AI amber, you slate). Green, amber and red are only for real status.

## Touch, focus, contrast
- Buttons and rows are at least 38 to 44 px tall; touch targets never sit closer than 8 px.
- Every control shows a visible focus ring; everything works with the keyboard (lists reorder with
  Alt+↑/↓, map steps open with Enter).
- Text meets WCAG AA contrast (4.5:1 for body text) in light and dark mode.

## Feedback and motion
- Show progress, not a frozen screen: skeletons while loading, step-by-step Activity for AI work, a
  clear result message after every action.
- Motion is short (150 to 250 ms), eases out, and explains change (things slide to their new place).
  It switches off when the computer asks for reduced motion, or in Appearance.
- Empty states say what to do next, with one button.

## Words
- Plain English, short sentences, common words; explain a term the first time.
- Buttons say what happens ("Build my course", not "Submit").
- Errors say what happened, in the provider's own words where there are some, and what to do.
