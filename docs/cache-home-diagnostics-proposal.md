# Діагностика кешу та показу LaterFeed на Home

Статус: **історична дослідницька пропозиція, не runtime-контракт і не виправлення інциденту**.
Власник погодив менший варіант 80/20: спільна verbosity-політика, окремий opt-in support-журнал та покращений snapshot. Реалізований контракт — [diagnostics.md](diagnostics.md); великий `HomeTraceEvent` union і змішаний `syncLogs` journal нижче не прийнято до реалізації.
Досліджено 2026-11-16 на `2e48063` (`codex/cache-diagnostics-design`). Production-код не змінено.

## Рішення, яке пропонується

Зберегти звичайні warn/error та JSON-знімок за запитом. Для рідкісного збою додати **вимкнене за замовчуванням локальне трасування рішень**: короткі типізовані записи у вже наявному діагностичному потоці й журналі, з окремим лімітом від помилок. Користувач вмикає запис у Help → Diagnostics, після повторення зупиняє його й завантажує той самий JSON. Після зупинки звіт доступний також після закриття вкладки або перезапуску браузера.

Не розширювати DEV `FeedDiag` до production і не перетворювати всі `logger.debug()` на постійний журнал. Записувати рішення в місці, де вони вже приймаються; діагностика не повторює алгоритми доступу до кешу, не керує синхронізацією, не чекає рендерингу й не запускає відновлення рядка.

## Що встановлено, а що — ні

У наданому логові 2026-11-13:

| UTC | Спостереження |
| --- | --- |
| 18:45:08.265 | MAIN має bridge зі статусом `awaiting-session`, передано 0 відео. |
| 18:45:10.176–.239 | MAIN має `pending-sync`, 0 відео. |
| 18:45:10.456–.458 | Home оброблено з `pending-sync`, 0 відео; після обробки є feed target. |
| 18:45:11.549 | MAIN має `ready`, 20 відео. |
| 18:45:53.330 | MAIN має `ready`, 500 відео. |

Це історія **payload вкладки**, а не історія фактичного storage. Розширення було встановлене раніше; попередній кеш міг існувати. Немає факту, який підтверджує його очищення, відсутність або належність цьому профілю/джерелу на початку логу. Так само немає підтвердження freeze/discard, причини пізнішої появи даних чи фактичної видимості горизонтального рядка. Число DOM-карток у `FeedDiag` охоплює нативні картки й не доводить показ LaterFeed.

Зв'язок зі сплячою вкладкою, зміною профілю, очищенням кешу, джерелом, запізненням bridge або lifecycle рядка залишається набором **гіпотез**. Погоджений висновок: даних недостатньо, щоб вибрати між ними. Лог із давнішого development-бандла не є доказом точного виконання нинішнього HEAD.

## Наявні власники й збір

