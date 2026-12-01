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

let featureStatusCache = null;

async function loadFeatureStatus(force = false) {
  if (featureStatusCache && !force) return featureStatusCache;
  const { json } = await ghGetFile("data/feature-status.json");
  featureStatusCache = json;
  return featureStatusCache;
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
    category: issue.category,
    updated: issue.updated,
    priority: issue.priority,
    dependsOn: issue.dependsOn || [],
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

const STATUSES = ["To Do", "In Progress", "On Hold", "Done"];
const PRIORITIES = ["Highest", "High", "Medium", "Low", "Lowest"];

const CATEGORIES = [
  "Frontend & Design",
  "Backend",
  "Security & Trust",
  "Legal & Compliance",
  "Product Strategy",
  "Growth & Business",
  "Infra & Tooling",
];

function populateCategorySelects() {
  const filter = document.getElementById("categoryFilter");
  const field = document.getElementById("f_category");
  for (const cat of CATEGORIES) {
    filter.appendChild(new Option(cat, cat));
    field.appendChild(new Option(cat, cat));
  }
}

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
  const category = document.getElementById("categoryFilter").value;
  return (indexCache || []).filter((i) => {
    if (type && i.issuetype !== type) return false;
    if (category && i.category !== category) return false;
    if (q && !(`${i.key} ${i.summary}`.toLowerCase().includes(q))) return false;
    return true;
  });
}

