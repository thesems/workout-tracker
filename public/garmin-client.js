const base = 'https://personal.connectapi.garmin.com';
const tokenPath = '/personalapitoken-service/personal-api/personal-api-key/token';

function upstreamError(status) {
  if (status === 401 || status === 403) return new Error('Garmin rejected this key. Check it in Settings.');
  if (status === 429) return new Error('Garmin rate limit reached. Wait a few minutes before syncing again.');
  return new Error('Garmin is unavailable. Try again later.');
}

// An instance belongs to exactly one user key. Access tokens stay in memory;
// token exchange, expiry, filters and pagination are exclusively client logic.
export function createGarminClient(apiKey, transport, now = () => Date.now()) {
  let token = '', expires = 0;
  async function call(path, method, authorization, accept = 'application/json') {
    try {
      return await transport({ url: base + path, method, headers: { Authorization: authorization, Accept: accept } });
    } catch (error) {
      if (error.message === 'Relay returned 503') throw new Error('This server has not enabled external API connections.');
      if (error.message === 'Relay returned 403') throw new Error('This server has not enabled connections to Garmin.');
      throw new Error('Could not reach Garmin through encrypted sync. Check your connection and relay settings.');
    }
  }
  async function accessToken() {
    if (token && expires - now() > 3600000) return token;
    const response = await call(tokenPath, 'POST', 'ApiKey ' + apiKey, '*/*');
    if (response.status < 200 || response.status >= 300) throw upstreamError(response.status);
    try {
      const value = response.body.trim(), part = value.split('.')[1];
      const claims = JSON.parse(atob(part.replaceAll('-', '+').replaceAll('_', '/')));
      if (!Number.isFinite(claims.exp) || claims.exp * 1000 <= now()) throw new Error();
      token = value; expires = claims.exp * 1000;
      return token;
    } catch { throw new Error('Garmin returned an invalid access token.'); }
  }
  return {
    async activities(start = 0, fullHistory = false) {
      if (!Number.isSafeInteger(start) || start < 0 || start % 100) throw new Error('Invalid Garmin activity page.');
      const query = new URLSearchParams({ start: String(start), limit: '100' });
      if (!fullHistory) query.set('startDate', new Date(now() - 30 * 86400000).toISOString().slice(0, 10));
      const path = '/activitylist-service/activities/search/activities?' + query;
      let response = await call(path, 'GET', 'Bearer ' + await accessToken());
      if (response.status === 401) {
        token = ''; expires = 0;
        response = await call(path, 'GET', 'Bearer ' + await accessToken());
      }
      if (response.status < 200 || response.status >= 300) throw upstreamError(response.status);
      let activities;
      try { activities = JSON.parse(response.body); } catch { throw new Error('Garmin returned an invalid activity list.'); }
      if (!Array.isArray(activities) || activities.length > 100) throw new Error('Garmin returned an invalid activity list.');
      return { activities, syncedAt: new Date(now()).toISOString(), nextStart: activities.length === 100 ? start + 100 : null };
    },
  };
}
