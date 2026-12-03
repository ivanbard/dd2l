# dd2l guide

A direct, read-only Brightspace connector for a customizable, promptable student companion. The first target is one Queen's onQ account on Windows.

The connector signs in using your installed Google Chrome browser, reuses a protected school session, inventories course data, and can refresh a selected course or rotate through all accessible courses. It talks directly to Brightspace. Personal agent access is optional and uses the local cache.

## Run

Setup lists Queen's onQ and lets you enter another school's HTTPS Brightspace
URL. The `https://` prefix is optional and added automatically. Pasted course URLs are reduced to their site origin; credentials embedded
in a URL are rejected. The selected site is saved after successful sign-in and
reused by subsequent connector commands and cached source links. Existing
Queen's installations keep working without setup changes. Other schools remain
unverified; use the issue link shown during setup to request official support.
Stop the worker and run `logout` before switching accounts or schools.

The guided source-checkout path is `npm ci`, then `npm run setup`. Setup asks
before connecting onQ, completes school sign-in, opens the UI, and runs sync in
the same terminal, where Ctrl+C stops both. Use `npm start -- start` on later launches
to open the UI and sync in the background. You can close the terminal and later run
`npm start -- stop` to shut down the worker. Use `npm start -- start --foreground`
to run with the saved session in the terminal. If sign-in expires, rerun setup.
Collection remains incremental, with the same batching and 15-minute cadence described below.

The npm package exposes `dd2l setup`, `dd2l start`, and `dd2l stop` once published.
Use `npx @ivanbard/dd2l <command>` without a global install. It has no interactive
install hook. The repository has not been published by this setup change.

For manual operation:

Requires Windows, Node.js 24 or newer, and Google Chrome. From this directory:

```powershell
npm ci
npm run login
npm start -- courses
npm run audit
npm start -- syllabus
npm run status
```

Complete school sign-in and MFA in Chrome when requested. No school password is collected or saved. The default audit prefers the most recently accessed active, accessible course, falling back to another accessible enrollment if necessary. To select a particular course, use its ID from `courses`:

```powershell
npm run audit -- --course COURSE_ID --from 2026-09-01T00:00:00Z --to 2027-01-01T00:00:00Z
npm run sync -- --course COURSE_ID
npm start -- syllabus --course COURSE_ID
npm run audit -- --all
npm run sync -- --all
```

Replace `COURSE_ID` with the numeric ID. `sync` keeps running in the terminal until Ctrl+C. Without `--course`, sync reuses the last selected course and pins that choice for subsequent polls. Keep the computer and terminal running. If the school session expires, the worker stops with `needs_login`; run `login`, then restart `sync`. Temporary failures back off, and server retry guidance is respected. Concurrent mutating commands are prevented by a process lock; `status` can inspect a running worker.

`--all` rotates through up to five accessible course offerings per pass, including historical courses still accessible to this account. It preserves the pinned single-course selection. Each course's assignment, document and discussion cursors are saved after its audit commits; another pass resumes the remaining objects. Sync waits 15 minutes between passes, so a full sweep can take multiple polling intervals. A rate-limit response stops further reads in that pass and honors the server's retry delay.

For a sustained foreground check, run `npm run soak -- --minutes 180`. This uses the real sync cadence, writes structural results to the ignored `.dd2l/soak-summary.json`, and stops after the observation window and any in-progress audit finish. It does not force session expiry or bypass MFA. A one-minute smoke run has passed; a multi-hour run remains to be performed.

Run `npm start -- --help` for commands and `npm test` for the focused checks.

## Use dd2l with a personal agent

On Home, open **Weekly brief**, choose the courses you want to share and review the preview. Select **Copy weekly brief** and paste it into your agent. Try “Plan my school week around my work shifts. Flag any date I should verify in Brightspace.”

