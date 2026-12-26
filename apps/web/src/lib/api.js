// Browser cookies must stay same-origin. Vite/Vercel forward /api to Node.
export const API_URL = '/api';
export const ENDPOINTS = {
  login: '/login',
  register: '/register',
  session: '/session',
  logout: '/logout',
  profile: '/profile',
  recommend: '/recommend',
};

export async function request(path, { sessionId, signal, body, method = body ? 'POST' : 'GET', stream } = {}) {
  const base = API_URL.trim().replace(/\/+$/, '');
  const route = path.startsWith('/') ? path : `/${path}`;
  const response = await fetch(base + route, {
    method, signal, cache: 'no-store', credentials: 'same-origin',
    headers: { 'X-Twiggy-Web': '1', ...(sessionId && { 'X-Twiggy-Session': sessionId }), ...(body && { 'Content-Type': 'application/json' }) },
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
export function isApproximateCityCenter({city, lat, lng}) {
  const center = centers[city];
  return !!center && Math.abs(lat - center[0]) < 0.000001 && Math.abs(lng - center[1]) < 0.000001;
}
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

// Cookie sessions are owned by Node. Never store credentials/tokens in browser storage.
export class ApiError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'ApiError'; this.status = status; }
}
export function createAccountApi(baseUrl = API_URL, endpoints = ENDPOINTS, fetcher = (...args) => fetch(...args)) {
  const base = baseUrl.trim().replace(/\/+$/, '');
  async function request(endpoint, { method = 'GET', body, signal } = {}) {
    if (!base) throw new ApiError('Account service is not connected. Set API_URL in the shared api.js to connect your Node service.');
    let response;
    try {
      response = await fetcher(`${base}/${endpoint.replace(/^\/+/, '')}`, {
        method, credentials: 'include', cache: 'no-store', signal,
        headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      throw new ApiError('Could not reach your account service. Check your connection and try again.');
    }
    if (!response.ok) {
      // Do not expose server diagnostics or echo submitted credentials.
      const message = response.status === 401 ? 'Your session has expired or your sign-in details were not accepted.'
        : response.status === 409 ? 'An account with this email already exists. Please sign in.'
          : response.status === 400 || response.status === 422 ? 'Please check your details and try again.'
            : response.status === 429 ? 'Too many attempts. Please try again later.'
              : 'Your account service could not complete this request. Please try again.';
      throw new ApiError(message, response.status);
    }
    if (response.status === 204) return null;
    try { return await response.json(); }
    catch { throw new ApiError('Your account service returned an unexpected response. Check the response mapping in api.js.'); }
  }
  // EDIT HERE if your API returns different fields (for example data.user).
  const readSession = payload => {
    const user = payload?.user;
    return user && typeof user === 'object' && (typeof user.id === 'string' || typeof user.id === 'number')
      ? { user, profile: payload.profile ?? null, needsProfile: payload.needsProfile === true }
      : { user: null, profile: null, needsProfile: false };
  };
  return {
    configured: Boolean(base),
    async session(signal) {
      try { return readSession(await request(endpoints.session, { signal })); }
      catch (error) { if (error.status === 401) return readSession(null); throw error; }
    },
    // A successful POST is not proof of an active session: always verify with Node.
    async login(details) { await request(endpoints.login, { method: 'POST', body: details }); return this.session(); },
    async register(details) { await request(endpoints.register, { method: 'POST', body: details }); return this.session(); },
    logout: () => request(endpoints.logout, { method: 'POST' }),
    async saveProfile(profile) { await request(endpoints.profile, { method: 'PATCH', body: profile }); return this.session(); },
  };
}
export const accountApi = createAccountApi();
// Group invitations are independent of auth and remain in the URL fragment,
// not in server logs, query strings or browser credential storage.
export function groupTokenFromHash(hash = globalThis.location?.hash || '') {
  return /^#?group=([A-Za-z0-9_-]{43})$/.exec(hash)?.[1] || '';
}
export function groupHash() {
  const token=groupTokenFromHash();
  return token ? 'group='+token : undefined;
}
