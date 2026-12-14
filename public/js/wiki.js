const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
let currentUser = null;
let articles = [];
let activeCategory = 'all';
let editingArticleId = null;
let authMode = 'login';

function escapeHTML(value = '') {
  return String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}
function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.add('show');
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => node.classList.remove('show'), 2800);
}
async function api(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', ...options });
  const type = response.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await response.json() : {};
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
function formatDate(value) {
  if (!value) return 'Date unavailable';
  const parsed = new Date(value.includes?.('T') ? value : `${value.replace(' ', 'T')}Z`);
  return Number.isNaN(parsed.getTime()) ? escapeHTML(value) : parsed.toLocaleDateString(undefined, { day:'numeric', month:'short', year:'numeric' });
}
function updateAccountUI() {
  $('#authButton').textContent = currentUser ? `${currentUser.name} · Account` : 'Login / Join';
  $('#authButton').onclick = () => currentUser ? (window.location.href = '/profile.html') : openAuth('login');
  $('#profileLink').classList.toggle('hidden', !currentUser);
  $('#contributeTop').textContent = currentUser ? '＋ Contribute knowledge' : 'Login to contribute';
  $('#contributeSide').textContent = currentUser ? 'Write an article' : 'Login to contribute';
}
function openAuth(mode = 'login') {
  authMode = mode;
  $('#authModal').classList.remove('hidden');
  setAuthMode(mode);
}
function setAuthMode(mode) {
  authMode = mode;
  $$('[data-auth]').forEach(button => button.classList.toggle('active', button.dataset.auth === mode));
  $('#nameField').classList.toggle('hidden', mode !== 'register');
  $('#usernameField').classList.toggle('hidden', mode !== 'register');
  $('#nameField input').required = mode === 'register';
  $('#usernameField input').required = mode === 'register';
  $('#identifierLabel').textContent = mode === 'register' ? 'Email address' : 'Email or username';
  const identifier = $('#authForm [name="identifier"]');
  identifier.type = mode === 'register' ? 'email' : 'text';
  identifier.placeholder = mode === 'register' ? 'you@example.com' : 'Email or username';
  $('#authTitle').textContent = mode === 'register' ? 'Create your community account' : 'Welcome back';
}
async function loadAccount() {
  try {
    const result = await api('/api/me');
    currentUser = result.user || null;
  } catch { currentUser = null; }
  updateAccountUI();
}
async function loadWiki() {
  $('#wikiList').innerHTML = '<div class="panel empty">Loading articles…</div>';
  try {
    const result = await api('/api/wiki');
    articles = Array.isArray(result.articles) ? result.articles : [];
    $('#wikiTotal').textContent = articles.length;
    renderArticles();
  } catch (error) {
    $('#wikiList').innerHTML = `<div class="panel empty">${escapeHTML(error.message)}</div>`;
    $('#articleCount').textContent = 'Unable to load articles';
  }
}
function filteredArticles() {
  const query = $('#wikiSearch').value.trim().toLowerCase();
  return articles.filter(article => {
    const categoryMatch = activeCategory === 'all' || article.category.toLowerCase() === activeCategory.toLowerCase();
    const searchText = `${article.title} ${article.category} ${article.content} ${article.author}`.toLowerCase();
    return categoryMatch && (!query || searchText.includes(query));
  });
}
function renderArticles() {
  const visible = filteredArticles();
  $('#articleCount').textContent = `${visible.length} ${visible.length === 1 ? 'article' : 'articles'}`;
  $('#wikiEmpty').classList.toggle('hidden', visible.length !== 0);
  $('#wikiList').innerHTML = visible.map(article => {
    const snippet = article.content.length > 230 ? `${article.content.slice(0, 230)}…` : article.content;
    return `<article class="wiki-article-card">
      <div class="wiki-card-top"><span class="wiki-category">${escapeHTML(article.category || 'General')}</span><span class="wiki-card-date">${formatDate(article.updated_at)}</span></div>
      <h3>${escapeHTML(article.title)}</h3><p>${escapeHTML(snippet)}</p>
      <div class="wiki-card-footer"><span class="wiki-author">By ${escapeHTML(article.author || 'Community')}</span>
        <div class="wiki-card-actions"><button type="button" data-action="revisions" data-id="${Number(article.id)}">History</button><button type="button" data-action="read" data-id="${Number(article.id)}">Read →</button>${currentUser ? `<button type="button" data-action="edit" data-id="${Number(article.id)}">Edit</button>` : ''}</div>
      </div></article>`;
  }).join('');
}
function openEditor(article = null) {
  if (!currentUser) { openAuth('login'); toast('Please sign in to contribute.'); return; }
  editingArticleId = article ? Number(article.id) : null;
  const form = $('#wikiForm');
  form.reset();
  if (article) {
    form.elements.title.value = article.title;
    form.elements.category.value = article.category || 'General';
    form.elements.content.value = article.content;
  }
  $('#editorTitle').textContent = article ? 'Edit village article' : 'Write a village article';
  $('#publishButton').textContent = article ? 'Save changes' : 'Publish article';
  $('#editorSection').classList.remove('hidden');
  $('#editorSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function closeEditor() {
  $('#editorSection').classList.add('hidden');
  $('#wikiForm').reset();
  editingArticleId = null;
}
function openModal(id, html) {
  $(`#${id}Body`).innerHTML = html;
  $(`#${id}`).classList.remove('hidden');
}
function closeModal(id) { $(`#${id}`).classList.add('hidden'); }
async function showArticle(id) {
  const article = articles.find(item => Number(item.id) === Number(id));
  if (!article) return;
  openModal('articleModal', `<span class="wiki-category article-detail-category">${escapeHTML(article.category || 'General')}</span><h2 class="article-detail-title" id="articleModalTitle">${escapeHTML(article.title)}</h2><div class="article-detail-meta">Contributed by ${escapeHTML(article.author || 'Community')} · Updated ${formatDate(article.updated_at)}</div><div class="article-detail-content">${escapeHTML(article.content)}</div><div class="wiki-form-actions"><button class="button button-outline" type="button" data-modal-revisions="${Number(article.id)}">View revision history</button>${currentUser ? `<button class="button button-primary" type="button" data-modal-edit="${Number(article.id)}">Edit article</button>` : ''}</div>`);
}
async function showRevisions(id) {
  try {
    const result = await api(`/api/wiki/${Number(id)}/revisions`);
    const revisions = result.revisions || [];
    const html = `<span class="eyebrow">ARTICLE CHANGE LOG</span><h2 class="revision-heading">Revision history</h2><p class="muted">Saved versions are listed newest first. This view shows the recorded title and contributor.</p>${revisions.length ? `<div class="revision-list">${revisions.map(revision => `<div class="revision-item"><b>${escapeHTML(revision.title)}</b><span>${escapeHTML(revision.name || 'Community')} · ${formatDate(revision.created_at)}</span></div>`).join('')}</div>` : '<div class="empty">No saved revisions found.</div>'}`;
    openModal('articleModal', html);
  } catch (error) { toast(error.message); }
}
$('#wikiList').addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const id = Number(button.dataset.id);
  const article = articles.find(item => Number(item.id) === id);
  if (!article) return;
  if (button.dataset.action === 'read') await showArticle(id);
  if (button.dataset.action === 'revisions') await showRevisions(id);
  if (button.dataset.action === 'edit') openEditor(article);
});
$('#wikiSearch').addEventListener('input', renderArticles);
$('#categoryFilters').addEventListener('click', event => {
  const button = event.target.closest('[data-category]');
  if (!button) return;
  activeCategory = button.dataset.category;
  $$('.category-chip').forEach(chip => chip.classList.toggle('active', chip === button));
  renderArticles();
});
$('#refreshWiki').addEventListener('click', loadWiki);
$('#contributeTop').addEventListener('click', () => openEditor());
$('#contributeSide').addEventListener('click', () => openEditor());
$('#closeEditor').addEventListener('click', closeEditor);
$('#cancelEditor').addEventListener('click', closeEditor);
$('#wikiForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (!currentUser) { openAuth('login'); return; }
  const payload = Object.fromEntries(new FormData(event.currentTarget));
  const button = $('#publishButton');
  button.disabled = true;
  try {
    if (editingArticleId) {
      await api(`/api/wiki/${editingArticleId}`, { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({title:payload.title, content:payload.content}) });
      toast('Article updated. A revision was saved.');
    } else {
      await api('/api/wiki', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) });
      toast('Article published successfully.');
    }
    closeEditor();
    await loadWiki();
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
});
$('#articleModal').addEventListener('click', async event => {
  if (event.target === $('#articleModal') || event.target.closest('[data-close-modal="articleModal"]')) closeModal('articleModal');
  const revisionButton = event.target.closest('[data-modal-revisions]');
  if (revisionButton) await showRevisions(revisionButton.dataset.modalRevisions);
  const editButton = event.target.closest('[data-modal-edit]');
  if (editButton) {
    const article = articles.find(item => Number(item.id) === Number(editButton.dataset.modalEdit));
    closeModal('articleModal');
    if (article) openEditor(article);
  }
});
$('#closeAuth').addEventListener('click', () => $('#authModal').classList.add('hidden'));
$('#authModal').addEventListener('click', event => { if (event.target === $('#authModal')) $('#authModal').classList.add('hidden'); });
$$('[data-auth]').forEach(button => button.addEventListener('click', () => setAuthMode(button.dataset.auth)));
$('#authButton').addEventListener('click', () => { if (!currentUser) openAuth('login'); });
$('#authForm').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(event.currentTarget.reset();));
  const payload = authMode === 'login' ? { identifier:values.identifier, password:values.password } : { name:values.name, username:values.username, email:values.identifier, password:values.password };
  try {
    const result = await api(`/api/auth/${authMode}`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) });
    currentUser = result.user;
    $('#authModal').classList.add('hidden');
    event.currentTarget.reset();
    updateAccountUI();
    renderArticles();
    toast('Welcome to VillageConnect!');
  } catch (error) { toast(error.message); }
});

(async function init() {
  await loadAccount();
  await loadWiki();
})();
