# YouTube Runtime Transport, Serialization, and Wiz Migration Guide

This document provides a normative, evidence-based reference on the YouTube web client's networking architecture, data serialization protocols (JSON, JSPB, binary Protobuf), and the progressive migration from Polymer (Kevlar) to Wiz (Components on Web / Wiz-Next).

It defines the architectural roadmap, risks, and technical requirements for preserving `yt-watchlater` functionality across YouTube's temporally uncertain frontend platform transitions.

> [!IMPORTANT]
> ### ⚠️ AI Agent & Developer Directive: Scope & Current Runtime Focus
> **This document is an architectural research reference and future roadmap, NOT an immediate implementation mandate.**
> - **Current Production Runtime is Kevlar:** YouTube actively runs on the Kevlar / CoW hybrid platform. The extension actively and stably interacts with Kevlar APIs, `default_kevlar_base`, `<ytd-app>` facades (such as `notifier.ts`), and Kevlar JSON payloads.
> - **Agent Constraint:** **We are working with Kevlar.** Do **NOT** alter existing code, break working Kevlar functionality, or force speculative "Pure Wiz" refactoring unless the user **explicitly asks** for future compatibility.
> - Strictly distinguish between `[FACT / CURRENT STATE]` (what works in production Kevlar today) and `[PROJECTION / FORECAST]` (hypothetical future deprecations). Never use future projections to justify removing or refusing to use functioning Kevlar code today.

---

## Epistemological Classification Framework

To eliminate ambiguity and prevent compounding errors from prior reverse-engineering notes, all claims throughout this document are classified under three strict categories:

1. **`[FACT / CURRENT STATE]`**: Direct empirical observations verified in locally stored client bundles (`CL 976157523` for Chrome, `CL 979575444` for Firefox) or verified live network traces.
2. **`[PROJECTION / FORECAST]`**: High-probability engineering forecasts derived from architectural analysis, code trajectories, Google/Wiz public conference disclosures (e.g., Angular + Wiz convergence), and internal experiment flags.
3. **`[CONJECTURE / DEBUNKED SPECULATION]`**: Hypotheses, unconfirmed theories, or past assumptions that have been disproven upon closer bytecode inspection.

---

## 1. Architectural Overview & The Migration Problem

### 1.1 The Fundamental Challenge
`yt-watchlater` operates by intercepting YouTube's home feed payload before DOM rendering, injecting videos from the user's "Watch Later" playlist, and synchronizing cache state when videos are added or removed.

Currently, YouTube is undergoing a foundational frontend rewrite:
- **Legacy Framework (Kevlar)**: Built on **Polymer 1.x / 2.x** web components (`<ytd-app>`, `<ytd-rich-grid-renderer>`, `<ytd-thumbnail-overlay-toggle-button-renderer>`), custom element prototypes, and bubbling DOM events (`yt-action`, `yt-service-request-sent`).
- **Target Framework (Wiz / CoW)**: Built on Google's ultra-lightweight **Wiz** engine, **Angular Signals**, and **Incremental DOM** (`<yt-lockup-view-model>`, `<yt-button-view-model>`, `<button-view-model>`).

Because Google rolls out Wiz via gradual A/B experimentation (`VISITOR_INFO1_LIVE` cookies and `EXPERIMENT_FLAGS`) without fixed deadlines, the extension faces an indeterminate transition window where Kevlar and Wiz coexist in hybrid form.

---

## 2. Component & Event Bus Analysis: Kevlar vs. Wiz

### 2.1 Component Model & State Encapsulation

#### `[FACT / CURRENT STATE]`
* **Kevlar**: State was exposed directly on DOM element instances (e.g., `element.data`, `ytdApp.onYtPageDataFetched`). Custom elements inherited from Polymer prototypes.
* **Wiz (CoW / Components on Web)**: Components are wrapped in lightweight Custom Elements via `_.CP(Component, "tag-name", { props: ... })`.
  * Over 115 CoW components are active in production builds (`yt-lockup-view-model`, `button-view-model`, `yt-page-header-view-model`, `chip-shape`, `badge-shape`).
  * **State is completely encapsulated**: There is no `.data` property on DOM nodes. State resides in functional closures and reactive Signals.
  * Click handlers are bound via closure callbacks in helper functions (e.g., `_.UL`):
    ```javascript
    // Extracted from Firefox bundle line 5482:
    Y || (Z.onclick = function(U) {
      ...
      _.o4(p, N); // p = innertubeCommand, N = screen context
    });
    ```

