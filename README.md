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
reporter, assignee, priority, labels[], category, dependsOn[], created,
updated, comments[], history[]}`. `reporter`/`assignee`/`priority` are plain
display-name strings (or `null`); `labels` is an array of strings. `status`
is one of `To Do`, `In Progress`, `On Hold`, `Done`. `dependsOn` is a list of
other ticket keys this one depends on, parsed from the `Depends on:` line in
each ticket's description.

## Board and Map tabs

**Board** is the flat Jira-style column view. **Map** groups tickets into one
column per category, draws a line between tickets that depend on each other
(from `dependsOn`), and shows what percentage of each category is Done.
Filter by category, status, or priority with the chips, hover a ticket to see
its connections, or click one for a summary panel with links to connected
tickets and the full issue.

## Local development

No build step. Serve the folder with any static file server, e.g.:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`.