function categorySlug(category) {
  return (category || "").toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");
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
        <div class="card-summary">${escapeHtml(item.summary)}</div>
        ${item.category ? `<div class="category-chip category-${categorySlug(item.category)}">${escapeHtml(item.category)}</div>` : ""}`;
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

// ---------- minimal markdown rendering (headers, bold, code, lists, paragraphs) ----------

function renderInline(text) {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

function renderMarkdown(md) {
  if (!md || !md.trim()) return "<p class='muted'>No description.</p>";
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  let html = "";
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      html += `<h${level}>${renderInline(heading[2])}</h${level}>`;
      i++;
      continue;
    }
    if (/^[*-]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^[*-]\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].replace(/^[*-]\s+/, ""))}</li>`);
        i++;
      }
      html += `<ul>${items.join("")}</ul>`;
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].replace(/^\d+\.\s+/, ""))}</li>`);
        i++;
      }
      html += `<ol>${items.join("")}</ol>`;
      continue;
    }
    const para = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^[*-]\s+/.test(lines[i]) &&
      !/^\d+\.\s+/.test(lines[i])
    ) {
      para.push(lines[i]);
      i++;
    }
    html += `<p>${renderInline(para.join(" "))}</p>`;
  }
  return html;
}

function showDescriptionView() {
  const box = document.getElementById("f_description");
  document.getElementById("descriptionView").innerHTML = renderMarkdown(box.value);
  document.getElementById("descriptionView").classList.remove("hidden");
  box.classList.add("hidden");
}

function showDescriptionEditor() {
  document.getElementById("descriptionView").classList.add("hidden");
  const box = document.getElementById("f_description");
  box.classList.remove("hidden");
  box.focus();
}

async function refreshBoard() {
  try {
    await loadIndex(true);
    renderBoard();
    if (currentView === "map") renderMap();
  } catch (e) {
    showBanner(e.message);
  }
}

// ---------- Build Status tab ----------

const FEATURE_STATE_LABEL = {
  not_started: "Not started",
  mock: "Mock only",
  partial: "Partial",
  real: "Built",
};

function featureStateClass(state) {
  return `feature-state feature-state-${state.replace(/_/g, "-")}`;
}

async function renderFeatureStatus() {
  const el = document.getElementById("featureStatus");
  el.innerHTML = "<p class=\"muted\">Loading…</p>";
  let data;
  try {
    data = await loadFeatureStatus();
  } catch (e) {
    el.innerHTML = `<p class="muted">Could not load feature-status.json: ${escapeHtml(e.message)}</p>`;
    return;
  }
  const features = data.features || [];
  el.innerHTML = "";
  if (data.generatedAt) {
    const gen = document.createElement("p");
    gen.className = "muted";
    gen.textContent = `Generated from the code on ${data.generatedAt}.`;
    el.appendChild(gen);
  }
  if (!features.length) {
    el.appendChild(document.createTextNode("No features recorded yet."));
    return;
  }
  for (const f of features) {
    const row = document.createElement("div");
    row.className = "feature-row";
    const blocked = (f.blockedBy || []).join(", ");
    row.innerHTML = `
      <div class="feature-name">${escapeHtml(f.feature)}</div>
      <div class="${featureStateClass(f.state)}">${FEATURE_STATE_LABEL[f.state] || f.state}</div>
      <div class="feature-evidence">${escapeHtml(f.evidence || "")}</div>
      <div class="feature-blocked">${blocked ? "Blocked by: " + escapeHtml(blocked) : ""}</div>
    `;
    el.appendChild(row);
  }
}

// ---------- Map tab (category swimlanes + dependency lines) ----------

let currentView = "board";
const mapState = {
  cats: new Set(CATEGORIES),
  statuses: new Set(STATUSES),
  prios: new Set(PRIORITIES),
  activeKey: null,
};

function switchView(view) {
  currentView = view;
  for (const btn of document.querySelectorAll(".view-tab")) {
    btn.classList.toggle("active", btn.dataset.view === view);
  }
  document.getElementById("boardView").classList.toggle("hidden", view !== "board");
  document.getElementById("mapView").classList.toggle("hidden", view !== "map");
  document.getElementById("statusView").classList.toggle("hidden", view !== "status");
  if (view === "map") renderMap();
  if (view === "status") renderFeatureStatus();
}

function mapItemVisible(item) {
  return (
    mapState.cats.has(item.category) &&
    mapState.statuses.has(item.status) &&
    mapState.prios.has(item.priority)
  );
}

function renderMapFilters() {
  const el = document.getElementById("mapFilters");
  el.innerHTML = "";
  const groups = [
    [CATEGORIES, mapState.cats],
    [STATUSES, mapState.statuses],
    [PRIORITIES, mapState.prios],
  ];
  for (const [values, set] of groups) {
    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "link-btn chip-toggle";
    allBtn.textContent = "All";
    allBtn.addEventListener("click", () => {
      for (const v of values) set.add(v);
      renderMap();
    });
    el.appendChild(allBtn);

    const noneBtn = document.createElement("button");
    noneBtn.type = "button";
    noneBtn.className = "link-btn chip-toggle";
    noneBtn.textContent = "None";
    noneBtn.addEventListener("click", () => {
      set.clear();
      renderMap();
    });
    el.appendChild(noneBtn);

    for (const v of values) {
      const chip = document.createElement("span");
      chip.className = "chip" + (set.has(v) ? " on" : "");
      chip.textContent = v;
      chip.addEventListener("click", () => {
        set.has(v) ? set.delete(v) : set.add(v);
        renderMap();
      });
      el.appendChild(chip);
    }
  }
}

function renderMapCompletion() {
  const el = document.getElementById("mapCompletion");
  el.innerHTML = "";
  const items = indexCache || [];
  for (const cat of CATEGORIES) {
    const inCat = items.filter((i) => i.category === cat);
    if (!inCat.length) continue;
    const done = inCat.filter((i) => i.status === "Done").length;
    const pct = Math.round((100 * done) / inCat.length);
    const div = document.createElement("div");
    div.className = "completion-item";
    div.innerHTML = `
      <div class="completion-label"><span>${escapeHtml(cat)}</span><span>${pct}%</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>`;
    el.appendChild(div);
  }
}

function renderMapLanes() {
  const lanes = document.getElementById("mapLanes");
  lanes.innerHTML = "";
  const items = indexCache || [];
  for (const cat of CATEGORIES) {
    const lane = document.createElement("div");
    lane.className = "map-lane";
    lane.innerHTML = `<div class="map-lane-title">${escapeHtml(cat)}</div>`;
    const inCat = items.filter((i) => i.category === cat);
    for (const item of inCat) {
      const node = document.createElement("div");
      node.className = "map-node" + (mapItemVisible(item) ? "" : " map-node-hidden");
      node.dataset.key = item.key;
      node.innerHTML = `
        <div class="map-node-key"><span class="map-node-dot ${STATUS_CLASS[item.status] || ""}"></span>${item.key}</div>
        <div class="map-node-summary">${escapeHtml(item.summary)}</div>`;
      node.addEventListener("mouseenter", () => highlightMap(item.key));
      node.addEventListener("mouseleave", () => highlightMap(mapState.activeKey));
      node.addEventListener("click", () => {
        mapState.activeKey = item.key;
        openMapPanel(item.key);
        highlightMap(item.key);
      });
      lane.appendChild(node);
    }
    lanes.appendChild(lane);
  }
}

function mapNeighbors(key) {
  const items = indexCache || [];
  const item = items.find((i) => i.key === key);
  const set = new Set([key]);
  if (!item) return set;
  for (const dep of item.dependsOn || []) set.add(dep);
  for (const other of items) {
    if ((other.dependsOn || []).includes(key)) set.add(other.key);
  }
  return set;
}

function drawMapEdges(relSet) {
  const svg = document.getElementById("mapEdges");
  const wrap = document.querySelector(".map-canvas-wrap");
  const wrapRect = wrap.getBoundingClientRect();
  svg.setAttribute("width", wrap.scrollWidth);
  svg.setAttribute("height", wrap.scrollHeight);
  svg.innerHTML = "";
  const items = indexCache || [];
  for (const item of items) {
    for (const dep of item.dependsOn || []) {
      const a = document.querySelector(`.map-node[data-key="${item.key}"]`);
      const b = document.querySelector(`.map-node[data-key="${dep}"]`);
      if (!a || !b || a.classList.contains("map-node-hidden") || b.classList.contains("map-node-hidden")) continue;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      const x1 = ra.left - wrapRect.left + ra.width / 2;
      const y1 = ra.top - wrapRect.top + ra.height / 2;
      const x2 = rb.left - wrapRect.left + rb.width / 2;
      const y2 = rb.top - wrapRect.top + rb.height / 2;
      const mx = (x1 + x2) / 2;
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`);
      const related = relSet && relSet.has(item.key) && relSet.has(dep);
      path.setAttribute("fill", "none");
      path.setAttribute("class", "map-edge" + (related ? " map-edge-hot" : ""));
      if (relSet && !related) path.setAttribute("opacity", "0.25");
      svg.appendChild(path);
    }
  }
}

