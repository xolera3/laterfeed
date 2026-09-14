# YouTube Web Client Notification Systems (Kevlar & Wiz)

This document provides a technical specification of notification pipelines in the YouTube desktop web client based on reverse engineering of the Kevlar bundle (`ytmainappweb.kevlar_base.js`). It serves as a normative reference for extending and maintaining the extension's notification adapter ([`src/adapters/youtube/notifier.ts`](../../src/adapters/youtube/notifier.ts)).

---

## 1. Architectural Overview

YouTube's web client runs two distinct notification pipelines alongside specialized page-level and masthead indicators:

```
┌────────────────────────────────────────────────────────────────────────┐
│                              ytd-app                                   │
├───────────────────────────────────┬────────────────────────────────────┤
│   Polymer / Kevlar Overlays       │     Modern Wiz Reactive Overlays   │
│    <ytd-popup-container>          │        <snackbar-container>        │
├───────────────────────────────────┼────────────────────────────────────┤
│ • Handled via openPopupAction     │ • Handled via showSnackbarCommand  │
│ • Component: custom Polymer elms  │ • Component: <snackbar-view-model> │
│ • Types: TOAST, MEALBAR, DIALOG   │ • Rich media, avatars, swipe gesture│
├───────────────────────────────────┴────────────────────────────────────┤
│                    Contextual / Inline Indicators                      │
│ • Page Alert Banner (alertCommand -> ytd-browse #alert-banner)         │
│ • Masthead Bell Badge (updateNotificationsUnseenCountAction)           │
└────────────────────────────────────────────────────────────────────────┘
```

1. **Polymer / Kevlar Popup Pipeline (`ytd-popup-container`)**:
   - Universal overlay manager mounted directly under `<ytd-app>`.
   - Dispatched via `openPopupAction` and closed via `closePopupCommand`.
   - Supports: `TOAST`, `MEALBAR`, `DIALOG`, `MODAL`, `HINT`, `DROPDOWN`, `NOTIFICATION`.
2. **Modern Wiz Reactive Pipeline (`snackbar-container`)**:
   - High-performance reactive surface for `<snackbar-view-model>` (governed by experiment flag `web_toast_to_snackbar_migration`).
   - Dispatched via `showSnackbarCommand` and closed via `hideSnackbarCommand`.
   - Supports rich avatars, aspect-ratio-aware thumbnails, multi-button layouts, and touch/pointer swipe-to-dismiss gestures.
3. **Contextual & Topbar Indicators**:
   - **Page-level alerts**: `alertCommand` appends to `data.alerts` and stamps into `#alert-banner`.
   - **Topbar unread counter**: `updateNotificationsUnseenCountAction` updates the bell icon badge and document title prefix `(N)`.

---

## 2. Kevlar Popup Engine (`ytd-popup-container`)

The `<ytd-popup-container>` element implements `GRO.YtPopupContainerBehavior` and manages the lifecycle, positioning, stacking, and accessibility of all overlays.

### 2.1 Action Routing Map

`YtPopupContainerBehavior` registers an internal action map:

| Action / Command | Handler | Purpose |
| --- | --- | --- |
| `yt-open-popup-action` | `handleOpenPopupAction` | Instantiates, updates, or queues an overlay. |
| `yt-close-popup-action` | `handleClosePopupAction_` | Closes by `rendererName` or `uniqueId`. |
| `yt-close-popup-command` | `handleClosePopupCommand_` | Closes by `closePopupCommand.uniquePopupId`. |
| `yt-close-popups-action` | `handleClosePopupsAction_` | Closes an array of popup identifiers. |
| `yt-close-all-popups-action` | `handleCloseAllPopupsAction_` | Closes all open popups (preserves active `TOAST` if queue manager is active). |
| `yt-get-popup-opened-action` | `handleGetPopupOpenedAction_` | Returns boolean indicating if a popup is currently open. |
| `yt-get-opened-popups-action` | `handleGetOpenedPopupsAction_` | Returns list of all currently open popup wrappers. |
| `yt-signal-action-close-popup` | `handleSignalActionClosePopup_` | Broadcast close signal. |
| `yt-refit-popups-action` | `refitPopups_` | Recalculates coordinates for open overlays. |

### 2.2 Cache Key Calculation

Popups are registered in `this.popups_[cacheKey]`:

$$\text{cacheKey} = \text{uniqueId} \mathbin{?} (\texttt{'\#'} + \text{uniqueId}) : \text{rendererName}$$

*(If the killswitch `web_popup_cache_key_killswitch` is active, it evaluates to `rendererName + '#' + uniqueId`).*

### 2.3 Queueing and De-duplication Rules

