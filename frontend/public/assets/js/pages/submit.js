import { esc } from '../core/helpers.js';
import { topbar, footer } from '../components/topbar.js';
import { wireNav, navigate } from '../core/router.js';
import { state, canSubmit, upsertSubmission, setUsage } from '../core/state.js';
import { API } from '../core/api.js';
import { toast } from '../core/toast.js';

const root = () => document.getElementById('app');
const MAX_UPLOAD = 4 * 1024 * 1024;
const MAX_TEXT = 25000;

export async function renderSubmit({ draft = '', selectedMode = 'full', upload = { file: null, text: '', revision: 0 } } = {}) {
  if (!canSubmit()) {
    renderPaywall();
    return;
  }

  const r = root();
  const remaining = remainingLabel();

  r.innerHTML = `
  ${topbar('submit')}
  <main class="nb-wrap nb-submit">
    <div class="nb-crumbs"><a data-nav="home" href="/">home</a><span class="sep">/</span><span>new assignment</span></div>
    <div class="nb-sh" style="margin-top:24px"><h2>New <em>assignment</em></h2></div>

    <form id="submit-form" class="nb-submit-grid">
      <div>
        <div class="nb-card flat">
          <h3>Assignment instructions</h3>
          <p>Paste the full assignment prompt, question, or task description below.</p>
          <textarea class="nb-input-area" id="assignment-text" placeholder="e.g. Write a 1500-word essay on the causes of the French Revolution. Include at least 3 primary sources…" maxlength="25000">${esc(draft)}</textarea>
        </div>

        <div class="nb-card flat nb-upload-card">
          <h3>Or upload a file</h3>
          <input type="file" class="nb-upload-input" id="file-input" accept=".pdf,.docx,.txt" tabindex="-1" aria-hidden="true">
          <label class="nb-upload-zone" id="upload-zone" for="file-input">
            <span class="ic" aria-hidden="true">📎</span>
            <span class="nb-upload-title">Drop file here or click to browse</span>
            <span class="nb-upload-hint">PDF · DOCX · TXT · max 4 MB</span>
          </label>
          <div id="file-chip"></div>
        </div>
      </div>

      <aside>
        <div class="nb-sidebar-card">
          <h4>Output mode</h4>
          <fieldset class="nb-mode-picker">
            <legend class="sr-only">Choose output mode</legend>
            <label class="nb-mode-opt">
              <input type="radio" name="mode" value="full" ${selectedMode === 'full' ? 'checked' : ''}>
              <span class="t"><b>Full Assignment</b><em>Formatted essay, report, or structured submission with headers and citations.</em></span>
            </label>
            <label class="nb-mode-opt">
              <input type="radio" name="mode" value="direct" ${selectedMode === 'direct' ? 'checked' : ''}>
              <span class="t"><b>Direct Answer</b><em>Concise solution only — no filler, no essay structure.</em></span>
            </label>
          </fieldset>

          <div class="nb-submit-actions">
            <button class="nb-btn primary" type="submit" id="submit-btn">generate →</button>
          </div>
          <p class="muted" style="margin-top:12px;font-family:var(--mono);font-size:11px">${remaining}</p>
        </div>
      </aside>
    </form>
  </main>
  ${footer()}`;

  wireNav(r);
  const form = r.querySelector('#submit-form');
  const owner = state.user?.id;
  setupUpload(upload, () => form?.isConnected && owner === state.user?.id);
  setupForm(form, owner, upload);
}

function remainingLabel() {
  if (state.plan === 'pro') return 'Unlimited on your plan';
  const left = Math.max(0, state.usageLimit - state.usageCount);
  return `${left} free submission${left === 1 ? '' : 's'} remaining this month`;
}

