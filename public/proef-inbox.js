// F2b proef (spike): drive.file + Google Picker -> one new file in the chosen folder. Separate from the app:
// its own token (not stored with Vault's), never reads or changes existing notes.
'use strict';
const CLIENT_ID = '998109822582-0d8r91l6vnasl8uo56bk3gicj29f19gu.apps.googleusercontent.com';
const APP_ID = '998109822582';
const API_KEY = ''; // browser key, restricted to this site and the Picker API
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const $ = (id) => document.getElementById(id);
const t0 = Date.now();
const log = (m) => { $('log').textContent += `${((Date.now() - t0) / 1000).toFixed(1)}s ${m}\n`; };
let token = null;
let folderId = localStorage.getItem('proef.inbox') || '';
let folderName = localStorage.getItem('proef.inboxName') || '';
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
log(`start · ${standalone ? 'geïnstalleerde app' : 'browser'} · ${navigator.userAgent.match(/(iPhone|iPad|Macintosh|Android)/)?.[0] ?? 'ander toestel'}`);
if (!API_KEY) $('keymiss').hidden = false;
const showFolder = () => { $('folder').textContent = folderId ? `gekozen: ${folderName || folderId}` : ''; };
showFolder();

function loadScript(src) {
  return new Promise((ok, fail) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => fail(new Error('laden mislukt: ' + src)); document.head.append(s); });
}
const gisReady = loadScript('https://accounts.google.com/gsi/client').then(() => log('Google-login geladen')).catch((e) => log('FOUT ' + e.message));
const pickerReady = loadScript('https://apis.google.com/js/api.js')
  .then(() => new Promise((ok) => gapi.load('picker', ok))).then(() => log('Picker geladen')).catch((e) => log('FOUT ' + e.message));

async function api(path, init = {}) {
  const r = await fetch('https://www.googleapis.com' + path, { ...init, headers: { Authorization: 'Bearer ' + token, ...(init.headers || {}) } });
  const body = await r.text();
  let json = null; try { json = JSON.parse(body); } catch { /* not json */ }
  return { status: r.status, json, body };
}

$('login').onclick = async () => {
  await gisReady;
  if (typeof google === 'undefined' || !google.accounts) { log('FOUT Google-login niet beschikbaar'); return; }
  google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID, scope: SCOPE, prompt: '',
    callback: (r) => {
      if (r.error) { log('FOUT inloggen: ' + r.error); return; }
      token = r.access_token;
      log('ingelogd · rechten: ' + (r.scope || '?').split(' ').map((s) => s.replace('https://www.googleapis.com/auth/', '')).join(', '));
      $('pick').disabled = !API_KEY; $('create').disabled = !folderId; $('check').disabled = !folderId;
    },
    error_callback: (e) => log('FOUT inlogvenster: ' + (e.type || e)),
  }).requestAccessToken();
};

$('pick').onclick = async () => {
  await pickerReady;
  const view = new google.picker.DocsView(google.picker.ViewId.FOLDERS)
    .setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes('application/vnd.google-apps.folder');
  new google.picker.PickerBuilder()
    .setOAuthToken(token).setDeveloperKey(API_KEY).setAppId(APP_ID).setOrigin(location.origin)
    .addView(view).setTitle('Kies de map _Inbox in Life OS')
    .setCallback((d) => {
      if (d.action === google.picker.Action.PICKED) {
        const f = d.docs[0];
        folderId = f.id; folderName = f.name;
        localStorage.setItem('proef.inbox', folderId); localStorage.setItem('proef.inboxName', folderName);
        log(`map gekozen: ${f.name}${f.name === '_Inbox' ? '' : ' (let op: niet _Inbox)'}`);
        showFolder(); $('create').disabled = false; $('check').disabled = false;
      } else if (d.action === google.picker.Action.CANCEL) log('kiezen geannuleerd');
    })
    .build().setVisible(true);
};

$('create').onclick = async () => {
  const now = new Date(), p = (n) => String(n).padStart(2, '0');
  const name = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}.${p(now.getMinutes())} Vault proef.md`;
  const meta = { name, parents: [folderId], mimeType: 'text/markdown' };
  const text = `# Vault proef\n\nTestbestand van de proef "snel vastleggen" (${now.toISOString()}). Mag weg.\n`;
  const b = 'vaultproef' + Math.random().toString(36).slice(2);
  const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: text/markdown; charset=UTF-8\r\n\r\n${text}\r\n--${b}--`;
  const r = await api('/upload/drive/v3/files?uploadType=multipart&fields=id,name,parents', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body });
  if (r.status === 200) log(`GELUKT: "${r.json.name}" gemaakt in ${folderName || 'de gekozen map'}`);
  else log(`MISLUKT (${r.status}): ${r.json?.error?.message ?? r.body.slice(0, 200)}`);
};

$('check').onclick = async () => {
  const f = await api(`/drive/v3/files/${encodeURIComponent(folderId)}?fields=name,capabilities(canAddChildren,canEdit,canDelete)`);
  log(f.status === 200 ? `gekozen map: ${JSON.stringify(f.json.capabilities)}` : `gekozen map: geen toegang (${f.status})`);
  const root = await api('/drive/v3/files/root?fields=name,capabilities(canAddChildren)');
  log(root.status === 200 ? `Mijn Drive zelf: ${JSON.stringify(root.json.capabilities)}` : `Mijn Drive zelf: geen toegang (${root.status}) — goed, alleen de gekozen map`);
  const l = await api(`/drive/v3/files?q=${encodeURIComponent(`'${folderId}' in parents and trashed=false`)}&fields=files(name)&pageSize=50`);
  log(l.status === 200 ? `zichtbaar in de map voor deze rechten: ${l.json.files.length} bestand(en)` : `lijst: ${l.status}`);
};

$('copy').onclick = () => navigator.clipboard.writeText($('log').textContent).then(() => log('log gekopieerd'), () => log('kopiëren lukte niet'));
