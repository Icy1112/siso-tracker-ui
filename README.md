# SISO Tracker UI

A tiny, framework-free Jira clone for the `SISO` project. Static HTML/CSS/JS,
meant to be hosted on GitHub Pages. It has no backend and stores no ticket
data itself — all tickets live as JSON files in the separate, private
[`siso-tracker-data`](https://github.com/Icy1112/siso-tracker-data) repo, read
and written directly from the browser via the GitHub Contents API.

## One-time setup (per browser)

1. Create a GitHub **fine-grained personal access token**
   (https://github.com/settings/personal-access-tokens/new) scoped to just
   the `siso-tracker-data` repository, with **Contents: Read and write**
   permission and nothing else.
2. Open this site, click **Settings**, paste the token, click **Test
   connection**, then **Save**.

The token is stored only in this browser's `localStorage` (key `siso_pat`)
and is sent only to `api.github.com`. It is never committed, logged, or sent
anywhere else.

## Data shape

See `siso-tracker-data/data/index.json` and `data/issues/<KEY>.json` for the
schema. Each issue is `{key, summary, description, issuetype, status,
reporter, assignee, priority, labels[], created, updated, comments[],
history[]}`. `reporter`/`assignee`/`priority` are plain display-name strings
(or `null`); `labels` is an array of strings.

## Local development

No build step. Serve the folder with any static file server, e.g.:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`.
