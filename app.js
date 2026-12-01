// SISO Tracker — static Jira-clone UI. No build step, no backend.
// Ticket data lives in a separate private GitHub repo (window.SISO_CONFIG.dataRepo)
// and is read/written client-side via the GitHub Contents API, using a
// personal access token the user pastes into Settings and that stays only
// in this browser's localStorage.

const CFG = window.SISO_CONFIG;
const TOKEN_KEY = "siso_pat";
const API_ROOT = `https://api.github.com/repos/${CFG.owner}/${CFG.dataRepo}`;

let indexCache = null; // [{key, summary, status, issuetype, updated}]
let indexSha = null;
let currentKey = null; // key of the issue open in the modal, or null for "new"

// ---------- token storage ----------

function getToken() {
  return localStorage.getItem(TOKEN_KEY) || "";
}
function setToken(t) {
  localStorage.setItem(TOKEN_KEY, t);
}
function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

// ---------- GitHub Contents API ----------

function utf8ToBase64(str) {
  return btoa(unescape(encodeURIComponent(str)));
}
function base64ToUtf8(b64) {
  return decodeURIComponent(escape(atob(b64.replace(/\n/g, ""))));
}

async function ghGetFile(path) {
  const token = getToken();
  if (!token) throw new Error("No GitHub token set. Open Settings and add one.");
  const res = await fetch(`${API_ROOT}/contents/${path}?ref=${CFG.branch}`, {
    headers: {
      Authorization: `token ${token}`,
      Accept: "application/vnd.github+json",
    },
  });
  if (!res.ok) {
    throw new Error(`GET ${path} failed: ${res.status} ${res.statusText}`);
  }
  const body = await res.json();
  const json = JSON.parse(base64ToUtf8(body.content));
  return { json, sha: body.sha };
}

