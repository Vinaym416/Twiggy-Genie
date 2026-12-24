export async function request(path, { token, signal, body, method = body ? 'POST' : 'GET', stream } = {}) {
  const response = await fetch('/api' + path, {
    method, signal, cache: 'no-store',
    headers: { ...(token && { Authorization: 'Bearer ' + token }), ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error = new Error(data.error?.message || 'Request failed (' + response.status + ')');
    error.status = response.status;
    throw error;
  }
  if (stream) return response;
  return response.status === 204 ? null : response.json();
}

export async function readEvents(response, protocol, handle) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', data = [];
  function line(value) {
    if (protocol === 'ndjson') {
      if (value.trim()) handle(JSON.parse(value));
    } else if (value.startsWith('data:')) {
      data.push(value.slice(5).trimStart());
    } else if (!value && data.length) {
      handle(JSON.parse(data.join('\n')));
      data = [];
    }
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const part of lines) line(part.replace(/\r$/, ''));
      if (done) break;
    }
    if (buffer) line(buffer);
  } finally { reader.releaseLock(); }
}

const centers = { Bengaluru: [12.9716, 77.5946], Mumbai: [19.076, 72.8777], Delhi: [28.6139, 77.209], Hyderabad: [17.385, 78.4867], Chennai: [13.0827, 80.2707], Pune: [18.5204, 73.8567] };
export function profileBody({ city, diet, address, budget, allergens, approximateCityCenter, latitude, longitude }) {
  const [lat, lng] = approximateCityCenter ? centers[city] : [latitude, longitude];
  return { city, diet, address, budget, allergens, lat, lng };
}
export function basket(dto) {
  return {
    ...dto, items: dto.items.map(i => ({ ...i, lineTotal: i.line_total, restaurant: dto.restaurant?.name })),
    eta: dto.eta_minutes == null ? 'Unavailable' : dto.eta_minutes + ' min',
    warnings: dto.warnings?.map(w => w.message || w)
  };
}
export function orderView(o) {
  return {
    ...o, id: o.order_id, title: o.restaurant?.name || o.restaurant_name, date: new Date(o.placed_at).toLocaleString(),
    placedAt: o.placed_at, canCancel: o.cancelable, summary: o.item_count + ' items',
    events: (o.timeline || []).filter(e=>e.completed !== false).map(e => ({ ...e, label: e.status, time: new Date(e.at).toLocaleTimeString() }))
  };
}
