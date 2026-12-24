import { API_URL, ENDPOINTS } from './api';

export async function recommendFood(data) {
  const base = API_URL.trim().replace(/\/+$/, '');
  if (!base) {
    return { ok: false, error: 'Recommendation service is not connected. Configure API_URL to continue.' };
  }

  try {
    const response = await fetch(`${base}/${ENDPOINTS.recommend.replace(/^\/+/, '')}`, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(data),
    });

    if (!response.ok) {
      const message = response.status === 429
        ? 'Genie is busy. Please wait before trying again.'
        : response.status === 401 || response.status === 403
          ? 'Recommendation service access is not configured. Please contact the app owner.'
          : 'The recommendation service could not complete this request.';
      return { ok: false, error: message };
    }

    const result = await response.json();
    if (typeof result?.text !== 'string' || !result.text.trim()) {
      return { ok: false, error: 'The recommendation service returned an unexpected response.' };
    }

    const text = result.text.trim();
    return { ok: true, text };
  } catch (error) {
    console.error('Recommendation service request failed');
    return { ok: false, error: 'Could not reach the recommendation service. Your request is preserved; please try again.' };
  }
}