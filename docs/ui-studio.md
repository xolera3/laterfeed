# Extension UI preview

The preview studio renders the production Svelte components with isolated preview data. It does not access extension storage, YouTube, sign-in or payment services.

## Run and inspect

Run `yarn preview:ui` and open `http://127.0.0.1:4173/src/pages/options/preview/index.html`.

- Use `surface=popup` or `surface=full` to select the layout.
- Use `page=settings|plus|about|identity` to select a surface in the studio. The direct application page uses `#plus` or `#about`; otherwise it opens settings.
- Use `scenario=free|trial|purchased|ended` to initialize Plus preview data on each entry or reload. Omit it to continue the saved preview session.
- Use `profile=personal|work` to select a synthetic YouTube profile after a scenario reset.
- Use `offer=ready|paused|loading|unavailable`, `checkout=none|saved|pending|unknown|ready|failed|expired|completed`, and `ui=ready|checking|signing-in|worker-busy|cancelled|access-error|signout-error|signed-in-free|long-email` for Plus states.
- Use `picker=loading|error|empty` to preview inline playlist picker loading, error, and empty states on Settings (omitting `picker` loads the mock account playlists).
- Use `identityScenario=signed-in|no-email|long-email|cancelled|unavailable|session-unavailable|busy` for the account surface.
- Use `announcement=incident|onboarding` on the direct settings preview and `diagnostics=recording|stopped|error` on the diagnostics preview.

For UI review, open the rendered application directly to avoid the studio toolbar and iframe:

- Popup: `/src/pages/options/preview/app.html?surface=popup&scenario=free#plus`
- Full page: `/src/pages/options/preview/app.html?surface=full&scenario=free#plus`
- Settings: `/src/pages/options/preview/app.html?surface=popup&scenario=free`
- Help: `/src/pages/options/preview/app.html?surface=popup&scenario=free#about`
- Account: `/src/pages/options/preview/identity.html?surface=popup`

Scenario data resets on every entry when the `scenario` parameter is present. Preview data is shared by tabs on the same origin; review cases sequentially. Remove `scenario` to continue existing interactions. These values are preview-only and are not recognized by the live account controller.

Use the studio controls to simulate account, access, checkout, announcement and diagnostics states. These controls modify only preview data and do not initiate network requests or extension operations. Browser-specific behavior must be checked in the installed Chrome or Firefox extension.

For UI changes, inspect popup and full-page layouts, relevant states, keyboard navigation, focus, hover behavior and overflow. Follow the verification requirements in [AGENTS.md](../AGENTS.md); a build is not required for routine UI changes.
