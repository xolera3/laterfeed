# Privacy Policy for Watch Later Feed for YouTube™

**Effective Date:** August 19, 2026

## 1. Introduction

This Privacy Policy applies to the "Watch Later Feed for YouTube™" browser extension ("the Extension"). We respect your privacy and are committed to protecting it. The core design philosophy of this Extension is **Local-First**: all data processing and storage occur exclusively on your device. We do not collect, transmit to our own servers, distribute, or sell your personal data.

## 2. Data We Access and How We Use It

To provide its core functionality, the Extension reads your Watch Later playlist (or a custom playlist you specify) directly from YouTube, acting on your behalf using the authenticated session that is already active in your browser.

### How the Extension communicates with YouTube

The Extension's background service worker makes HTTP requests to YouTube's internal API (InnerTube) — the same API that the YouTube website itself uses. These requests:

- Are made **on your behalf**, using **your existing browser session cookies** (including authentication cookies such as `SAPISID`, `HSID`, and `SSID`) that are already present in your browser for `youtube.com`.
- Are sent with your session credentials and session-identifying headers (e.g. `X-Goog-AuthUser`, `X-Goog-PageId`) to authenticate as you with YouTube's servers.
- Retrieve only your playlist data — specifically the list of videos in your Watch Later or custom playlist, and playback-progress data for each video.
- **Do not perform any action you could not perform manually** on YouTube: they do not post comments, modify your account settings, make purchases, or access any data beyond your playlist.

This network activity is **functionally equivalent to you manually opening your Watch Later playlist page on YouTube.com**. The fetched data is never forwarded to any server operated by us or any third party — it is stored locally on your device only (see Section 3).

### Cookie access

The Extension uses the `cookies` browser permission to read specific YouTube authentication cookies from your browser (retrieving only the `SAPISID` cookie via `chrome.cookies.get`). This cookie is used solely to securely generate an authentication token (`SAPISIDHASH`) to construct authenticated requests to YouTube on your behalf, as described above. The remainder of your session cookies are delivered natively by your browser's network stack. **Raw cookie values are never written to any storage by the Extension.** However, to avoid repeating the initial network configuration handshake on every sync, the internal API client (youtubei.js) caches general client context metadata (such as visitor data, experiment flags, and client version — containing no credentials or cookie strings) in `chrome.storage.local` for up to 24 hours. This client context cache is automatically cleared when you switch Google accounts, when the Extension is reinstalled, or when it expires. It is never transmitted to any party other than YouTube's own servers.

### Local data processing

All sorting, filtering, and feed injection logic runs entirely inside your browser, on your device. No video data, playlist contents, or usage patterns are sent to any server operated by us.

## 3. Data Storage

All data handled by the Extension — including the local video cache, user settings, and diagnostic logs — is stored entirely locally on your device using the browser's built-in storage (`chrome.storage` / `browser.storage`). **We do not operate any external servers.** We do not upload, store, or otherwise possess any of your personal information.

**Diagnostic Reports (User-Initiated):** The Extension allows you to manually export a diagnostic JSON file to your computer for troubleshooting. This file contains anonymized technical data (version info, configuration, and YouTube experiment flags). This file is never transmitted automatically. If you voluntarily share it with us for support purposes, we will use it solely to diagnose your issue and will not retain it.

**Private / Incognito Mode:** By default, the Extension is disabled in Private/Incognito windows unless explicitly allowed by the user. When running in an Incognito tab, the Extension does not record, track, or store any private session identifiers, preventing Incognito activity from contaminating stored profile data.

## 4. Third-Party Sharing and Analytics

- **No Data Sharing:** We do not sell, trade, or otherwise transfer your data to any outside parties.
- **No Tracking:** The Extension does not include any third-party analytics, telemetry, trackers, or advertising SDKs.

## 5. Your Rights and Data Deletion

All data stored by the Extension remains on your device and is never transmitted to us, so you retain full control over it at all times. The architectural approach — local storage only, no developer-operated servers — is designed to minimize the personal data footprint associated with using this Extension.

You can delete all data associated with the Extension at any time by:

- Clearing the Extension's data via your browser's extension management settings.
- Uninstalling the Extension.

## 6. Compliance

Our use of information received from Google APIs adheres to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/), including the Limited Use requirements.

## 7. Third-Party Service Dependency

The Extension operates by communicating with YouTube's services on your behalf using your existing authenticated session. This is functionally equivalent to actions you perform manually on YouTube (such as browsing your Watch Later playlist).

The Extension is an independent project and is not affiliated with, endorsed by, or sponsored by YouTube or Google LLC. YouTube's service terms, API behavior, and feature availability are subject to change at any time at YouTube's discretion. Such changes may affect the Extension's functionality. We will make reasonable efforts to maintain compatibility, but cannot guarantee uninterrupted operation.

## 8. Disclaimer of Warranties

The Extension is provided **"as is"** without warranty of any kind. We make no representations or warranties regarding the uninterrupted or error-free operation of the Extension, its compatibility with future versions of YouTube, or the accuracy of any information it displays. To the fullest extent permitted by applicable law, we disclaim all liability for any damages arising from the use or inability to use the Extension.

## 9. Changes to This Policy

We may update this Privacy Policy from time to time. Any changes will be reflected on this page with a new "Effective Date". Since we do not collect your contact information, we recommend reviewing this policy periodically on our extension store page.

## 10. Contact Us

If you have any questions or concerns regarding this Privacy Policy or wish to submit a privacy-related request, you may reach us via:

- **Email:** contact.xolera@gmail.com
- **GitHub:** open an issue in the official GitHub repository
- **Extension Store:** use the support channel provided in the extension store listing