| Компонент | Перевірена поведінка та діагностична межа |
| --- | --- |
| [`shared/storage.ts`](../src/shared/storage.ts) | `loadAccountSnapshot()` читає cache/session/meta/preferences одним snapshot. `saveSyncResult()` записує cache+meta разом; `resetAccountSession()` разом змінює session/projection і, за потреби, очищає cache+meta. Це джерело фактичних даних, а не `CacheStatus`. |
| [`background/sessionCoordinator.ts`](../src/pages/background/sessionCoordinator.ts), [`sync.ts`](../src/pages/background/sync.ts), [`syncRunner.ts`](../src/pages/background/syncRunner.ts) | Координатор серіалізує зміни профілю, скасовує sync і вирішує preserve/reset; quick/full sync та видалення записують кеш. Звичайні переходи, guard-відмови й успішні sync переважно `info`, отже не зберігаються. У production-викликах знайдено `resetAccountSession()`, `saveSyncResult()` і видалення через нього; сам факт існування `clearAccountData()`/`saveCachedVideos()` не доводить їх виклик в інциденті. |
| [`content/content.ts`](../src/pages/content/content.ts) | Ізольований скрипт нормалізує session із MAIN, читає snapshot для профілю документа, обчислює owner/source match і лише тоді `ownVideos` та `CacheStatus`. Він може приховати непорожній storage-кеш. `Bridge dispatched` рахує `ownVideos` і друкується також для queued payload; це не підтвердження `postMessage` або приймання. Superseded reads відкидаються через `currentDispatchId`. |
| [`pageBridgeData.ts`](../src/pages/content/pageBridgeData.ts), [`mainWorld.iife.ts`](../src/pages/content/mainWorld.iife.ts), [`feedModifier.ts`](../src/pages/content/feedModifier.ts) | MAIN може залишити попередні дані після зміни playlist, зберігає settings до reload і повторно перевіряє ідентичність та routing. Надходження нового bridge не означає, що Home було змінено або вже спожитий bootstrap переграно. |
| [`CustomHorizontalRow.ts`](../src/pages/content/CustomHorizontalRow.ts), [`HorizontalRowView.ts`](../src/pages/content/HorizontalRowView.ts) | Вибір горизонтального способу, readiness нативної геометрії/компонента, mount і показ — різні етапи. `mount()` спочатку додає прихований root; `checkProbe()` відкриває його після readiness. Очікувані відмови й clear мають багато причин; зберігається лише перша `horizontal-row-unavailable` на документ. |
| [`shared/logger.ts`](../src/shared/logger.ts), [`backgroundLogger.ts`](../src/pages/background/backgroundLogger.ts) | Спільний logger прив'язує console methods і не має перемикача/сховища. Background додає до storage лише warn/error; вільний текст та `Error.message` можуть містити контекст. Зміна глобального logger зачепила б непов'язані підсистеми. |
| [`feedLogging.ts`](../src/pages/content/feedLogging.ts), [`tabDiagnostics.ts`](../src/pages/content/tabDiagnostics.ts), [`background.ts`](../src/pages/background/background.ts) | 15 кінцевих issue-кодів, один запис на код/документ; без raw payload/exception text. Шлях MAIN `LOG_EVENT` → isolated → `APPEND_LOG` → `appendSyncLog`. Перед parsing обмежено detail до 32 KiB; Valibot нормалізує page input; worker обмежує 20 повідомлень/tab/10 s та 64 tab buckets. Info/debug не записуються. |
| [`appendSyncLog()`](../src/shared/storage.ts) | 50 збережених записів, 50 pending writes, одна Promise-черга; сусідні однакові повідомлення об'єднуються з перезаписом timestamp. Це корисно для помилок, але стирає час/порядок повторних trace-подій. |
| [`feedLifecycleDiagnostics.ts`](../src/pages/content/feedLifecycleDiagnostics.ts) | DEV-only console, до 350 великих записів. Слухає page/actions/navigation, читає DOM/Polymer keys та identity, запускає follow-ups 0/250 ms. Ліміт зупиняє вивід, але не знімає listeners і не припиняє всі summary/follow-up обчислення; немає runtime-вимкнення. Поточне збирання не покриває cache mutation або browser lifecycle. |
| [`options/diagnostics.ts`](../src/pages/options/diagnostics.ts) | Локальний Download/Copy JSON: незалежні джерела з 1500 ms deadline, tab transport 500 ms, MAIN relay 200 ms. Не повідомляє frozen/discarded вкладки, бере active available YouTube tab або першу available. Повертає settings/count/meta/session/alarms/client/logs і MAIN snapshot із десятьма grid flags. Це стан на час експорту, не causal history; окремі storage reads можуть перетнути зміну профілю. |