- **`showOncePerUniqueId: true`**: When set, the key is recorded in `this.shownPopupKeys_` (`Set<string>`). Subsequent calls with the same key in the tab session are ignored (`return y()`).
- **`replacePopup: true`**: If an overlay with the same key exists, it immediately mutates and resets rather than queuing.
- **`replacePopup: false`**: For `TOAST`, the popup is enqueued via `toastManager` (`_.aoT`), displaying sequentially after prior toasts dismiss.

### 2.4 Timing Invariants & Duration Clamping

Duration is computed by internal helper `b6M`:

1. **`durationHintMs === 0`**: Returns `0`. The overlay is **persistent**; auto-close timers are disabled.
2. **`durationHintMs > 0`**: Normalized using `Math.max(4000, durationHintMs)`.
   > **Critical Invariant**: The client enforces a **4000 ms minimum threshold**. Values lower than 4000 (e.g. 1500 ms) are clamped to 4000 ms by the native runtime.

### 2.5 Dynamic Property Propagation

Any key-value pairs passed inside `openPopupAction.properties` are shallow-copied directly onto the target renderer instance:

```javascript
var Q = K.openPopupAction.properties;
Q && Object.keys(Q).forEach(function(N) {
  K.popupContent[N] = Q[N];
});
```

This allows injecting behavioral flags (such as `useCloseButton` or `closeToastOnActionButtonClick`) directly into the component.

---

## 3. Notification Variants & Contracts

### 3.1 Variant 1: Native Toast (`TOAST` + `notificationActionRenderer`)

The standard transient bottom-left notification.

#### Element Structure
- **Host Element**: `<yt-notification-action-renderer>` (shared renderer; instantiated directly without dialog wrappers).
- **Underlying Polymer Component**: `<tp-yt-paper-toast id="toast">`.
- **Text Elements**:
  - `<yt-formatted-string id="text">`: Primary message (`data.responseText`).
  - `<yt-formatted-string id="sub-text">`: Secondary line (`data.subText`). Rendered below primary text when present.
- **Action Controls**:
  - `actionButton`: Primary button (`buttonRenderer`), styled `call-to-action-inverse`.
  - `closeActionButton`: Explicit secondary dismiss button (`buttonRenderer`), styled `mono-inverse`.
  - `close-button`: Native dismiss icon button (`yt-icons:close`), displayed when `useCloseButton: true` and `closeActionButton` is absent.

#### Payload Contract

```json
{
  "openPopupAction": {
    "popupType": "TOAST",
    "uniqueId": "ytwl-toast-id",
    "showOncePerUniqueId": false,
    "durationHintMs": 4000,
    "replacePopup": true,
    "properties": {
      "useCloseButton": false,
      "closeToastOnActionButtonClick": true,
      "closeButtonAriaLabel": "Dismiss"
    },
    "popup": {
      "notificationActionRenderer": {
        "responseText": {
          "runs": [{ "text": "Sync completed successfully" }]
        },
        "subText": {
          "runs": [{ "text": "18 videos updated in 340ms" }]
        },
        "actionButton": {
          "buttonRenderer": {
            "style": "STYLE_TEXT",
            "text": { "runs": [{ "text": "VIEW" }] },
            "command": {
              "browseEndpoint": { "browseId": "VLWL" }
            },
            "accessibilityData": {
              "accessibilityData": { "label": "View Watch Later playlist" }
            }
          }
        },
        "closeActionButton": {
          "buttonRenderer": {
            "style": "STYLE_TEXT",
            "text": { "runs": [{ "text": "UNDO" }] },
            "command": {}
          }
        }
      }
    }
  }
}
```

#### Customization Parameters

| Parameter | Type | Behavior |
| --- | --- | --- |
| `data.responseText` | `FormattedString` | Primary bold/regular message line. |
| `data.subText` | `FormattedString` | Optional second line (dimmed, smaller font size). |
| `data.actionButton` | `ButtonRenderer` | Primary action button. Triggers command and closes toast if auto-close is enabled. |
| `data.closeActionButton` | `ButtonRenderer` | Secondary button rendered next to primary action. |
| `properties.useCloseButton` | `boolean` | When `true`, renders a native `X` icon button (`close-button`). |
| `properties.closeToastOnActionButtonClick` | `boolean` | Controls whether clicking `actionButton` closes the toast immediately. |
| `durationHintMs` | `number` | `0` = persistent (no auto-dismiss); `> 0` = clamped to $\ge 4000$ ms. |

---

### 3.2 Variant 2: Modern Wiz Snackbar (`showSnackbarCommand` + `snackbarViewModel`)

The reactive Wiz pipeline rendered in `<snackbar-container>`.

#### Key Features
- **Avatars**: Embeds user avatars via `imageContent` -> `decoratedAvatarViewModel`.
- **Adaptive Thumbnails**: `image` with aspect-ratio targets:
  - `SQUARE`: 48px width.
  - `VERTICAL`: 32px width.
  - `DEFAULT`: 86px width.
