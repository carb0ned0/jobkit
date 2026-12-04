// Your data: where it lives (this browser, or the data folder when JobKit runs on your computer), the
// inbox and exports folders, other devices (pairing), backup and restore, files for the desktop version,
// and deleting everything.
import * as state from "../state.js";
import { html, raw, setMain, on, toast, icon, withBusy, when } from "../ui/dom.js";
import { card, pageHead, notice, download, iconTitle, badge, empty, openModal } from "../ui/components.js";
import { importFiles } from "./home.js";
import * as ai from "../ai/providers.js";

const bytes = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

export async function viewData() {
  const counts = { jobs: Object.keys(state.jobsDb().jobs).length, apps: Object.keys(state.apps()).length, courses: Object.keys(state.get("courses") || {}).length };
  const last = state.get("meta")?.last_backup, mode = state.storageMode(), server = state.hasServer() && !state.isDemo();
  let store = null, inbox = null, dev = null;
  if (server) [store, inbox, dev] = await Promise.all([state.serverCall("GET", "/api/store").catch(() => null), state.serverCall("GET", "/api/store/inbox").catch(() => null), state.serverCall("GET", "/api/devices").catch(() => null)]);
  const sync = state.sync;
  const whereCard = card(iconTitle("db", "Where your data lives", "you"), server ? html`
      <div class="connect-grid three">
        <button class="connect-card ${mode === "folder" ? "on" : ""}" data-act="mode" data-m="folder" aria-pressed="${String(!!(mode === "folder"))}"><span class="ic" data-area="you">${icon("db")}</span><span class="t"><strong>A folder on this computer</strong>${mode === "folder" ? badge("in use", "good") : ""}<span class="small">Plain files you can see, copy and back up. Works offline in the browser too. Recommended.</span></span></button>
        <button class="connect-card ${mode === "browser" ? "on" : ""}" data-act="mode" data-m="browser" aria-pressed="${String(!!(mode === "browser"))}"><span class="ic" data-area="you">${icon("layers")}</span><span class="t"><strong>This browser only</strong>${mode === "browser" ? badge("in use", "good") : ""}<span class="small">Like the website. Nothing is written to the folder.</span></span></button>
      </div>
      ${mode === "folder" && store ? html`<p class="mt"><strong>Folder:</strong> <span class="mono small">${store.folder}</span></p>
        <p class="small ${sync.error ? "fail" : "faint"}">${sync.error || `Saved to the folder${sync.lastSync ? ` · last write ${new Date(sync.lastSync).toLocaleTimeString()}` : ""}${sync.pending ? ` · ${sync.pending} waiting` : ""}. ${store.items.length} kinds of data, ${bytes(store.items.reduce((a, i) => a + (i.bytes || 0), 0))}.`}</p>
        <div class="row"><button class="small" data-act="open" data-sub="">${icon("db")} Open the folder</button><button class="small ghost" data-act="open" data-sub="inbox">Open the inbox</button><button class="small ghost" data-act="open" data-sub="exports">Open exports</button></div>` : ""}`
    : html`<p>${state.isDemo() ? "The demo keeps its data in this browser, apart from your own." : "Everything is saved in this browser on this computer. Nothing is uploaded."}</p>
      ${state.isDemo() ? "" : notice(html`To keep your data as files in a folder, and use it from your phone, run JobKit on your computer: <code>python3 -m jobkit serve</code>, then open <code>http://127.0.0.1:8765/web/</code> and load a backup there.`, "", "info")}`);
  const inboxCard = server && mode === "folder" ? card(iconTitle("file", "Inbox and exports", "you"), html`<p class="faint small">Copy a backup (or files from the desktop version) into the <strong>inbox</strong> folder, then import it here. <strong>Export</strong> writes a backup into the exports folder.</p>
      ${inbox?.files?.length ? html`<ul class="list">${inbox.files.map((f) => html`<li class="spread"><span><span class="mono small">${f.name}</span> <span class="faint small">${bytes(f.bytes)} · ${new Date(f.modified * 1000).toLocaleString()}</span></span><button class="small" data-act="import" data-name="${f.name}">Import</button></li>`)}</ul>` : empty("The inbox is empty", "Copy a backup file into it, then press Refresh.")}
      <div class="row mt"><button class="small" data-act="refresh">${icon("refresh")} Refresh</button><button class="small primary" data-act="export">Export a backup to the folder</button></div>`) : "";
  const devCard = server ? card(iconTitle("plug", "Your other devices", "you"), dev?.share ? html`${notice(html`<strong>Sharing is on.</strong> Devices on your network can open JobKit after pairing. Use it only on networks you trust, or through Tailscale (a private network between your own devices).`, "warn", "warn")}
      ${dev.this_computer ? html`<div class="row"><button class="primary" data-act="code">${icon("plus")} Make a pairing code</button><span class="faint small">Then open <span class="mono">/pair</span> on the other device and type it.</span></div><div id="code-out" class="mt"></div>
        <h3>Paired devices</h3>${dev.devices.length ? html`<ul class="list">${dev.devices.map((d) => html`<li class="spread"><span><strong>${d.name}</strong> <span class="faint small">paired ${new Date(d.created * 1000).toLocaleDateString()} · last seen ${new Date(d.last * 1000).toLocaleString()} · until ${new Date(d.expires * 1000).toLocaleDateString()}</span></span><button class="small ghost danger" data-act="unpair" data-id="${d.id}">Sign out</button></li>`)}</ul>` : html`<p class="faint">None yet.</p>`}` : html`<p>This device is paired. Manage devices from the computer running JobKit.</p>`}`
    : html`<p>Use JobKit from your phone or another computer, with the same data. It stays off until you choose it.</p>
      <ol class="steps-list"><li>Stop JobKit and start it with <code>python3 -m jobkit serve --share</code>. It prints this computer's network address.</li><li>Come back here and press <strong>Make a pairing code</strong>.</li><li>On the phone (same Wi-Fi, or Tailscale), open the address, type the code, then use the browser's <strong>Add to home screen</strong>.</li></ol>
      ${notice("Anyone on the same network can reach the pairing page, but only a fresh code (10 minutes, one use) lets a device in. Do not share on public Wi-Fi.", "", "info")}`) : "";
  setMain(html`${pageHead("Your data", server ? "Your data is yours: files on this computer, a backup whenever you want, and other devices only if you allow them." : "Everything is saved in this browser on this computer. Nothing is uploaded.")}
    ${state.isMemoryOnly() ? notice("This browser does not allow saving (a private window?). Your work is lost when you close the tab. Download a backup before you leave.", "bad") : ""}
    ${whereCard}${inboxCard}${devCard}
    <div class="grid-2">
      ${card(iconTitle("shelf", "Backup", "you"), html`<p>One file with your master CV, settings, jobs, resumes, notes, courses, learning progress and the AI's notes. AI and job-source keys are never put in it.</p>
        <p class="faint small">${counts.jobs} jobs · ${counts.apps} resumes · ${counts.courses} courses · last backup: ${last ? new Date(last).toLocaleDateString() : "never"}</p>
        <div class="row"><button class="primary" data-act="backup">Download backup</button><label class="btn">Load a backup<input type="file" id="restore-file" accept=".json"></label></div>`)}
      ${card(iconTitle("file", "Files for the desktop version", "you"), html`<p class="faint small">Bring in or download <span class="mono">master_cv.yaml</span>, <span class="mono">job_preferences.yaml</span>, <span class="mono">learning.yaml</span> and <span class="mono">jobs.json</span>.</p>
        <label class="btn small">Choose files<input type="file" id="import-files" multiple accept=".yaml,.yml,.json"></label>
        <div class="row mt"><button class="small" data-act="dl" data-k="profile">master_cv.yaml</button><button class="small" data-act="dl" data-k="prefs">job_preferences.yaml</button><button class="small" data-act="dl" data-k="learning">learning.yaml</button><button class="small" data-act="dl" data-k="jobs">jobs.json</button></div>`)}
    </div>
    ${card(iconTitle("warn", "Start again", "you"), html`<p>Delete everything this app saved${mode === "folder" ? " in this browser and in the data folder" : " in this browser"}. Download a backup first.</p><button class="danger" data-act="reset">Delete all my data</button>`)}`);
  document.getElementById("main").onchange = async (e) => {
    try {
      if (e.target.id === "restore-file") { if (!confirm("Replace everything here with this backup?")) return; await state.restore(JSON.parse(await e.target.files[0].text())); toast("Backup loaded"); viewData(); }
      if (e.target.id === "import-files") { toast(await importFiles([...e.target.files])); viewData(); }
    } catch (error) { toast(error.message, "bad"); }
  };
  on({
    mode: async (el) => {
      const m = el.dataset.m;
      if (m === mode) return;
      if (m === "folder") {
        openModal("Keep your data in a folder?", html`<p>JobKit will write every change to <span class="mono small">${store?.folder || "data/"}</span> next to the app, as plain JSON files. On start, the newer copy of each kind of data wins. Keys are kept in a separate file that is never exported.</p>
          ${notice("Anyone who can open that folder on this computer can read your data. AI tools in the terminal read it only through `python3 -m jobkit data`, which follows What the AI may see.", "warn")}`,
        async () => { state.setStorageMode("folder"); location.reload(); }, "Use the folder");
      } else if (confirm("Keep your data only in this browser? The folder keeps its last copy, but new changes stay here.")) { state.setStorageMode("browser"); location.reload(); }
    },
    open: async (el) => { await state.serverCall("POST", "/api/store/open", { sub: el.dataset.sub }).catch((e) => toast(e.message, "bad")); },
    refresh: () => viewData(),
    import: async (el) => {
      const f = await state.serverCall("POST", "/api/store/inbox/read", { name: el.dataset.name });
      let obj; try { obj = JSON.parse(f.text); } catch { return toast("That file is not a JobKit backup (not JSON). For YAML files use “Choose files”.", "bad"); }
      if (!confirm(`Replace your data with “${f.name}”? Your current data is kept as an earlier version in the folder.`)) return;
      await state.restore(obj); toast("Imported"); viewData();
    },
    export: async (el) => { const r = await withBusy(el, () => state.serverCall("POST", "/api/store/export", { data: state.backup() }), "Exporting…"); await state.set("meta", { ...(state.get("meta") || {}), last_backup: new Date().toISOString() }); toast(`Exported: ${r.name}`); viewData(); },
    code: async () => {
      const c = await state.serverCall("POST", "/api/devices/code");
      document.getElementById("code-out").innerHTML = String(html`<div class="kpi"><span class="v mono">${c.code.slice(0, 3)} ${c.code.slice(3)}</span><span class="l">Pairing code</span><span class="s">Valid for ${c.minutes} minutes, one use. Type it on the other device at /pair.</span></div>`);
    },
    unpair: async (el) => { if (!confirm("Sign this device out? It will need a new code to come back.")) return; await state.serverCall("DELETE", `/api/devices/${el.dataset.id}`); toast("Signed out"); viewData(); },
    backup: async () => { download(`jobkit-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(state.backup(), null, 1), "application/json"); await state.set("meta", { ...(state.get("meta") || {}), last_backup: new Date().toISOString() }); toast("Backup downloaded"); viewData(); },
    dl: (el) => {
      const k = el.dataset.k;
      if (k === "profile" || k === "prefs") { const doc = state.get(k); if (!doc) return toast("Nothing saved yet.", "bad"); download(k === "profile" ? "master_cv.yaml" : "job_preferences.yaml", doc.raw || state.dumpYaml(doc.data)); }
      if (k === "learning") download("learning.yaml", state.dumpYaml(state.learning()));
      if (k === "jobs") download("jobs.json", JSON.stringify(state.jobsDb(), null, 1), "application/json");
    },
    reset: async () => {
      if (!confirm(`Delete all your JobKit data${mode === "folder" ? " here and in the data folder" : " in this browser"}? This cannot be undone.`)) return;
      if (!confirm("Really delete? Did you download a backup?")) return;
      await state.clearAll({ folder: mode === "folder" }); toast("Deleted"); location.hash = "#/setup";
    },
  });
}
export { raw, when, ai };
