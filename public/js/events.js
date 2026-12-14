(() => {
  const $ = (selector, root=document) => root.querySelector(selector);
  const grid = $('#eventGrid'), summary = $('#eventSummary'), form = $('#eventForm');
  let events = [], currentUser = null;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const api = async (url, options={}) => {
    const response = await fetch(url, {credentials:'same-origin', ...options});
    const type = response.headers.get('content-type') || '';
    const data = type.includes('application/json') ? await response.json() : {};
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
  };
  function toast(message) {
    const node = $('#eventsToast'); node.textContent = message; node.classList.add('show');
    window.clearTimeout(toast.timer); toast.timer = window.setTimeout(() => node.classList.remove('show'), 2800);
  }
  function isStaff() { return !!currentUser && ['admin','moderator'].includes(currentUser.role); }
  function dateValue(value) { const d = new Date(value); return Number.isNaN(d.getTime()) ? null : d; }
  function formatDate(value) {
    const d = dateValue(value); return d ? new Intl.DateTimeFormat(undefined,{weekday:'short',year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(d) : 'Date to be announced';
  }
  function render() {
    const query = $('#eventSearch').value.trim().toLowerCase();
    const filter = $('#eventFilter').value;
    const now = Date.now();
    const visible = events.filter(ev => {
      const date = dateValue(ev.event_date), future = date && date.getTime() >= now;
      const matchesFilter = filter === 'all' || (filter === 'past' ? !future : !!future);
      const haystack = `${ev.title} ${ev.description} ${ev.location} ${ev.organizer}`.toLowerCase();
      return matchesFilter && haystack.includes(query);
    });
    summary.textContent = `${visible.length} ${visible.length === 1 ? 'event' : 'events'} shown · ${events.length} total`;
    if (!visible.length) {
      grid.innerHTML = `<div class="event-empty">${events.length ? 'No events match your search or filter.' : 'No events have been published yet. Check back for village announcements.'}</div>`;
      return;
    }
    grid.innerHTML = visible.map(ev => {
      const date = dateValue(ev.event_date), past = !date || date.getTime() < now;
      const poster = ev.image_path ? `<img class="event-poster" src="${esc(ev.image_path)}" alt="Poster for ${esc(ev.title)}" loading="lazy">` : '<div class="event-poster-placeholder" aria-hidden="true">✦</div>';
      return `<article class="event-item">${poster}<div class="event-item-content"><span class="event-date-label">${past ? 'PAST EVENT' : 'UPCOMING EVENT'} · ${esc(formatDate(ev.event_date))}</span><h3>${esc(ev.title)}</h3><p class="event-description">${esc(ev.description)}</p><p class="event-meta">⌖ ${esc(ev.location || 'Location to be announced')}</p><p class="event-organizer">Organised by ${esc(ev.organizer || 'VillageConnect member')}</p>${isStaff() ? `<div class="event-item-actions"><button class="delete-event" type="button" data-delete-event="${Number(ev.id)}">Delete event</button></div>` : ''}</div></article>`;
    }).join('');
    grid.querySelectorAll('[data-delete-event]').forEach(button => button.addEventListener('click', async () => {
      const id = Number(button.dataset.deleteEvent);
      if (!Number.isInteger(id) || !window.confirm('Delete this event? This cannot be undone.')) return;
      try { await api(`/api/events/${id}`, {method:'DELETE'}); toast('Event deleted.'); await loadEvents(); }
      catch (error) { toast(error.message); }
    }));
  }
  async function loadEvents() {
    grid.innerHTML = '<div class="panel empty">Loading events…</div>';
    try { const data = await api('/api/events'); events = Array.isArray(data.events) ? data.events : []; render(); }
    catch (error) { grid.innerHTML = `<div class="event-empty">Could not load events: ${esc(error.message)}</div>`; summary.textContent = 'Events unavailable'; }
  }
  async function init() {
    try {
      const data = await api('/api/me'); currentUser = data.user || null;
    } catch { currentUser = null; }
    const staff = isStaff();
    $('#staffEventPanel').classList.toggle('hidden', !staff);
    $('#accountLabel').textContent = currentUser ? `Signed in: ${currentUser.name}` : '';
    $('#accountLink').textContent = currentUser ? 'My profile' : 'Login / Join';
    $('#accountLink').href = currentUser ? '/profile.html' : '/?login=1';
    await loadEvents();
  }
  $('#eventSearch').addEventListener('input', render);
  $('#eventFilter').addEventListener('change', render);
  $('#refreshEvents').addEventListener('click', loadEvents);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!isStaff()) { toast('Only moderators and admins can publish events.'); return; }
    const button = form.querySelector('button[type="submit"]'); button.disabled = true; button.textContent = 'Publishing…';
    try {
      await api('/api/events', {method:'POST', body:new FormData(form)});
      form.reset(); $('#eventFilter').value = 'upcoming'; $('#eventSearch').value = '';
      toast('Event published successfully.'); await loadEvents();
    } catch (error) { toast(error.message); }
    finally { button.disabled = false; button.textContent = '＋ Publish event'; }
  });
  init();
})();