`GET_TAB_DIAGNOSTICS` показує marker/grid/bridge/cacheStatus/mode/chip/offset/target presence, але не кількість реально прийнятих відео, рішення `acceptPageBridgeData()` чи етап рядка. Відсутність звичайної помилки не означає успішний показ. Тести [`content.test.ts`](../src/pages/content/content.test.ts), [`feedLogging.test.ts`](../src/pages/content/feedLogging.test.ts), [`tabDiagnostics.test.ts`](../src/pages/content/tabDiagnostics.test.ts), [`diagnostics.test.ts`](../src/pages/options/diagnostics.test.ts), [`storage.test.ts`](../src/shared/storage.test.ts), [`sessionCoordinator.test.ts`](../src/pages/background/sessionCoordinator.test.ts) підтверджують відповідні unit-контракти; не доводять browser sleep/root cause.

## Мінімальний корисний ланцюг

Події нижче — групи відповідальності, не вимога логувати кожен return чи DOM callback. Записувати лише зміну діагностичного результату, початок/кінець операції або значущий новий feed. Лічильники й match-ознаки брати з уже прочитаних значень/обчислених рішень. Не читати повторно відео або повторно виконувати фільтри заради журналу.

| Власник / момент | Мінімальні факти |
| --- | --- |
| Worker: приєднання до запису | Один baseline із `loadAccountSnapshot()`: фактична кількість, metadata count, наявність sync timestamps, session state, source kind і agreement. Визначити наявний стан, не вгадувати його походження. |
| Session coordinator: рішення й результат commit | Старий/новий стан `uninitialized/anonymous/authenticated-unidentified/identified`, `sameIdentity`, `sameRouting`, `sameSource`, причина preserve/reset та `committed/failed`. Передавання/зміна тільки display name не має виглядати зміною account identity. Жодних raw IDs. |
| Sync runner / commit owner | Quick/full, скінченний trigger, `started/blocked/cancelled/failed/committed`, скінченна guard-причина. При commit: fetched і committed count, same/different source, truncation/rescue; before-count тільки якщо реально вже прочитано, інакше omitted. Видалення: результат і нова кількість без video ID. Намір reset не є фактом успішного очищення. |
| Isolated: кожне нове рішення bridge | Trigger `initial/session/storage/report-completed`; **storedCount окремо від offeredCount**; session state, owner/source agreement, derived `CacheStatus`; `queued/posted/superseded/read-failed`, dataset/event readiness як дві ознаки. Пізніше flush фіксує саме `posted` для того ж dispatch. |
| MAIN: отримання й застосування | Той самий dispatch; incoming/effective count, `accepted/retained-previous-source`, `settings-retained`, зміна identity, cache-owner/routing check. Точну причину guard отримати з його фактичного виконання; якщо потрібен reason-return замість boolean, одна реалізація предиката обслуговує й поведінку, й діагностику. |
| Feed interception / modifier | Bootstrap/page/replay, підтримуваний Home, новий чи відновлений feed, фактичний результат `native/modified/horizontal-selected`. Причини: bridge absent, owner/routing mismatch, disabled, native chip, unsupported feed, no eligible videos, already handled. Не приписувати `cacheStatus` роль guard, яку він не має в коді. `modified=false` при horizontal selection — нормальний результат, не помилка. |
| Row controller / view | `not-selected/waiting/mounted/visible/paused/omitted/disposed`; причина вже наявного рішення, eligible count, attachment/active ознаки. `visible` записує саме view у точці відкриття root, а не controller після mount. Тут це дозвіл показу при active Home, не доказ потрапляння рядка у viewport користувача. Повторне використання збереженого row snapshot відрізняти від створення нового. |
| Isolated / MAIN lifecycle | Старт документа: native navigation type, `document.wasDiscarded` якщо доступне, visibility. `visibilitychange`, `pagehide/pageshow` із `persisted`; `freeze/resume` лише де браузер їх надає. Наявні navigate callbacks відзначають SPA start/finish/cancel і повернення до cached feed. Відсутність `freeze` не доводить, що вкладка не спала; discard знищує документ, тому фінальна подія може не прийти. |