async function ghPutFile(path, obj, sha, message) {
  const token = getToken();
  if (!token) throw new Error("No GitHub token set. Open Settings and add one.");
  const res = await fetch(`${API_ROOT}/contents/${path}`, {
    method: "PUT",
    headers: {
      Authorization: `token ${token}`,
      Accept: "application/vnd.github+json",
    },
    body: JSON.stringify({
      message,
      content: utf8ToBase64(JSON.stringify(obj, null, 2)),
      branch: CFG.branch,
      sha: sha || undefined,
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`PUT ${path} failed: ${res.status} ${text}`);
  }
  return res.json();
}

async function testConnection() {
  const token = getToken();
  if (!token) throw new Error("No token set.");
  const res = await fetch(`${API_ROOT}`, {
    headers: { Authorization: `token ${token}`, Accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const repo = await res.json();
  return repo.full_name;
}

// ---------- data access ----------

async function loadIndex(force = false) {
  if (indexCache && !force) return indexCache;
  const { json, sha } = await ghGetFile("data/index.json");
  indexCache = json;
  indexSha = sha;
  return indexCache;
}

async function loadIssue(key) {
  const { json } = await ghGetFile(`data/issues/${key}.json`);
  return json;
}

function nextKey(index) {
  let max = 0;
  for (const item of index) {
    const n = parseInt(String(item.key).split("-")[1], 10);
    if (!isNaN(n) && n > max) max = n;
  }
  return `SISO-${max + 1}`;
}

async function saveIssue(issue, { isNew } = {}) {
  const index = await loadIndex();
  const path = `data/issues/${issue.key}.json`;
  issue.updated = new Date().toISOString();

  let sha = null;
  if (!isNew) {
    try {
      const existing = await ghGetFile(path);
      sha = existing.sha;
    } catch (e) {
      // fall through — file may not exist yet
    }
  }
  await ghPutFile(path, issue, sha, `${isNew ? "Create" : "Update"} ${issue.key}`);

  const entry = {
    key: issue.key,
    summary: issue.summary,
    status: issue.status,
    issuetype: issue.issuetype,
    updated: issue.updated,
  };
  const pos = index.findIndex((i) => i.key === issue.key);
  if (pos >= 0) index[pos] = entry;
  else index.push(entry);
  index.sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));

  await ghPutFile("data/index.json", index, indexSha, `Index: ${isNew ? "add" : "update"} ${issue.key}`);
  indexCache = index;
  const refreshed = await ghGetFile("data/index.json");
  indexSha = refreshed.sha;
}

async function addComment(key, body) {
  const issue = await loadIssue(key);
  issue.comments = issue.comments || [];
  issue.comments.push({ author: "me", created: new Date().toISOString(), body });
  await saveIssue(issue);
  return issue;
}

// ---------- rendering ----------

const STATUSES = ["To Do", "In Progress", "Done"];

function showBanner(msg, isError = true) {
  const el = document.getElementById("banner");
  el.textContent = msg;
  el.classList.remove("hidden");
  el.classList.toggle("error", isError);
  if (!isError) setTimeout(() => el.classList.add("hidden"), 3000);
}

function filteredIndex() {
  const q = document.getElementById("search").value.trim().toLowerCase();
  const type = document.getElementById("typeFilter").value;
  return (indexCache || []).filter((i) => {
    if (type && i.issuetype !== type) return false;
    if (q && !(`${i.key} ${i.summary}`.toLowerCase().includes(q))) return false;
    return true;
  });
}

function renderBoard() {
  const board = document.getElementById("board");
  board.innerHTML = "";
  const items = filteredIndex();
  for (const status of STATUSES) {
    const col = document.createElement("div");
    col.className = "column";
    const colItems = items.filter((i) => i.status === status);
    col.innerHTML = `<h2>${status} <span class="count">${colItems.length}</span></h2>`;
    const list = document.createElement("div");
    list.className = "card-list";
    for (const item of colItems) {
      const card = document.createElement("div");
      card.className = "card";
      card.innerHTML = `
        <div class="card-key">${item.key}
          <span class="badge badge-${item.issuetype.toLowerCase()}">${item.issuetype}</span>
        </div>
        <div class="card-summary">${escapeHtml(item.summary)}</div>`;
      card.addEventListener("click", () => openIssueModal(item.key));
      list.appendChild(card);
    }
    col.appendChild(list);
    board.appendChild(col);
  }
}

function escapeHtml(s) {
  const div = document.createElement("div");
  div.textContent = s ?? "";
  return div.innerHTML;
}

async function refreshBoard() {
  try {
    await loadIndex(true);
    renderBoard();
  } catch (e) {
    showBanner(e.message);
  }
}

// ---------- issue modal ----------

const issueModal = document.getElementById("issueModal");

async function openIssueModal(key) {
  currentKey = key;
  document.getElementById("issueKeyLabel").textContent = key;
  document.getElementById("metaCreated").textContent = "Loading...";
  document.getElementById("metaUpdated").textContent = "";
  document.getElementById("historyList").innerHTML = "";
  document.getElementById("commentList").innerHTML = "";
  switchActivityTab("comments");
  issueModal.showModal();
  try {
    const issue = await loadIssue(key);
    fillIssueForm(issue);
  } catch (e) {
    showBanner(e.message);
  }
}

function openNewIssueModal() {
  currentKey = null;
  document.getElementById("issueKeyLabel").textContent = "New issue";
  switchActivityTab("comments");
  fillIssueForm({
    key: null,
    summary: "",
    description: "",
    issuetype: "Task",
    status: "To Do",
    reporter: null,
    assignee: null,
    priority: null,
    labels: [],
    created: null,
    updated: null,
    comments: [],
    history: [],
  });
  issueModal.showModal();
}

function fillIssueForm(issue) {
  document.getElementById("f_summary").value = issue.summary || "";
  document.getElementById("f_type").value = issue.issuetype || "Task";
  const statusSelect = document.getElementById("f_status");
  statusSelect.value = issue.status || "To Do";
  applyStatusColor(statusSelect);
  document.getElementById("f_description").value = issue.description || "";

  document.getElementById("metaCreated").textContent = issue.created
    ? new Date(issue.created).toLocaleString()
    : "Not yet created";
  document.getElementById("metaUpdated").textContent = issue.updated
    ? new Date(issue.updated).toLocaleString()
    : "–";

  const historyList = document.getElementById("historyList");
  historyList.innerHTML = "";
  for (const h of issue.history || []) {
    const li = document.createElement("li");
    li.textContent = `${h.field}: ${h.from} → ${h.to} (${h.author || "unknown"}, ${h.when ? new Date(h.when).toLocaleString() : "?"})`;
    historyList.appendChild(li);
  }
  if (!(issue.history || []).length) {
    historyList.innerHTML = "<li class='muted'>No status changes recorded.</li>";
  }

  const commentList = document.getElementById("commentList");
  commentList.innerHTML = "";
  for (const c of issue.comments || []) {
    const li = document.createElement("li");
    li.innerHTML = `<strong>${escapeHtml(c.author)}</strong> <span class="muted">${new Date(c.created).toLocaleString()}</span><br>${escapeHtml(c.body)}`;
    commentList.appendChild(li);
  }
  if (!(issue.comments || []).length) {
    commentList.innerHTML = "<li class='muted'>No comments yet.</li>";
  }

  issueModal.dataset.loaded = JSON.stringify(issue);
}

async function saveIssueFromForm() {
  const loaded = JSON.parse(issueModal.dataset.loaded || "{}");
  const newStatus = document.getElementById("f_status").value;
  const isNew = !currentKey;

  let key = currentKey;
  if (isNew) {
    const index = await loadIndex();
    key = nextKey(index);
  }

  const issue = {
    ...loaded,
    key,
    summary: document.getElementById("f_summary").value.trim(),
    issuetype: document.getElementById("f_type").value,
    status: newStatus,
    description: document.getElementById("f_description").value,
    created: loaded.created || new Date().toISOString(),
    comments: loaded.comments || [],
    history: loaded.history || [],
  };

  if (!isNew && loaded.status && loaded.status !== newStatus) {
    issue.history.push({
      field: "status",
      from: loaded.status,
      to: newStatus,
      author: "me",
      when: new Date().toISOString(),
    });
  }

  if (!issue.summary) {
    showBanner("Summary is required.");
    return;
  }

  try {
    await saveIssue(issue, { isNew });
    issueModal.close();
    await refreshBoard();
    showBanner(`${isNew ? "Created" : "Saved"} ${key}`, false);
  } catch (e) {
    showBanner(e.message);
  }
}

const STATUS_CLASS = {
  "To Do": "status-todo",
  "In Progress": "status-inprogress",
  Done: "status-done",
};

function applyStatusColor(select) {
  select.classList.remove("status-todo", "status-inprogress", "status-done");
  select.classList.add(STATUS_CLASS[select.value] || "status-todo");
}

function switchActivityTab(tab) {
  for (const btn of document.querySelectorAll(".tab-btn")) {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  }
  document.getElementById("tabpanel-comments").classList.toggle("hidden", tab !== "comments");
  document.getElementById("tabpanel-history").classList.toggle("hidden", tab !== "history");
}

async function addCommentFromForm() {
  if (!currentKey) {
    showBanner("Save the issue before adding comments.");
    return;
  }
  const box = document.getElementById("newComment");
  const body = box.value.trim();
  if (!body) return;
  try {
    const issue = await addComment(currentKey, body);
    fillIssueForm(issue);
    box.value = "";
  } catch (e) {
    showBanner(e.message);
  }
}

// ---------- settings modal ----------

const settingsModal = document.getElementById("settingsModal");

function openSettingsModal() {
  document.getElementById("dataRepoLabel").textContent = `${CFG.owner}/${CFG.dataRepo}`;
  document.getElementById("f_token").value = getToken();
  document.getElementById("tokenStatus").textContent = "";
  settingsModal.showModal();
}

// ---------- wiring ----------

document.getElementById("newIssueBtn").addEventListener("click", openNewIssueModal);
document.getElementById("settingsBtn").addEventListener("click", openSettingsModal);
document.getElementById("closeIssueModal").addEventListener("click", () => issueModal.close());
document.getElementById("cancelIssueBtn").addEventListener("click", () => issueModal.close());
document.getElementById("saveIssueBtn").addEventListener("click", saveIssueFromForm);
document.getElementById("addCommentBtn").addEventListener("click", addCommentFromForm);
document.getElementById("f_status").addEventListener("change", (e) => applyStatusColor(e.target));
for (const btn of document.querySelectorAll(".tab-btn")) {
  btn.addEventListener("click", () => switchActivityTab(btn.dataset.tab));
}
document.getElementById("search").addEventListener("input", renderBoard);
document.getElementById("typeFilter").addEventListener("change", renderBoard);

document.getElementById("closeSettingsModal").addEventListener("click", () => settingsModal.close());
document.getElementById("saveTokenBtn").addEventListener("click", () => {
  setToken(document.getElementById("f_token").value.trim());
  document.getElementById("tokenStatus").textContent = "Saved.";
});
document.getElementById("clearTokenBtn").addEventListener("click", () => {
  clearToken();
  document.getElementById("f_token").value = "";
  document.getElementById("tokenStatus").textContent = "Cleared.";
});
document.getElementById("testTokenBtn").addEventListener("click", async () => {
  setToken(document.getElementById("f_token").value.trim());
  const status = document.getElementById("tokenStatus");
  try {
    const fullName = await testConnection();
    status.textContent = `Connected to ${fullName}.`;
  } catch (e) {
    status.textContent = `Failed: ${e.message}`;
  }
});

refreshBoard();
if (!getToken()) {
  showBanner("No GitHub token set — open Settings to connect to your data repo.");
}