#### `[PROJECTION / FORECAST]`
* Any extension technique relying on reading state from DOM elements (`$0.data.videoId`), inspecting element properties, or hooking Polymer lifecycle methods (`attached`, `detached`, `attributeChanged`) will fail entirely on Wiz-rendered surfaces.

---

### 2.2 Command Dispatcher & Dependency Injection (DI)

#### `[FACT / CURRENT STATE]`
* In both Kevlar and Wiz, user interactions trigger commands conforming to the canonical `innertubeCommand` contract (e.g., `{ webCommandMetadata: { apiUrl: "/youtubei/v1/browse/edit_playlist" }, playlistEditEndpoint: { ... } }`).
* In Wiz, execution routes through Google's internal Closure DI container:
  * In Chrome: `_.QF().resolve(_.I5).resolveCommand(command, context)`
  * In Firefox: `_.zp().resolve(_.q_).resolveCommand(command, context)`
* Inbound Facade (Kevlar Hybrid): `<ytd-app>` exposes `ytdApp.resolveCommand(command)` via Polymer's `YtComponentBehavior` (delegating to `_.wi` -> `_.Dl.instance.resolveCommand`). This works stably for external callers (such as extension toasts via `notifier.ts`). However, internal YouTube UI components (such as watch later buttons or menus) bypass `<ytd-app>` entirely and invoke the DI command router instance (`_.Dl.instance` / `_.Yi.instance`) directly.

#### `[FACT / CURRENT STATE]`
* **DI Tokens are unstable**: Identifiers like `_.I5` or `_.q_` are minified build-time symbols that change on every weekly deployment.
* `<ytd-app>` is a Polymer element. When the outer shell is rewritten in Wiz, `ytdApp.resolveCommand` will disappear (triggering the fallback `<ytwl-toast>` specified in DEBT-0003).

#### `[CONJECTURE / DEBUNKED SPECULATION]`
* *Past assumption*: "We can hook the DI container command token to intercept all user actions before dispatch."
* *Reality*: Hooking minified DI tokens is brittle and unmaintainable across builds.

---

### 2.3 Event Bus & DOM Custom Events

#### `[FACT / CURRENT STATE]`
* When a command with `commandMetadata.webCommandMetadata.sendPost = true` is executed, YouTube's hybrid router currently delegates to `_.wQ`:
  ```javascript
  // Extracted from Firefox bundle:
  _.wQ = function(Z, V) {
    var x = [Z];
    V && x.push.apply(x, V);
    V = _.Ce(Z, "yt-service-request", x);
    return V.length > 0 && (V = V[0], _.rQ(Z, "yt-service-request-sent", V), V && V.ajaxPromise) ?
      (V.ajaxPromise.then(
        function(z) { _.rQ(Z, "yt-service-request-completed", z); },
        function(z) { _.rQ(Z, "yt-service-request-error", { error: z, params: x }); },
        Z
      ), V.ajaxPromise) : _.AD();
  };
  ```
* `_.rQ` dispatches native CustomEvents with `{ bubbles: true, cancelable: false, composed: true }`, allowing events to bubble to `window` across Shadow DOM boundaries.
* The dispatched events include:
  * `yt-service-request-sent`: Dispatched synchronously with `event.detail` containing the command and endpoints.
  * `yt-service-request-completed`: Dispatched upon successful network resolution with the server response object.
  * `yt-service-request-error`: Dispatched on request failure.

#### `[PROJECTION / FORECAST]`
* `_.wQ` and `yt-service-request-*` exist solely as a backward-compatibility bridge between the Polymer Action Router and new CoW components.
* As Wiz-Next adopts internal `jsaction` and direct Signal pipelines, this bridge will be eliminated to remove execution overhead.

---

## 3. Network Transport Layer: `fetch`, Serialization, & Protocols

### 3.1 Network Execution Pipeline