Поточний стан рядка для on-demand snapshot виводити з наявних controller/view fields через read-only accessor. Останню причину рішення та last-outcome для suppression однакових записів зберігає лише ввімкнений trace; без нього минула причина може бути `unavailable`. Це не друга машина станів: код ніколи не читає діагностичний last-outcome, щоб вирішувати mount/retry/clear. `clear()` отримує причину від виклику, а не відтворює її з прапорців після очищення.

Так само `resetAccountSession()` сам остаточно перевіряє `preserveCache`: caller option — лише запит, не факт збереження. Для post-commit запису він має повернути фактичний короткий результат `preserved/reset`, який coordinator передає reporter-у; не копіювати його перевірку в logger і не імпортувати persistent reporter всередину generic storage.

### Контракт і кореляція

У невеликому `shared`-модулі визначити Valibot discriminated union `HomeTraceEvent` і вивести TS type з нього. Кожен event має власний кінцевий набір enum/boolean/count полів; не `Record<string, unknown>`, free-form text або серіалізований JSON у `message`. Структурний приклад envelope:

```typescript
// Ілюстрація відповідальностей; точний union з'явиться при реалізації.
type HomeTraceRecord = {
  kind: 'home-trace';
  captureId: string;
  producer: 'worker' | 'isolated' | 'page';
  producerId: string;
  sequence: number;
  observedAt: number;
  event: HomeTraceEvent;
};
```

`captureId` — випадковий токен одного запуску запису; `producerId` — випадковий ID isolated-документа або worker activation, не профілю. MAIN використовує документний ID, отриманий від isolated; окреме `producer` розділяє його sequence. Worker сам додає час приймання та tab ID з `sender`; page не може оголосити себе worker/isolated. Browser tab ID дозволяє зв'язати reload/new document у межах браузерної сесії; це не account ID. Після повного restart не об'єднувати документи лише через повторно використаний tab number.

`dispatch` бере вже наявний `currentDispatchId` і проходить як необов'язкова діагностична metadata payload, не як бізнес-ревізія кешу. Для lifecycle feed достатньо локального номера, прив'язаного WeakMap до вже відомого grid owner; він зберігає тотожність при cached replay. Рядок зберігає номер feed, з якого створений, навіть якщо пізніше надійшов інший publication. Обидва номери існують тільки для trace, не керують прийманням даних. Account/playlist pseudonym registry, persistent cache revision і distributed span tree не потрібні: match/change-ознак досить для поставлених питань.

Порядок журналу — порядок приймання writer, не глобальний happens-before. Sequence задає порядок одного producer; dispatch зв'язує post/receive; awaited commit відрізняє намір від результату. Час допомагає навігації, але сам не доводить зв'язок між незалежними вкладками/worker. Пропуски sequence та обрізаний початок — межа доказовості, а не успіх за замовчуванням.

## Один потік, один writer, два бюджети

Розширити наявний `LOG_EVENT` → `APPEND_LOG` envelope до union звичайного `LogEntry` та `HomeTraceRecord`, зберігши приймання старих log-повідомлень. Не додавати другий runtime bus, collector service, database або бібліотеку logging.