The brief lists dated deadlines in the next seven days, available assignment instructions, and announcements from the past seven days. Dates use UTC. Source links and the last successful reads are included with per-course cache coverage. An unsuccessful refresh or a successful read older than 24 hours marks cached evidence stale. Check Brightspace for stale, missing, or conflicting dates. An empty list means the local cache had no matching items. The brief excludes grades, feedback, submission status, drafts, credentials, and attached files.

An agent that can run commands on the Windows computer running dd2l can read the brief directly. Use either command from a source checkout.

```powershell
node bin/dd2l.mjs brief
node bin/dd2l.mjs brief --course 12345 --course 67890 --json
```

Use `dd2l brief` with an installed package. The default covers active courses. Get IDs from `dd2l courses` or the coverage section of the Markdown brief. Both formats read the existing cache and can run alongside sync, including while the dd2l UI is closed. Start sync separately to refresh the cache.

For a local MCP client, add a server using the `stdio` transport. Replace the path and sample numeric course ID in the configuration below.

```json
{
  "command": "node",
  "args": ["C:/path/to/dd2l/bin/dd2l.mjs", "mcp", "--course", "12345"]
}
```

Add one `--course` per allowed ID, or use `mcp --all` to grant access to all active courses. If the MCP client filters environment variables, pass your Windows `LOCALAPPDATA` path to the server process. The client can call the read-only `weekly_brief` tool with no arguments. It returns Markdown and structured data for the configured courses. Restart the server if you change school accounts. Only connect a client you’re comfortable sharing that coursework with. A client may send tool results to a cloud model even when the MCP server runs locally. For agents that run entirely in the cloud, copy and share the preview through the agent’s normal chat.

## UI prototype

```powershell
npm run ui
```