- **Multiple Actions**: `buttons` array of `ButtonViewModel`.
- **Swipe-to-Dismiss**: Touch/pointer gesture support (`web_enable_snackbar_swipe_to_dismiss`) triggering dismissal at $\ge 50$ px downward drag.

#### Payload Contract

```json
{
  "showSnackbarCommand": {
    "durationSeconds": 5,
    "animationStyle": "SNACKBAR_ANIMATION_STYLE_DEFAULT",
    "content": {
      "snackbarViewModel": {
        "text": { "content": "Playlist reorganized" },
        "subtext": { "content": "Unwatched items moved to top" },
        "image": {
          "sources": [{ "url": "https://...", "width": 48, "height": 48 }]
        },
        "buttons": [
          {
            "buttonViewModel": {
              "title": "Undo",
              "onTap": { "innertubeCommand": {} }
            }
          }
        ]
      }
    }
  }
}
```

#### Dismissal Command

```json
{
  "hideSnackbarCommand": {}
}
```

---

### 3.3 Variant 3: Mealbar Promo (`MEALBAR` + `mealbarPromoRenderer`)

A persistent, bottom-anchored panel (`position: fixed; bottom: 0; left: 0; margin: 16px`) designed for non-transient announcements.

#### Element Structure (`<yt-mealbar-promo-renderer>`)
- Wrapped inside `tp-yt-paper-dialog` with `withBackdrop: false`, `noCancelOnOutsideClick: true`.
- `icon` / `alternateIcon`: Leading icon or image asset.
- `logo`: Optional secondary brand logo.
- `messageTitle`: Structured header text (`h2`).
- `messageTexts`: Array of paragraph strings (`string[]`).
- `supplementalText`: Small footer or disclaimer.
- `dismissButton`: Dismissal button (dispatches `yt-close-popup-action`).
- `actionButton`: Primary call-to-action button.

#### Payload Contract

```json
{
  "openPopupAction": {
    "popupType": "MEALBAR",
    "uniqueId": "ytwl-announcement",
    "popup": {
      "mealbarPromoRenderer": {
        "messageTitle": {
          "runs": [{ "text": "Watch Later Feed Replaced" }]
        },
        "messageTexts": [
          { "runs": [{ "text": "Your algorithmic feed has been swapped with your saved playlist queue." }] }
        ],
        "supplementalText": {
          "runs": [{ "text": "You can restore default recommendations in Settings." }]
        },
        "dismissButton": {
          "buttonRenderer": {
            "style": "STYLE_TEXT",
            "text": { "runs": [{ "text": "DISMISS" }] }
          }
        },
        "actionButton": {
          "buttonRenderer": {
            "style": "STYLE_PRIMARY",
            "text": { "runs": [{ "text": "SETTINGS" }] },
            "navigationEndpoint": {}
          }
        }
      }
    }
  }
}
```

---

### 3.4 Variant 4: Confirmation Dialogs (`DIALOG` / `MODAL` + `confirmDialogRenderer`)

Modal dialog requiring explicit user input.

#### Element Structure (`<yt-confirm-dialog-renderer>`)
- Hosted in `tp-yt-paper-dialog` with backdrop.
- Supports progress spinner (`showSpinner_`, `showLoadingSpinnerOnAction`).
- Scrollable message box (`tp-yt-paper-dialog-scrollable`).
- Dual action buttons (`confirmButton` with `dialog-confirm`, `cancelButton` with `dialog-dismiss`).

#### Payload Contract

```json
{
  "openPopupAction": {
    "popupType": "DIALOG",
    "uniqueId": "ytwl-confirm-resync",
    "popup": {
      "confirmDialogRenderer": {
        "title": { "runs": [{ "text": "Reset Video Cache?" }] },
        "dialogMessages": [
          { "runs": [{ "text": "This will flush local storage and perform an initial sync from YouTube." }] }
        ],
        "confirmButton": {
          "buttonRenderer": {
            "style": "STYLE_DESTRUCTIVE",
            "text": { "runs": [{ "text": "RESET" }] },
            "serviceEndpoint": {}
          }
        },
        "cancelButton": {
          "buttonRenderer": {
            "style": "STYLE_TEXT",
            "text": { "runs": [{ "text": "CANCEL" }] }
          }
        }
      }
    }
  }
}
```

---

### 3.5 Variant 5: Page-Level Alert Banner (`alertCommand`)

Inline non-modal alerts injected into `#alert-banner` of `ytd-browse`.

#### Payload Contract