- `syncLogs` стає bounded journal union; наявна одна Promise-черга володіє всіма append/clear/start/stop. `appendSyncLog()` лишається тонким входом для звичайних помилок; загальний writer розділяє записи за kind. `loadSyncLogs()` повертає тільки звичайні записи; новий reader журналу потрібен експорту. Жоден writer не читає journal через log-only projection, інакше він зітре trace.
- Залишити **50 warn/error**, їх dedup та нинішні text limits. Окремо запропонувати **200 trace records, до 1 KiB кожен**. Trace не dedup-иться через механізм повідомлень; однакові transition results пригнічуються producer-ом. Trace ніколи не витісняє warn/error; retain-ліміт застосовується до кожної категорії в одному масиві.
- Залишити максимум 50 pending writes. Trace не має права зайняти останні 10 місць черги: при 40 pending його відкидати, лишаючи резерв звичайним помилкам. Наявний ліміт 20 log messages/tab/10 s зберегти для звичайних logs; trace потребує окремого простого bucket, початково **60/tab/10 s**, бо cold Home має кілька десятків значущих переходів. Map лишається обмеженою 64 tab IDs. Це контроль локального обсягу, не гарантія журналу під hostile page flood.
- Без batch timers, polling, `onSuspend` flush і crash recovery: append пишеться одразу існуючою чергою. Звичайні write errors мають наявного console owner; trace overflow/rate rejection враховуються компактним best-effort лічильником втрат у worker, без рекурсивних persistent warnings. On-demand export забирає цей лічильник; після worker restart він невідомий. Звіт не може обіцяти нуль втрат лише через нуль відомих відмов.
- Оціночна верхня межа trace — ~200 KiB. Для звичайного журналу чинні ліміти задані в символах, а не байтах: 50 × (2000 message + 100 context) — приблизно 105 тисяч символів плюс envelope/JSON overhead; фактичні bytes залежать від кодування тексту. Один append переписує bounded масив: це свідомий компроміс opt-in режиму. Виміряти burst/latency/bytes перед прийняттям чисел; не вводити batch/recovery machinery наперед. Writer не повинен затримувати вже наявний domain commit або native rendering; emit/append на terminal boundary із rejection owner.

Окремий trace-бюджет потрібний, бо послідовність нормальних рішень швидко витіснила б 50 помилок. Один журнал і writer дають це без двох взаємно неузгоджених реалізацій storage/queue. Його збільшення все ж підвищує вартість запису звичайних помилок; це перевіряється вимірюванням, не маскується твердженням «безкоштовно».

### Увімкнення, вимкнення, збереження

Глобальний необов'язковий local key `homeTraceCaptureId`: відсутній → off, валідний випадковий токен → recording. Це не `AppSettings`, не профіль і не entitlement. Не зберігати окремо синхронізований boolean. Policy читається/нормалізується на loading boundary; невалідний токен означає trace unavailable/off із явним статусом у Diagnostics, не блокування кешу або reset user data.

Start у розширеному Diagnostics UI очищає лише попередні trace records і в тій самій writer-черзі встановлює новий capture token. Stop прибирає token, залишаючи trace для експорту. Clear зупиняє запис і видаляє тільки trace. Старі in-flight повідомлення з попереднім token відкидаються worker; перевірка token виконується при admission **і при queued write**, щоб Stop/Clear не воскресили записи. Звичайні помилки залишаються увімкненими й переживають ці дії; це окремо підписано в UI.

Policy зберігається, щоб ловити наступний рідкісний випадок після browser/worker restart. Дані зберігаються до нового Start/Clear або витіснення count-limit; **TTL і expiry alarm не потрібні** для обраного локального support-сценарію. UI постійно показує Recording/Stopped, початок доступного вікна та ліміт. Це локальна діагностика без upload/telemetry; експорт завжди явний. Точні budgets та прийнятність запису до ручної зупинки — продуктові питання нижче.

Existing documents отримують policy через storage change і невелику configure-команду в уже наявному on-demand diagnostics relay. Не робити штучний `dispatchBridgeData()` чи `customRow.refresh()` для ввімкнення/вимкнення. Configure має власну schema/action, не довіряє довільному generic `on<T>` cast, знімає trace-only lifecycle listeners через `AbortController` при Stop. При наступному MAIN ready isolated повторно передає актуальну policy. Для нової вкладки policy читається паралельно її звичайній ініціалізації: **не затримувати Home в очікуванні діагностики**. Ранні події до приєднання можуть бути відсутні; `trace-joined` і baseline явно позначають початок покриття. Не додавати прихований prebuffer при off.

При off немає trace-only DOM queries, listeners, timers, serialization, IPC чи journal writes; залишаються дешеві перевірки enabled на вже наявних boundaries та один policy read при старті контексту. Existing production listeners/поведінка не змінюються. При hidden записати lifecycle transition, але не запускати DOM probes; потрібні показники брати з контролера. Зняти всі додаткові listeners і локальні WeakMap/last-outcome refs при Stop/dispose. При pagehide доставка best-effort: native navigation не очікує IPC.