#### `[FACT / CURRENT STATE]`
* All user mutation requests (`/youtubei/v1/browse/edit_playlist`, `/subscription/subscribe`, etc.) and page data requests (`/youtubei/v1/browse`, `/youtubei/v1/next`) are routed through YouTube's **InnerTube Transport Service** (`_.rC`) and the **Request Machine** (`kG`).
* Transport execution resolves to `ocT.prototype.fetch` (Chrome) / `IYk` (Firefox), which executes the native browser `window.fetch` on the **MAIN window thread**.
* Feature flag `web_unified_fetch: true` is enabled in both Chrome and Firefox, enforcing `fetch` over legacy `XMLHttpRequest`.

---

### 3.2 The Web Worker Myth: Debunked

#### `[FACT / CURRENT STATE]`
* A rigorous audit of `new Worker` across the 10.7 MB Firefox bundle (`CL 979575444`) identified **exactly one** worker instantiation (`g4k`).
* That worker is loaded from `WORKER_SERIALIZATION_URL` and handles **only Google Event Logging (GEL) batch serialization**:
  ```javascript
  R.postMessage({ op: "gelBatchToSerialize", ... });
  ```
* **No business API calls (`/youtubei/v1/*`) are executed within Web Workers or Service Workers.** All InnerTube API calls execute on the main thread via `window.fetch`.

#### `[CONJECTURE / DEBUNKED SPECULATION]`
* *Past assumption*: "Firefox runs YouTube network requests through a Web Worker, preventing `window.fetch` interception."
* *Correction*: False. Only telemetry logs are serialized via a Worker. InnerTube API requests are 100% reachable via `window.fetch` monkey-patching in the main world.

---

### 3.3 The `new window.Request()` Signature Trap

#### `[FACT / CURRENT STATE]`
* Inside YouTube's transport machine (`ocT.prototype.fetch`), requests are constructed via helper `qHU`:
  ```javascript
  qHU = function(K, D, w) {
    ...
    return new window.Request(D, K); // D = URL, K = options { method, body, headers }
  };

  ocT.prototype.fetch = function(K, D, w, r) {
    var Q = qHU(this, K, D);
    return fetch(Q); // Called with ONE argument (Request instance)
  };
  ```
* **Critical Interception Invariant**: If a `window.fetch` monkey-patch expects `(url, init)` and only checks `init?.body`:
  - `init` is `undefined`.
  - The URL is inside `input.url`.
  - The payload is encapsulated inside the `Request` instance (`input.body`).
  - **A naive hook will fail silently and miss all payloads.**
* **Mandatory Solution**: Interceptors must handle `input instanceof Request`, clone the request (`input.clone()`), and read its body asynchronously (`await cloned.arrayBuffer()`).

---

### 3.4 Wire Format: JSON vs. Protobuf

#### `[FACT / CURRENT STATE]`
* **Chrome Client (`CL 976157523`)**:
  - `edit_playlist` requests are serialized via `JSON.stringify(l.innerTubeRequest)` with `Content-Type: application/json`.
  - Payload structure:
    ```json
    {
      "playlistId": "WL",
      "actions": [
        { "action": "ACTION_ADD_VIDEO", "addedVideoId": "dQw4w9WgXcQ" }
      ]
    }
    ```
* **Firefox Client (`CL 979575444`)**:
  - A newer release candidate (+3.4 million CL delta) running binary transport flags (`wug_networking_gzip_request`, `transport_use_scheduler`).
  - Outgoing mutations are serialized via `BinaryWriter` (`_.nWU`) and transmitted as binary **Protobuf Wire Format** (`application/x-protobuf` as `Uint8Array` / `ArrayBuffer`).
  - Byte layout for `EditPlaylistRequest`:
    - Tag `0x12` (Field 2, wire type 2, length-delimited): `playlistId` (`"WL"`).
    - Tag `0x1A` (Field 3, wire type 2, length-delimited): `PlaylistEditAction` submessage.
    - Inside action submessage:
      - Tag `0x08` (Field 1, wire type 0, Varint): Action Enum (`1` = `ACTION_ADD_VIDEO`, `2` = `ACTION_REMOVE_VIDEO`, `3` = `ACTION_REMOVE_VIDEO_BY_VIDEO_ID`).
      - Tag `0x12` (Field 2, wire type 2): `addedVideoId` (11-byte ASCII).
      - Tag `0x2A` / `0x42` (Field 5 or 8, wire type 2): `removedVideoId` (11-byte ASCII).
  - Concrete wire trace (Add video `dQw4w9WgXcQ` to `WL`):
    `12 02 57 4c 1a 0f 08 01 12 0b 64 51 77 34 77 39 57 67 58 63 51` (21 bytes total vs ~280 bytes in JSON).