function highlightMap(key) {
  const rel = key ? mapNeighbors(key) : null;
  for (const el of document.querySelectorAll(".map-node")) {
    const k = el.dataset.key;
    el.classList.toggle("map-node-hot", !!rel && k === key);
    el.classList.toggle("map-node-dim", !!rel && !rel.has(k));
  }
  drawMapEdges(rel);
}

function openMapPanel(key) {
  const items = indexCache || [];
  const item = items.find((i) => i.key === key);
  const panel = document.getElementById("mapSidePanel");
  if (!item) {
    panel.innerHTML = "<p class='muted'>Ticket not found.</p>";
    return;
  }
  const incoming = items.filter((i) => (i.dependsOn || []).includes(key)).map((i) => i.key);
  const links = [...(item.dependsOn || []), ...incoming];
  panel.innerHTML = `
    <h3>${item.key}</h3>
    <div class="map-panel-meta">
      <span class="status-pill ${STATUS_CLASS[item.status] || ""}">${escapeHtml(item.status)}</span>
      <span class="chip-static">${escapeHtml(item.priority || "No priority")}</span>
      ${item.category ? `<span class="category-chip category-${categorySlug(item.category)}">${escapeHtml(item.category)}</span>` : ""}
    </div>
    <p class="map-panel-summary">${escapeHtml(item.summary)}</p>
    <div>
      <div class="map-panel-links-label">${links.length ? "Connected tickets" : "No connected tickets"}</div>
      <div class="map-panel-links">
        ${links
          .map((k) => {
            const linked = items.find((i) => i.key === k);
            return `<span class="map-panel-link" data-goto="${k}">${k} — ${linked ? escapeHtml(linked.summary) : ""}</span>`;
          })
          .join("")}
      </div>
    </div>
    <button type="button" class="link-btn" id="mapOpenIssueBtn">Open full issue</button>`;
  for (const el of panel.querySelectorAll(".map-panel-link")) {
    el.addEventListener("click", () => {
      mapState.activeKey = el.dataset.goto;
      openMapPanel(el.dataset.goto);
      highlightMap(el.dataset.goto);
    });
  }
  document.getElementById("mapOpenIssueBtn").addEventListener("click", () => openIssueModal(key));
}

function renderMap() {
  renderMapFilters();
  renderMapCompletion();
  renderMapLanes();
  requestAnimationFrame(() => highlightMap(mapState.activeKey));
}

// ---------- issue modal ----------

const issueModal = document.getElementById("issueModal");

async function openIssueModal(key) {
  currentKey = key;
  document.getElementById("issueKeyLabel").textContent = key;
  document.getElementById("metaCreated").textContent = "Loading...";
  document.getElementById("metaUpdated").textContent = "";
  document.getElementById("metaReporter").textContent = "";
  document.getElementById("metaAssignee").textContent = "";
  document.getElementById("labelChips").innerHTML = "";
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
    dependsOn: [],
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
  document.getElementById("f_category").value = issue.category || CATEGORIES[0];
  document.getElementById("f_priority").value = issue.priority || "Medium";
  document.getElementById("f_description").value = issue.description || "";
  showDescriptionView();

  document.getElementById("metaReporter").textContent = issue.reporter || "Unassigned";
  document.getElementById("metaAssignee").textContent = issue.assignee || "Unassigned";

  const labelChips = document.getElementById("labelChips");
  labelChips.innerHTML = (issue.labels || [])
    .map((l) => `<span class="label-chip">${escapeHtml(l)}</span>`)
    .join("") || "<span class='muted'>None</span>";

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
    category: document.getElementById("f_category").value,
    priority: document.getElementById("f_priority").value,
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
  "On Hold": "status-onhold",
  Done: "status-done",
};

function applyStatusColor(select) {
  select.classList.remove("status-todo", "status-inprogress", "status-onhold", "status-done");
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
document.getElementById("categoryFilter").addEventListener("change", renderBoard);
document.getElementById("editDescriptionBtn").addEventListener("click", showDescriptionEditor);
document.getElementById("descriptionView").addEventListener("click", showDescriptionEditor);
document.getElementById("f_description").addEventListener("blur", showDescriptionView);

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

for (const btn of document.querySelectorAll(".view-tab")) {
  btn.addEventListener("click", () => switchView(btn.dataset.view));
}
window.addEventListener("resize", () => {
  if (currentView === "map") highlightMap(mapState.activeKey);
});

populateCategorySelects();
refreshBoard();
if (!getToken()) {
  showBanner("No GitHub token set — open Settings to connect to your data repo.");
}