## Межі довіри та приватність

Захищаємо локальний bounded support-журнал і коректність привілейованих дій. Page може створити DOM event, змінити MAIN runtime, підробити sequence або schema-valid page trace та засипати relay. Entry path — `LOG_EVENT`; наслідок у scope — забруднення звіту й зайві локальні записи, а не новий доступ до кешу/credentials. Тому:

- Isolated перевіряє byte/character bound до `JSON.parse`, парсить page event Valibot schema з **лише page event variants**, відкидає unknown fields, додає provenance та свій документний контекст. Worker зберігає існуючу boundary validation, перевіряє recording policy/токен і sender-derived tab metadata. Нормалізований internal trace не парситься знову в кожному helper.
- Ні page trace, ні configure не можуть увімкнути privileged recording policy, очистити журнал, змінити cache/settings або підтвердити auth. Start/Stop/Clear дозволені реальній options surface; checks використовують існуючий підхід options-only IPC. MAIN-траса позначена `page`, а не «довірений факт worker»; nonce/token не робить її автентичною.
- Дозволені лише event enums, counts, booleans, times і випадкові correlation IDs. Заборонені account/delegated/session selector IDs, account names/email, playlist/video/target IDs, URL/path, titles, thumbnails, tokens, cookies, raw responses/DOM keys та exception message/stack. Routing agreement — boolean, не числовий account index. Причина failure — кінцевий код та, за потреби, стандартний exception class.
- Не хешувати identities і не додавати installation binding, signing, anti-tamper або довгоживучий pseudonym registry: вони не доводять справжність page events і не потрібні для цього продуктового питання.

Наявні free-form warning/error logs **не мають цієї гарантії приватності**: formatter включає `Error.message`, а Valibot bounds не редагують його вміст. Документація вже радить переглянути звіт перед поширенням; UI також має попереджати про `recentLogs`, а не оголошувати весь JSON анонімним. При заміні саме cache/Home діагностичних викликів прибрати їх raw dataset/payload/source/origin dumps; окремий аудит усіх інших subsystem errors поза цим scope.

## Що залишити, замінити й прибрати

| Поточне | Пропонована дія |
| --- | --- |
| Namespaced console logger | Залишити bound call-sites; не підключати глобальний persistence і не ламати його API заради trace. |
| `bgLogger`, bounded feed issue codes, `syncLogs` | Залишити звичайні помилки та finite failure reasons; узагальнити тільки journal writer/reader та transport envelope. У trace повторна row failure записується для своєї спроби, навіть коли звичайний issue вже пригнічено per document. |
| Bridge TODO(debug), raw dataset/payload/source dumps і неоднозначне `Bridge dispatched` | Замінити структурованими queued/posted/received/effective decisions; compact console view може форматувати ті самі events, а не вести другий збір. Звичайну помилку dispatch зберегти. |
| `traceFeed(...unknown[])` | Залишити DEV raw details, якщо вони корисні розробнику; не використовувати як production event API. Relevant structured decision має єдиного producer, а не дубльований ручний текст. |
| `feedLifecycleDiagnostics.ts` та `InterceptionOptions.diagnostic(stage, detail)` | Після покриття structured feed/row transitions прибрати automatic broad lifecycle collector і його raw-detail hooks. Не залишати два автоматичні паралельні feed collectors. Окремі явно ввімкнені DEV event/experiment debugger tools залишаються дослідницькими інструментами; не переносити їх payloads у звіт. |
| On-demand tab/page snapshot | Зберегти deadlines й source statuses. Додати latest dispatch/effective count, policy/coverage, останній feed/row outcome. Отримувати з контролерів; не сканувати приватні Polymer поля. |
| JSON Download/Copy | Розширити existing report окремим `homeTrace` section зі структурованими records, active capture та coverage; `recentLogs` лишається звичайною категорією. Не створювати другий support export. |