```json
{
  "alertCommand": {
    "alert": {
      "alertWithActionsRenderer": {
        "type": "WARNING",
        "text": {
          "runs": [{ "text": "YouTube Watch Later: background sync is currently paused." }]
        },
        "dismissButton": {
          "buttonRenderer": {
            "style": "STYLE_TEXT",
            "text": { "runs": [{ "text": "DISMISS" }] }
          }
        }
      }
    }
  }
}
```

---

### 3.6 Variant 6: Topbar Unread Badge (`updateNotificationsUnseenCountAction`)

Updates the numeric badge on the topbar notification bell and prefixes the document title:

```json
{
  "updateNotificationsUnseenCountAction": {
    "unseenCount": 4,
    "handlerData": "NOTIFICATION_ACTION_UPDATE_UNSEEN_COUNT"
  }
}
```

- When `unseenCount > 0`: Displays badge (`4` or `9+`) and updates title to `(4) YouTube`.
- When `unseenCount === 0`: Hides badge and removes title prefix.

---

## 4. Invocation Mechanisms

All dispatches must be executed within the **MAIN world** context.

### 4.1 Primary Method: `ytd-app.resolveCommand` (Recommended)

The standard YouTube Kevlar command resolution entry point:

```typescript
function dispatchCommand(command: Record<string, unknown>): boolean {
  const app = document.querySelector('ytd-app') as HTMLElement & {
    resolveCommand?: (cmd: Record<string, unknown>) => void;
  };
  if (app && typeof app.resolveCommand === 'function') {
    app.resolveCommand(command);
    return true;
  }
  return false;
}
```

> [!NOTE]
> `ytd-app.resolveCommand` serves as an **inbound facade** provided by Polymer's `YtComponentBehavior`. It delegates internally to YouTube's Closure DI command router (`_.Dl.instance` / `_.Yi.instance`), reliably rendering native toasts (`openPopupAction`) in the current Kevlar hybrid runtime.
> Note that native YouTube buttons execute commands through the DI router directly rather than routing through `ytd-app`. If `<ytd-app>` is ever decommissioned in a future "Pure Wiz" rewrite, the extension will fall back to an autonomous Shadow DOM toast (`<ytwl-toast>`).

### 4.2 Secondary Method: Event Bus (`CustomEvent`)

If `resolveCommand` is unavailable during early initialization, dispatch directly through the DOM:

- **Open**:
  ```typescript
  document.dispatchEvent(new CustomEvent('yt-open-popup-action', {
    bubbles: true,
    detail: [openPopupActionPayload, document.body]
  }));
  ```
- **Close**:
  ```typescript
  document.dispatchEvent(new CustomEvent('yt-close-popup-action', {
    bubbles: true,
    detail: ['yt-notification-action-renderer', 'unique-popup-id']
  }));
  ```

---

## 5. Technical Gap Analysis (`notifier.ts` vs Native Platform)

| Feature | Current `notifier.ts` | YouTube Client Capabilities |
| --- | --- | --- |
| **Primary Message (`responseText`)** | Supported | Supported |
| **Secondary Line (`subText`)** | Not supported | Supported via `data.subText` |
| **Close Button (`X` icon)** | Not supported | Supported via `properties.useCloseButton: true` |
| **Secondary Action (`closeActionButton`)** | Not supported | Supported via `data.closeActionButton` |
| **Auto-Close on Action Click** | Default behavior | Configurable via `properties.closeToastOnActionButtonClick` |
| **Persistent Notification** | Emulated via large timeout | Supported natively via `durationHintMs: 0` |
| **Duration Clamping** | Permitted `< 4000` | Native runtime clamps all non-zero durations to $\ge 4000$ ms |
| **Bottom Banners (`MEALBAR`)** | Not supported | Supported via `openPopupAction` with `popupType: "MEALBAR"` |
| **Confirmation Dialogs (`DIALOG`)** | Not supported | Supported via `openPopupAction` with `popupType: "DIALOG"` |

---

## 6. Implementation Recommendations

To expand [`src/adapters/youtube/notifier.ts`](../../src/adapters/youtube/notifier.ts) cleanly without breaking existing calls:

1. **Enrich `ToastOptions`**:
   - Add `subText?: string` to provide contextual details (e.g. sync counts, error summaries).
   - Add `showCloseButton?: boolean` mapping to `properties: { useCloseButton: true }`.
   - Add `secondaryAction?: { label: string; command?: KevlarCommand }` mapping to `closeActionButton`.
   - Support `duration: 0` explicitly to trigger native persistent mode.
   - Update JSDoc to reflect the client's 4000 ms minimum duration constraint.
2. **Expose `mealbar()` Helper**:
   - Provide a persistent banner API for critical events (auth loss, major version migration, storage quota warnings).
3. **Architectural Discipline**:
   - Maintain strict types in `src/shared/types.ts` without ad-hoc `any` casts.
   - Continue routing exclusively through `ytd-app.resolveCommand` in the MAIN world.