Open the printed [local URL](http://127.0.0.1:4173). The home screen includes a prompt, course selector, and navigation menu. Search finds keyword matches in cached course materials and displays source excerpts with retrieval dates and stale-cache labels. Courses opens a material browser. Settings shows coursework updates and lets you manage your ChatGPT connection. The source link opens the course in onQ using your normal browser sign-in.

Local search reads the existing inventory without changing it or loading school credentials. Run `npm run audit -- --all` or keep `npm run sync -- --all` running separately to collect data. Each search reads the current cache. Only courses confirmed accessible in cached enrollments are shown; unavailable material stays unavailable, and coverage is limited to what the connector has collected. The mode dropdown uses an available ChatGPT model when connected, or **Local search** otherwise. Local search matches keywords; submitting with a connected model builds a workspace around your goal.

The homescreen includes upcoming deadlines, recent class announcements, and shortcuts to classes or cached materials. **Customize** enables a four-column, eight-row grid: drag a widget to move it live, or drag any edge or corner to resize it. A cell preview marks the proposed placement; overlapping or out-of-bounds drops return to the original position. Escape cancels the gesture. Focus a widget and use arrow keys to move or Shift + arrows to resize without a pointer. Remove widgets or add them back with **Add widget**. Narrow screens stack widgets normally and show a horizontally scrollable grid while customizing. **Pin shortcut** opens a searchable class/material picker; selecting a shortcut browses its cached sources. New search returns to the homescreen.

Waiting states use the Dot Matrix Square 12 / Origin Wave indicator: search and AI requests, course/model loading, widget refreshes, panels and account actions. Its 5×5 ripple is adapted to plain JavaScript/CSS, bundled locally and static when reduced motion is preferred. Loading states clear after success, failure or cancellation; concurrent loads share an indicator until all finish. Attribution and the upstream usage license are in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

Layouts and up to 20 shortcut references save in browser local storage, separately for each school account and demo mode. They do not sync across browsers or ports. Shortcut references include course-material titles and remain after CLI logout; clear this site's browser data to remove saved preferences. Inaccessible material is not rendered even if its reference remains pinned. **Refresh cache view** rereads the local inventory, without running a school sync. Deadlines require explicit due dates, announcements use publication dates when available, and stale cache entries remain labeled; an empty widget does not establish that onQ has no updates.

### Use your ChatGPT plan

In the live UI, open Settings and choose **Continue with ChatGPT**.
Complete registration and plan-use consent on OpenAI's website, then return to
dd2l. No API key is needed. An available connected model is selected by default.
The ChatGPT section in Settings explains what AI requests share. Sending a prompt
starts a request. Loading the app, typing and changing models never send coursework. Choose
**Local search** for local keyword retrieval and assignment views. New search
clears workspace context and restores the connected model default.

For a question about a specific assignment's requirements, dd2l can resolve the
course and assignment locally. It checks the assignment and course content in
Brightspace when required sources are missing from the cache. Available evidence
goes to the selected model in one call and appears in a cited reading workspace.
If dd2l cannot retrieve the requirements, it shows the assignment details and
direct Brightspace link.

For other requests, dd2l ranks cached coursework locally using the request,
named courses, prior sources, and new connector findings. It sends up to 12
sources with excerpts of up to 2,200 characters of source text, along with
accessible course names and any prior workspace context. The model can return a
cited answer, interactive program, clarification, or request to look up evidence.
The browser shows up to two cached source excerpts, then displays complete
cited paragraphs or bullets as the model writes them. Interactive workspaces
can lead with a short brief above a placeholder while the program is generated.
Once the result is ready, the browser scrolls to the placeholder and fades it
into the finished answer or interactive workspace. Verified cached sources
remain above the result and can be found by scrolling back up.
When evidence is missing, stale, or needs a current check, the model can request
read-only connector operations. It can discover courses and course
areas, read discovered content files, assignment details/rubrics/own status and
attachments, quiz metadata/own attempts, discussion forums/topics/posts, overview
attachments, grades, announcements and calendar events. Supported document links
can be followed from those resources. Discovery returns request-local handles;
the model cannot supply arbitrary network URLs. New observations update the same
inventory, without changing the sync course or traversal cursors. Freshly retrieved
records receive priority in the next shortlist.

Research allows at most two operations per turn, four read rounds and
eight connector operations. The final response uses available
evidence or explain what is missing. Requests have a five-minute overall deadline;
each operation may involve several bounded API/document reads. Calendar discovery
covers the previous 30 and next 120 days. Live reads share the connector queue with
sync, so an in-progress course pass can delay them. Use the UI opened by `dd2l start`
to share its connector; standalone `npm run ui` acquires the inventory lock for each
operation and reports if another command owns it.

The model cites evidence from the shortlist. The server validates source
references, enforces the selected course scope, and rechecks current access.

An interactive Mantine workspace includes a title, short answer, goal, layout
(`columns`, `tabs` or `stack`), and sections selected
from explanations with source references, checklists, rubrics with verified points,
personal planned work dates, notes and generated practice. `ui/component-contract.js`
validates the schema, source IDs, state and actions. Trusted React/Mantine code runs
in an opaque-origin frame with no network access or generated executable code.
The model selects content and composition; source inspection and navigation remain
host-controlled. Known topic IDs and assignment IDs produce direct Brightspace links.

Every standard workspace includes **Your draft**, independently of the model's layout.
Drafts accept up to 16,000 characters; individual notes accept 4,000. Draft, notes,
progress and plan autosave in IndexedDB under a hash of the school account and school
origin. Saved work survives reloads and is specific to this browser profile and local
site origin (including port). It remains on the device after school logout; delete
it in **Saved work** or clear this site's browser data to remove it. Browser storage
is not DPAPI-encrypted. Sending a model follow-up shares the current draft, notes and
progress with OpenAI. Export drafts as text before clearing browser data.

Reopening saved work revalidates source access before displaying its generated plan.
Draft export remains available if sources are revoked. IndexedDB transactions check
revisions to prevent another tab's changes from being overwritten. Failed saves show
a warning and retain an exportable in-memory recovery copy even after a new search;
leaving the page warns while writes or recovery copies remain. Removed note fields
are retained under **Notes from earlier layouts**. Layout changes preserve stable
controls and drafts; changed checklist items or practice questions reset their own
progress. **Restart progress** clears standard checklists and practice while retaining
drafts, notes and dates. Clearing browser data removes saved work, so export backups.

For a specialized tool, the model can instead generate a custom canvas: title, short answer, HTML
fragment (up to 60,000 characters), CSS (20,000), and a JavaScript function body
(60,000), grounded in up to 24 selected excerpts of 8,000 characters each. The
interface can be a planner, practice session, rubric explorer, form, diagram or
calculator. It is not limited to a catalogue of prebuilt task widgets. All calls
use the selected model and plan limits. Cached requests normally use one call.
Live research can take up to four read rounds before the final response. Failed
generation retains the verified source view; no retries or fallback models are
billed automatically. Sources and cache coverage remain available from **Sources**.

The custom canvas uses browser primitives and a separate worker. The dedicated frame has an opaque origin and restrictive
CSP. Only the trusted frame runtime touches the DOM. Generated JavaScript runs
in a Blob worker with network access blocked, no DOM or frame navigation, opaque-origin storage restrictions,
and a two-second response watchdog. Generated HTML is sanitized to semantic HTML,
form controls and SVG geometry; scripts, embedded frames, event handlers and
navigation/resource URLs are removed. CSS remains confined to the frame. This
follows the isolated generative canvas pattern while keeping the current server
and ChatGPT authentication path.

The generated function receives `state`, `event`, and selected `sources`, and
returns `{html, state}`. Events include click actions (`data-action`), named input
changes and submissions. Named controls are saved/restored automatically in
`state.inputs`; text controls accept up to 4,000 characters each. State must be
JSON data under 32,000 characters and twelve levels deep. The app waits for
pending worker updates before collecting progress for a follow-up. Generated
programs can also keep tabs, revealed explanations, scenario values and other
local state. Rendering applies the newest queued input so older results do not
overwrite typing.

A `data-source` button requests inspection of a selected source. The host
validates that source ID, re-reads current access, then displays a trusted source
panel and a Brightspace link. The generated program receives no credential,
arbitrary fetch, file, submission, or host navigation capability. Source URLs
come from dd2l, not generated HTML. API source references stop resolving after
access is revoked.

Follow-ups send the previous goal, selected IDs, bounded guidance summary, prior
program, current progress and any runtime error to the selected model. Prior
context and coursework are untrusted data in model instructions. **New search**
and course changes close the current view and context, retaining saved standard workspaces.
**Restart progress** reruns a custom canvas with empty state. Custom tool progress
is held in browser memory and clears on reload; an earlier standard draft remains
in **Saved work** when a follow-up switches to a custom tool.
Editing a prompt cancels generation without discarding the current
canvas. The app enforces bounded JSON input and output, but a valid program may
still contain factual, calculation or usability errors. Check its linked
coursework and identify what to fix in a follow-up.

Each explicit submission with a model selected authorizes live read-only discovery
and sharing its results, those previews, excerpts, the previous program and local
progress with OpenAI. Local mode sends
none of them. Brightspace remains read-only. The model cannot invent missing
course records or submit work. Catalogue coverage remains bounded and is shown
in the source view when incomplete.

School identity and current enrollment are checked for each operation; hidden or
removed parents cannot authorize child reads. Login expiry and rate limiting stop
further research, with the result shown in Sources; cached evidence may still be
used with its freshness labels. This is an API/document read graph, not arbitrary
browser clicking. It cannot start quizzes, submit assignments, enumerate class
rosters, or sign into private LTI providers. Unsupported links remain gaps.

This uses OpenAI's documented [local-app Sign in with ChatGPT flow](https://developers.openai.com/siwc/token-sharing-open-source), with PKCE, state/nonce and signed identity validation. A stable host ID and separate account registrations are saved under `%LOCALAPPDATA%\dd2l\llm\accounts.dpapi`, encrypted with Windows DPAPI. Refreshes are serialized across processes using a separate lock; the school sync can run alongside AI. Tokens stay on the server and never enter browser storage. `jose` handles JWT signature and claim verification. Remote Responses requests set `store: false` and `stream: true`; partial/failed streams do not become successful answers.

Settings lists saved account/workspace registrations and supports switching, reauthorization and sign-out of the active account. Sign-out revokes its renewable session when possible and removes its local tokens; a failed remote revocation is reported. The non-secret registration and host ID remain for later sign-in. School CLI logout affects only school data; disconnect ChatGPT separately in the UI. Manage plan/app limits in [ChatGPT Settings → Usage](https://chatgpt.com/settings/usage). Usage shares the account's plan limits and may use credits according to settings you authorize there; dd2l never falls back to API-key billing. Eligibility, available models and limits are controlled by OpenAI.

ChatGPT is the first supported subscription provider. There is no universal subscription login: other providers need separately verified authentication and plan-use support. Demo mode disables provider sign-in and AI requests and never loads AI credentials. Commercial or remotely hosted deployments need a separate access review against [OpenAI's integration requirements](https://developers.openai.com/siwc/request-client-id).

For an isolated walkthrough with fictional data and no school login:

```powershell
npm run ui -- --demo
```

Demo mode is visibly labeled and never reads the real inventory. Try `recursion`, `memory`, or `syllabus`, filter by course, or browse Courses. Use `--port 4174` to run another instance. The server binds only to `127.0.0.1`, rejects foreign browser origins, and serves private responses without caching. Stop it with Ctrl+C when finished.

`npm test` covers retrieval, cache access, widget layout validation, deadline/announcement projection and HTTP boundaries. `npm run ui:check` uses installed Chrome headlessly to check assets, core interactions, widget drag/move/resize/pin/removal and persistence, mobile overflow and error recovery; screenshots go in ignored `.dd2l/ui-*.png`. SF Pro uses the system font when available, with Segoe UI as the Windows fallback.

## What is collected

The audit enumerates course offerings, then reads the chosen course's content tree, assignment folders, quiz list, own grade values, announcements, discussion forums, own groups/sections, and calendar events. It traverses assignments and accessible content files in resumable batches, including own submissions, released feedback, rubric tables and attachments. Discussion forum/topic/post reads and file attachments have independent parent-specific cursors. `traversal` reports the batch limits; an unfinished batch is not reported as complete.

Assignment traversal prioritizes graded and rubric-bearing folders, then continues through the others, up to 25 per pass. Feedback targets your verified user identity or your own resolved group; an unresolved group remains unknown. Full embedded rubric tables are retained, with a dedicated association lookup used when needed. Feedback denials are not interpreted as ungraded or unsubmitted work.

Quiz discovery combines list entries, explicit content references, gradebook candidates and permitted grade/tool associations. A grade item named “Quiz” is only a candidate until a real quiz identifier/association is verified. Quiz metadata and attempts are read separately; attempts are explicitly filtered to the verified current user. Denied or unread attempts remain unknown. For events marked recurring, the connector requests the server's occurrence list rather than guessing dates or timezone rules; this route still needs a real accessible recurring-event example on onQ.

Syllabus retrieval is part of normal audit/sync and can also run alone with `syllabus`. It reads the optional overview and its attachment, relevant module/topic descriptions, and file/HTML topics under syllabus or course-information modules. It preserves each source's location, parent context, retrieval time and current access/text status. An overview-specific 404 means `not_configured`; unrelated 404s retain their original meaning. An empty overview is not counted as a readable syllabus. Different documents remain separate instead of being silently merged into one authoritative text.

Original permitted JSON fields are retained, with authentication/password fields and credential-bearing URL parameters redacted. Modern DOCX/PPTX/XLSX, PDF, HTML and plain text support local extraction; Office macros and formulas are not executed. Images and scanned PDF pages can use Windows OCR with an installed user-profile OCR language. OCR text is marked for review. Legacy binary Office files, arbitrary archives and encrypted documents are not supported by these readers.

Documents have a 20 MiB read limit; raw bytes are retained only up to 2 MiB, while larger successfully parsed documents retain text and metadata. PDF workers have a 30-second deadline, 256 MiB JavaScript heap limit and 250-page limit. At most ten empty-text PDF pages per document are rendered for OCR, with a 16-million-pixel image limit. Text is capped at one million characters. Office expansion, HTML complexity and document/link counts are bounded; limits stay explicit as partial coverage. Syllabus retrieval processes up to 100 candidate sections and 20 document attempts per course. Ordinary traversal handles 20 content files per pass, five forums, five topics per selected forum, and two attachments per selected assignment/topic. API collections follow pagination with existing loop/page limits.

Linked school documents use same-school session cookies only on approved content paths, or use their verified API topic IDs. Public reference documents are read only from explicitly supported hosts without school credentials. Source links are deduplicated; referenced websites are not recursively crawled through their citations/navigation. Surveys, self-enrollment and other activity actions are never activated by the document reader. Public YouTube caption retrieval preserves timestamps when the provider returns a caption track; sign-in/bot checks or absent captions remain unavailable. Private SharePoint, Teams, publisher/LTI content and other providers need separate readers/authorization. No assignments, grades, posts, quiz attempts, or completion states are written. Browser navigation may update normal school access timestamps.

## Local data and app integration

All runtime data lives outside this repository in `%LOCALAPPDATA%\dd2l`:

| File | Purpose |
| --- | --- |
| `session.dpapi` | Session cookies, XSRF material, API token and verified identity, encrypted with Windows DPAPI for the current Windows user. |
| `inventory.sqlite` | Private source payloads, extracted text/small files, traversal cursors, per-resource coverage, successful retrieval times and current outcomes. This database contains personal coursework and grades and is **not encrypted**. |
| `summary.json` | Latest structural audit summary: counts, field names and coverage without course names, source IDs, grades or document bodies. Review before sharing. |
| `syllabus-summary.json` | Latest syllabus-only command summary with readability, formats, coverage and unresolved counts. |
| `worker.lock` | Prevents competing login/audit/sync processes; a dead process's lock is recovered on the next run. |

`npm start -- logout` removes dd2l's saved session and local inventory. It does not sign out of other school applications. This is ordinary local deletion, not guaranteed forensic erasure or deletion of any copies you made.

The importable core is `BrightspaceClient` in `src/client.mjs`, `Session` in `src/session.mjs`, `Connector`/`sync` in `src/connector.mjs`, and `Store` in `src/store.mjs`. `Connector.syllabus({ course })` uses the same retrieval logic as `audit` without changing the selected sync course. The CLI uses that same core. SQLite's `resources` table separates the latest observation from the last successful `data`, `last_success`, and `last_source`. Failed or partial reads preserve that data with its original source/window; a confirmed denial invalidates the affected cached resource. A complete enrollment read also invalidates cached courses no longer accessible. Data from different accounts cannot mix; run logout before switching accounts.

Syllabus content lives in individual `syllabus_source` resource rows; the `syllabus` row is a catalog of source keys and current outcomes, not a duplicate of every document's text. A failed fetch or extraction retains the source's prior successful data as stale. Explicit access restrictions invalidate that source's cached data, and a documented missing overview clears the overview/attachment cache. Catalog readability means some source text was retrieved, while `textCoverageComplete` also accounts for unsupported formats, restrictions, read limits and unexpanded links. Neither field establishes that every possible syllabus location was discovered.

An audit can complete successfully as a command while reporting `complete: false`: resource-level denials, unavailable routes, or partial collections remain visible. A successful collection read establishes coverage of that endpoint, not of every activity the website or an external tool may contain.

Persistent semantic indexing, additional model providers, private course-content provider integrations and unattended Windows startup remain later milestones.

Do not commit credentials, session cookies, access tokens, downloaded coursework, grades, or classmates' personal information. Discovery evidence should contain access outcomes and field names rather than private payloads.