On-demand storage base для cache count/owner/source/settings має використовувати один `loadAccountSnapshot()`, а не взаємно незалежні читання. Це зменшує хибні висновки під час експорту. Global worker owner й профіль обраної вкладки можуть різнитися: report називає scope джерел та дає tab owner/source agreement, не додає raw IDs. Зберегти частковий звіт при відмові такого джерела; інші джерела не стають транзакційними через `Promise.all`.

Експорт позначає, яку саме вкладку вдалося опитати, та окремо збережені записи інших документів. Нинішній fallback на першу доступну YouTube tab треба явно позначити як fallback; не подавати її snapshot як стан frozen active tab. Trace доступний навіть коли live tab/MAIN unavailable. Report показує oldest/newest retained time, counts, producer/dispatch gaps і відомі втрати; початок/кінець вікна не є гарантією повної історії. Зміна структури report потребує свідомого оновлення його `schemaVersion`, незалежного від global storage version.

## Обсяг реалізації та сумісність

1. Додати невеликий schema/type модуль Home trace; union в існуючому diagnostics transport, shared storage journal та writer. Реалізувати policy/control й ліміти без залежності generic storage від feed modules. Shared storage не імпортує reporter, який пише назад у storage.
2. Додати post-decision/post-commit reporters у coordinator/sync/removal та isolated bridge; guards повертають reason із того самого обчислення лише там, де він потрібний. Не міняти умови reset/preserve, source gating, retry, приймання або показу.
3. Додати MAIN bridge/feed/row/lifecycle events і compact snapshot. Прибрати замінений broad DEV collector та bridge debug dumps. Producer працює через no-throw best-effort boundary; кожен Promise має terminal owner.
4. Розширити Diagnostics UI й існуючий export; оновити `architecture.md`, storage contract і релевантні unit/integration tests після реалізації. Runtime-архітектуру не переписувати під непогоджену пропозицію зараз.