function setupUpload(upload, stillCurrent) {
  const zone = document.getElementById('upload-zone');
  const input = document.getElementById('file-input');
  const chip = document.getElementById('file-chip');

  zone?.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('dragover'); });
  zone?.addEventListener('dragleave', () => zone.classList.remove('dragover'));
  zone?.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('dragover');
    if (e.dataTransfer?.files?.[0]) handleFile(e.dataTransfer.files[0]);
  });
  input?.addEventListener('change', () => { if (input.files?.[0]) handleFile(input.files[0]); });

  function showChip(file) {
    chip.innerHTML = `<div class="nb-file-chip"><span class="name">${esc(file.name)}</span><button type="button" id="remove-file">remove</button></div>`;
    chip.querySelector('#remove-file')?.addEventListener('click', () => {
      upload.revision++;
      upload.file = null;
      upload.text = '';
      upload.loading = false;
      chip.innerHTML = '';
      input.value = '';
    });
  }
  if (upload.file) showChip(upload.file);

  async function handleFile(file) {
    if (!/\.(pdf|docx|txt)$/i.test(file.name)) {
      toast('Choose a PDF, DOCX, or TXT file.', 'err');
      return;
    }
    if (file.size > MAX_UPLOAD) { toast('File too large (4 MB maximum).', 'err'); return; }
    const rev = ++upload.revision;
    upload.file = file;
    upload.text = '';
    upload.loading = true;
    showChip(file);
    try {
      const res = await API.parseFile(file);
      if (!stillCurrent() || rev !== upload.revision) return;
      upload.text = res.text || '';
      toast('File parsed.', 'ok');
    } catch (err) {
      if (!stillCurrent() || rev !== upload.revision) return;
      upload.file = null;
      chip.innerHTML = '';
      input.value = '';
      toast(err.message || 'Failed to parse file', 'err');
    } finally {
      if (rev === upload.revision) upload.loading = false;
    }
  }
}

function setupForm(form, owner, upload) {
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (owner !== state.user?.id) return;
    if (upload.loading) { toast('Wait for the file to finish loading.', 'err'); return; }
    const text = form.querySelector('#assignment-text')?.value?.trim();
    const mode = form.querySelector('[name="mode"]:checked')?.value || 'full';
    const combined = [text, upload.text].filter(Boolean).join('\n\n---\n\n');
    if (!combined || combined.length > MAX_TEXT) {
      toast('Enter or upload 1–25,000 characters of assignment text.', 'err');
      return;
    }

    renderProcessing(mode);
    const screen = document.querySelector('.nb-processing');
    const stillCurrent = () => screen?.isConnected && owner === state.user?.id;
    try {
      const res = await API.generate({ text: combined, mode, fileName: upload.file?.name });
      if (!stillCurrent()) return;
      if (res.usage) setUsage(res.usage);
      if (res.submission) upsertSubmission(res.submission);
      navigate('result', { id: res.submission.id });
    } catch (err) {
      if (!stillCurrent()) return;
      toast(err.message || 'Generation failed', 'err');
      renderSubmit({ draft: text, selectedMode: mode, upload });
    }
  });
}

function renderProcessing(mode) {
  const r = root();
  r.innerHTML = `
  ${topbar('submit')}
  <main class="nb-wrap nb-submit">
    <div class="nb-card flat">
      <div class="nb-processing">
        <div class="spinner" aria-hidden="true"></div>
        <h3>Processing your assignment</h3>
        <p>Parsing instructions, classifying task type, and generating your ${mode === 'direct' ? 'answer' : 'assignment'}…</p>
      </div>
    </div>
  </main>`;
}

function renderPaywall() {
  const r = root();
  r.innerHTML = `
  ${topbar('submit')}
  <main class="nb-wrap nb-submit">
    <div class="nb-empty">
      <h4>Free tier limit reached</h4>
      <p>You’ve used all ${state.usageLimit} submissions for this month. Your limit resets at the start of next month (UTC).</p>
      <button class="nb-btn primary" data-nav="history" type="button">open history →</button>
    </div>
  </main>
  ${footer()}`;
  wireNav(r);
}
