# dd2l

dd2l is a local companion for D2L Brightspace, including Queen's onQ. Sync your courses,
search your materials, and get help with coursework without digging through menus.

## What it does

- Collects accessible course materials, assignments, grades, and announcements.
- Searches your local course cache and links back to sources in Brightspace.
- Connects to ChatGPT to answer questions and build interactive study workspaces.
- Creates a weekly brief you can copy or share with a personal agent.

The connector is read-only: it does not submit work or change your coursework.
Search for your school during setup, or enter its Brightspace address if it is not listed.

## Quickstart

You need Windows, Node.js 24 or newer, and Google Chrome.

```powershell
npx @ivanbard/dd2l setup
```

Select your school, then sign in through Chrome, including MFA. Setup opens dd2l and starts syncing;
keep the terminal open and press Ctrl+C to stop. The first sync is incremental, so
some materials may take longer to appear.

For later visits, run `npx @ivanbard/dd2l start` to launch in the background and
`npx @ivanbard/dd2l stop` to shut it down. If your school session expires, run
setup again. Connect ChatGPT in Settings if you want AI answers; **Local search**
works without it.

Each run prints a private workspace link. Keep that link private and use the
latest one when opening dd2l in a new browser; it grants access to your local cache.

To run from a source checkout instead:

```powershell
npm ci
npm run setup
```

Use `npm start -- start` and `npm start -- stop` for later visits. Try the app with
fictional data and no school login using `npm run ui -- --demo`.

## Your data

Your school session stays on your computer, encrypted with Windows DPAPI. The
course cache is stored in `%LOCALAPPDATA%\dd2l` and is **not encrypted**. Local
search does not send your question to an AI provider. When you send an AI prompt,
your goal, workspace context, course previews, and selected excerpts are sent to
OpenAI. Check generated answers and deadlines against their sources; cached data
may be incomplete or stale.

Stop dd2l and run `npx @ivanbard/dd2l logout` (or `npm start -- logout` from source)
to remove the saved school session and course cache. Disconnect ChatGPT separately
in Settings and clear the site's browser data to remove saved preferences and drafts.
Run logout before switching schools or accounts.

## More information

- [Full guide](docs/README.md): commands, syncing, ChatGPT, and data handling
- [Personal agent setup](docs/README.md#use-dd2l-with-a-personal-agent): weekly brief, CLI, and MCP
- [Report a missing school](https://github.com/ivanbard/dd2l/issues/new?template=missing-url.yml)
- [Publishing](PUBLISHING.md) and [third-party notices](THIRD_PARTY_NOTICES.md)

Original dd2l code is [MIT licensed](LICENSE); third-party assets retain their own licenses.