Persisted change класифікується за [storage workflow](storage-migrations.md#developer-workflow-for-persisted-data-changes): optional capture-token key — сумісне додавання; journal union приймає всі наявні `LogEntry` без conversion, користувацькі preferences/cache/session зберігаються. Старий log-only writer міг би стерти trace, тому **всі** append/clear consumers змінюються разом; нового reader, який урізає весь journal до останніх 50 до фільтрації, бути не повинно. `clearSyncLogs()` зберігає trace, окремий Clear trace зберігає logs; обидві дії проходять одну чергу. Початкова схема поки unreleased, production registry порожній: не додавати міграцію development-форматів або обіцянку downgrade compatibility. Не змінювати global version лише через додатковий optional key; точну класифікацію widening journal підтвердити reader/writer тестами перед реалізацією, а не маскувати несумісний writer тим самим version marker.

### Відхилені альтернативи

- **Лише console/DEV:** не дає звіту при наступному рідкісному випадку після закриття DevTools/reload. **Лише on-demand snapshot:** не відновлює попередній стан кешу та рішення під час Home publication.
- **Завжди ввімкнений детальний trace:** додає постійні записи, приватність/підтримку та шум без погодженої потреби. Off-by-default має ціну: перший випадок без попереднього ввімкнення залишиться недостатньо поясненим.
- **Memory або `storage.session` як єдине зберігання:** простіші за диск, але document/worker/browser restart може забрати потрібну історію. Local обрано саме тому, що report споживається після цих подій.
- **Окремий trace store + queue/collector:** ізолює I/O помилок від trace, але дублює вже наявні retention/admission/write responsibilities. Один bounded journal — менше коду; якщо виміри покажуть неприйнятну вартість збільшеного масиву, повернутися саме до storage partitioning, не будувати telemetry framework.
- **Trace як info/debug рядки у тих самих 50 logs:** витісняє помилки, dedup стирає порядок, поля доводиться парсити з тексту. **Увесь FeedDiag у production:** дорога структурна розвідка, raw keys/IDs і follow-up timers без відповідей про cache admission.
- **Permanent storage-change watcher/revisions, raw snapshots, account pseudonyms:** дублюють відомих mutation owners або збирають більше даних, ніж потрібно. Поточні counts/equality + явний commit достатні; для невідомого зовнішнього writer звіт чесно покаже різницю snapshot без установленої причини.
- **Автоматичний reload/retry/re-render, notifier changes:** це зміна поведінки та окреме рішення після встановлення причини, не діагностика.

## Перевірки після погодження

Регресійні сценарії мають перевіряти причинно-наслідкові розрізнення, а не точний набір викликів logger:

- Непорожній storage → foreign owner/source → offered 0; uninitialized і identified-without-sync не оголошуються порожнім playlist. Same-identity routing update preserve, identity switch/logout reset, failed reset не `committed`; quick/full/rescue/removal мають правильні результати без IDs.
- Queued → posted → received; superseded read/queued replacement не видається за доставку. Incoming source retained, frozen settings і ефективний count відрізняються від incoming. Пізній bridge після спожитого Home не оголошується показом.
- Horizontal selection із `modified=false`, watched-filtered empty, native chip, readiness wait, mount-hidden → visible, pause/restore retained row, deadline/removed/dispose; repeated failure іншої спроби не губиться через звичайний per-document dedup. Cached feed replay зберігає відповідну correlation.
- Off не створює trace IPC/storage/DOM work; Start у вже відкритому документі не запускає sync/refresh. Stop/Clear під час in-flight write, enable з новим token, worker restart, невідповідна policy, переповнена черга, rate limit і storage rejection: не впливають на native rendering та не повертають стерті записи. Trace не витісняє звичайні errors і не dedup-иться як text.
- Malformed/oversized/page-forged origin/type/fields; сторонній page не керує policy; raw credentials/account/source/video/URLs/exception text не з'являються у trace або structured snapshot. Free-form logs тестуються як окремо позначена категорія.
- Export частково доступний при відмові worker/tab/MAIN; кілька вкладок/профілів не змішуються; frozen active і fallback явно відрізняються. Download/Copy працюють після Stop/reload/browser restart. Existing log-only reads/writes/clear зберігають trace за визначеними правилами.

При реалізації: targeted Vitest та ESLint під час ітерації; `yarn typecheck`, `yarn check:svelte`; через shared IPC/storage/UI scope один `yarn verify` перед handoff. Node **24.19.0**, Yarn Classic. У UI studio перевірити popup/full, keyboard/focus, recording/stopped/error/empty report states. Окремо в реальних Chrome і Firefox: cold Home, SPA назад/вперед, hide/show, freeze/discard/reload де доступні, multiple profiles/tabs, worker/browser restart; записати фактичні можливості браузера. Порівняти enabled/off обсяг records/IPC/writes, розмір journal, append latency та навантаження Home на однаковому сценарії. Unit tests не підтверджують sleep lifecycle або native row visibility.

## Відкриті продуктові рішення

1. Погодити opt-in local recording, який триває через restart до Stop; альтернатива — автостоп, але вона може пропустити рідкісний випадок і потребує expiry semantics. Рекомендація: ручний Stop із чітким статусом у Diagnostics.
2. Погодити початкові 200 records / 1 KiB / 60 per tab per 10 s як вимірювані budgets, а не гарантію багатоденного вікна. Чи потрібна історія довша за останні кілька Home lifecycles — наразі вимоги немає.
3. Погодити заміну автоматичного DEV FeedDiag структурованим trace; спеціалізовані event/experiment debugger залишаються. Конкретні production event variants і пороги уточнюються під час невеликої реалізації в межах описаного контракту, без нового збору raw data.

У цій дослідницькій зміні перевірено код/тести/документацію та diff документа; runtime checks, build і browser reproduction не запускались. Root cause не встановлено.