---

### 3.5 Why Server Responses Remain JSON (Not Binary Protobuf)

#### `[FACT / CURRENT STATE]`
* While mutation *requests* in newer builds may use binary Protobuf, incoming server *responses* for heavy endpoints (`/youtubei/v1/browse`, `/youtubei/v1/next`) remain **JSON** or **JSPB arrays** (`A4S` parser).
* Proof from YouTube client codebase (`ocT.prototype.handleResponse`):
  ```javascript
  ocT.prototype.handleResponse = function(K, D) {
    var w = K.text().then(function(r) {
      if ((D == null ? 0 : D.jspbResponseCtor) && K.ok)
        return A4S(D.jspbResponseCtor, r);
      r = r.replace(")]}'", "");
      return JSON.parse(r);
    });
    return w;
  };
  ```

#### `[PROJECTION / FORECAST]`
The rationale for keeping responses in JSON is rooted in browser engine characteristics and Web Vitals metrics:
1. **SIMD-Optimized `JSON.parse()`**: In V8/SpiderMonkey, `JSON.parse()` executes in native C++ using SIMD instructions, deserializing a 1 MB payload in 2–5 ms. A pure JavaScript/TypeScript Protobuf decoder would take 30–80 ms of main-thread execution, causing catastrophic Total Blocking Time (TBT).
2. **Asymmetric Data Flow**: Mutation requests are tiny (20–50 bytes), making serialization trivial. Feed responses are massive object graphs (200 KB – 1.5 MB) with thousands of polymorphic renderers.
3. **Brotli Efficiency**: Feed responses consist predominantly of text (titles, descriptions, channel names, URLs). Modern Brotli compression (`br`) compresses JSON text by 75–85%, reducing the size advantage of binary Protobuf to a negligible 5–12%.
4. **Bundle Bloat Avoidance**: Binary Protobuf requires upfront compiled message descriptors for every single renderer (`videoRenderer`, `lockupViewModel`, `shelfRenderer`, etc.). Bundling these descriptors would add multiple megabytes to YouTube's initial JavaScript download.
5. **Streaming JSON Chunks**: YouTube uses `TextDecoderStream` + `JSON.parse` to stream incremental JSON chunks (`[ {chunk1}, {chunk2}... ]`) before the entire page response has finished generating on backend servers.
6. **SSR Hydration (`ytInitialData`)**: Initial page payloads are inlined into raw HTML. Browsers parse inline JSON object literals natively at HTML parse time without waiting for JS bundles.

---

## 4. Blast Radius Analysis for `yt-watchlater`

The following audit maps every integration point in `yt-watchlater` against the upcoming migration to pure Wiz:

