# Customer frontend

Paths below are under `frontendweb/src/`. Read [the frontend instructions](../frontendweb/AGENTS.md) before changing Next.js code.

## Shell and navigation

- `app/layout.tsx` mounts theme, auth, credit and project providers and global dialogs. `app/(app)/layout.tsx` adds `MainLayout` (navbar, sidebar, content and footer). Keep browsing public. `requireAuth()` opens the login modal for protected actions; return early when it fails. `/login` is also available.
- `AuthContext` distinguishes loading, signed out and signed in. Do not clear user data or flash a login prompt during initialization. Key account-dependent effects on stable identity, not refreshed session objects. `MainLayout` keys AI Editor and Help by user ID so one account does not inherit another's local state. [Access](shared/access.md) owns invite and revocation behavior.
- Home explains the workflow without triggering a paid call. The product update card in `HomePage.tsx` shows the current release label and a short user-facing summary. Signed-in users see newest-created projects, name search and incremental reveal. `ProjectsContext` is shared by Home, Sidebar and folder workspaces. Likes are filtered inside each folder; the old `/liked_projects` route redirects to `/folders`. Optimistic likes must roll back on failure. Keep video previews compact 16:9 with portrait images contained. Project-specific behavior: [workspace](workspace.md).
- Use visible brand **vgAI2** and `hello@vgai2.com` for support. Founder identity and direct contact live in `lib/site.ts`, the about page, contact page and footer. Check `app/layout.tsx`, `robots.ts`, `sitemap.ts`, `manifest.ts`, social images and favicon for SEO changes. Public pages include home, the server-rendered `/how-it-works` guide, about, pricing, terms, cancellation/refund, privacy and contact. The homepage and footer link to the workflow guide without requiring sign-in. The sitemap contains only canonical public URLs; omit modification dates unless they represent real page changes. Private studio routes export `noindex` and stay disallowed in `robots.ts`.

- The bottom-right dock offers **AI Editor** inside project folders and **vgAI2 Help** sitewide. Help stays mounted across routes. AI Editor is keyed by folder and account; changing either switches to a separate workspace and history. On narrow screens the dock takes over the content area instead of squeezing the page. In both chat composers, Enter sends and Shift+Enter inserts a line break. Enter used to confirm IME input and repeated keydown events never submit a paid message.

## Search visibility checks

After a public SEO change is deployed, check the actual HTML, canonical URL, robots directives, `/robots.txt`, and `/sitemap.xml` on the production domain. The canonical origin is `https://vgai2.com`; if `www` is advertised or resolves, either serve a valid certificate with a permanent redirect to the apex or remove the unused DNS alias. Verify ownership in Google Search Console, submit the sitemap, and use URL Inspection on the canonical pages to check Google's actual status or request indexing. A working sitemap and a `site:` query do not prove index coverage. Keep private studio URLs out of the sitemap.

## Studio Help

`StudioHelp.tsx` calls the authenticated `POST /studio-help/messages` endpoint. It sends the question, up to the last three exchanges and an allowlisted page label, never a project ID, script or asset. The backend uses only the checked-in public `backend/app/vgai2_help.md` guide and answers in English, Hindi or Hinglish. It has no tools or account access. Keep the guide current when a user-visible workflow or price changes. Conversations are in memory for the current visit, separate from AI Editor workspaces, and clear on reload or account change. No Help database table is required. See [billing](billing.md) for the fixed charge and refund policy.

## UI conventions

- Use `app/globals.css` tokens (`brand-*`, `bg-action text-action-foreground hover:bg-action-hover`, `surface`, `border`). Keep semantic statuses distinct. Match the pre-hydration theme script and `ThemeProvider`; handle blocked storage, OS defaults, cross-tab changes and reduced motion.
- Render overlays with `createPortal` to `document.body` to escape transformed ancestors. Follow `hooks/useDialogFocus.ts` for Tab, Escape, focus restoration and stacked dialogs. Use accessible names on icon controls. Keep confirmation non-dismissible while submitting; support short screens. Reset form state on reopen with a parent-owned key.
- Preserve skip navigation, focus containment and inert background for the mobile drawer. Desktop-first layouts still need usable small-screen fallbacks. Reserve space with `CardGridSkeleton` matching the real grid and page size.
- Filter before `hooks/usePagination.ts`; reset to page one on filter changes and prepends. Use `LibrarySearch` and `Pagination` for consistent reset, count and announcement behavior. Use `CreditCoinIcon` and the shared balance provider, not page-specific balances.
- Single-image previews use `ImageZoomPopUp` with direct URLs, completion checks, retry, keyboard and gesture zoom. Starter style galleries use `MultipleImageViewCardPopUp` for navigation. Check cached reopen, portrait images, keyboard-only interaction and both themes.
