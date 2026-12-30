async function loadLobby() {
  const grid = document.getElementById('rooms-grid');
  const titleEl = document.getElementById('lobby-title');
  const subtitleEl = document.getElementById('lobby-subtitle');

  try {
    const res = await fetch('./rooms.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    if (data.title) {
      titleEl.textContent = data.title;
      document.title = data.title;
    }
    if (data.subtitle) {
      subtitleEl.textContent = data.subtitle;
    }

    grid.innerHTML = '';
    for (const room of data.rooms || []) {
      const card = document.createElement('a');
      card.className = 'room-card';
      card.href = room.path;
      card.style.setProperty('--card-accent', room.accent || '#38bdf8');

      const tag = document.createElement('span');
      tag.className = 'room-tag';
      tag.textContent = room.tag || 'ROOM';

      const title = document.createElement('h2');
      title.className = 'room-title';
      title.textContent = room.title;

      const desc = document.createElement('p');
      desc.className = 'room-desc';
      desc.textContent = room.description || '';

      const cta = document.createElement('span');
      cta.className = 'room-cta';
      cta.textContent = 'Enter Room →';

      card.append(tag, title, desc, cta);
      grid.appendChild(card);
    }
  } catch (err) {
    grid.innerHTML = `<div class="error-box">Could not load rooms.json: ${String(err)}</div>`;
  }
}

loadLobby();