| Component / Hook | Current Implementation | Status in Pure Wiz | Failure Mode & Impact |
| :--- | :--- | :---: | :--- |
| **`attached` DOM Listener** | [`mainWorld.iife.ts:313`](../../src/pages/content/mainWorld.iife.ts#L313) | ❌ **Dead** | Polymer-specific event. Never fires in Wiz; initialization completely stalls. |
| **`ytdApp.onYtPageDataFetched` (Tier 2)** | [`mainWorld.iife.ts:208`](../../src/pages/content/mainWorld.iife.ts#L208) | ❌ **Dead** | Polymer prototype method on `<ytd-app>`. Disappears; cold-load and SPA homepage feed injection completely halts. |
| **`ytdApp.onYtActionBoundListener_` (Tier 3)** | [`mainWorld.iife.ts:278`](../../src/pages/content/mainWorld.iife.ts#L278) | ❌ **Dead** | Polymer Action Bus (`yt-append-continuation-items-action`). Infinite scroll (synthetic continuation & mixed mode) fails. |
| **`ytd-app.resolveCommand`** | [`notifier.ts:125`](../../src/adapters/youtube/notifier.ts#L125) | 🟡 **Active in Kevlar** / ❌ **Dead in Pure Wiz** | In current Kevlar hybrid, actively functions as an inbound facade for native toasts. In Pure Wiz, `<ytd-app>` will be removed, requiring the autonomous Shadow DOM toast fallback (`<ytwl-toast>`). |
| **Hardcoded `richGridRenderer` Path** | [`feedExtractor.ts:40`](../../src/adapters/youtube/feedExtractor.ts#L40) | ⚠️ **Fragile** | If the grid container transitions to `richGridViewModel`, direct path lookup returns `undefined`. |
| **Background Sync Engine** | [`background/*.ts`](../../src/pages/background/) | 🟢 **100% Stable** | Communicates with MWEB InnerTube API via `youtubei.js`. Completely decoupled from desktop frontend architecture. |
| **Storage & Bridging** | [`content.ts`](../../src/pages/content/content.ts), `chrome.storage.local` | 🟢 **100% Stable** | Platform WebExtension APIs. Zero dependence on YouTube runtime. |
| **Card View Model Generator** | [`cardCreator.ts`](../../src/adapters/youtube/cardCreator.ts) | 🟢 **100% Stable** | Already generates modern `lockupViewModel` contracts. Wiz Incremental DOM renders these natively. |

---

## 5. Resilient Architecture: The Tier 0 Roadmap

To make `yt-watchlater` completely immune to the deprecation of Polymer and the rise of Wiz, the extension must transition to a **Framework-Agnostic Network Architecture**:

```mermaid
flowchart TD
    subgraph BrowserRuntime [YouTube Tab Context: MAIN World]
        UserAction[User Interaction / Navigation / Scroll] --> TransportLayer[HTTP Layer: window.fetch]
        
        TransportLayer --> HookCheck{Is /youtubei/v1/browse or edit_playlist?}
        
        HookCheck -- /browse (Feed Retrieval) --> ReadFeed[Read / Mutate Feed JSON Payload]
        ReadFeed --> InjectCards[Inject lockupViewModel Cards into Response]
        InjectCards --> ReturnPatched[Return Patched Response to YouTube Engine]
        ReturnPatched --> WizRender[Wiz Incremental DOM Renders Naturally]
        
        HookCheck -- edit_playlist (User Mutation) --> InspectBody[Async Inspect Body: Dual JSON/Protobuf]
        InspectBody --> ForwardOrig[Execute Original fetch]
        ForwardOrig --> VerifyResp{response.ok === true?}
        VerifyResp -- Yes --> EmitSync[Emit Bridge Event to Content Script]
        
        HookCheck -- Other --> PassThrough[Pass through untouched]
    end

    subgraph ExtensionRuntime [Extension Storage & UI]
        EmitSync --> UpdateStorage[Update chrome.storage.local]
        UpdateStorage --> CrossTab[Broadcast Cross-Tab Sync]
        UpdateStorage --> RemoveCard[Optimistically Remove Card from Feed]
    end

    style BrowserRuntime fill:#f9f9f9,stroke:#333
    style ExtensionRuntime fill:#e8f5e9,stroke:#2e7d32
```

### 5.1 Key Strategic Pillars

1. **Tier 0 `window.fetch` Interception for Feeds (`/youtubei/v1/browse`)**:
   - Intercept both initial page loads and infinite scroll continuation queries before the response reaches the rendering engine.
   - Mutate `richGridRenderer` or `richGridViewModel` contents in-place.
   - Eliminates all dependencies on `attached`, `onYtPageDataFetched`, and `onYtActionBoundListener_`.

2. **Dual JSON/Protobuf Mutation Listener (`/youtubei/v1/browse/edit_playlist`)**:
   - Inspects `input instanceof Request` and clones the request stream.
   - Detects format:
     - If text starts with `{`: parse as JSON.
     - If binary (`Uint8Array` / `ArrayBuffer`): decode via 50-line Varint Protobuf parser reading tags `0x08` (action) and `0x12`/`0x2A` (video ID).
   - Confirms server success (`response.ok === true`) before mutating local storage to prevent desynchronization on 4xx/5xx responses.

3. **Fallback Toast Container**:
   - Implement an autonomous, self-contained notification component rendered in an isolated Shadow DOM (`<ytwl-toast>`).
   - If `ytd-app.resolveCommand` fails or is absent, mount the custom toast directly into `document.body`.

4. **Defensive Path Extraction**:
   - Update `feedExtractor.ts` with a resilient, path-based fallback that locates the primary feed items array regardless of whether it is housed in `richGridRenderer.contents` or a modern `richGridViewModel.items` structure.

