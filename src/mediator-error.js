export async function parseMediatorError(error) {
  const response = error?.context;
  if (typeof response?.text === 'function') {
    let text;
    try {
      text = (await response.text()).trim();
    } catch (readError) {
      console.warn('Odpoveď mediátora sa nepodarilo prečítať.', readError);
    }
    if (text) {
      let payload;
      try {
        payload = JSON.parse(text);
      } catch {
        return { message: text, retryAfter: 0 };
      }
      if (typeof payload === 'string') return { message: payload, retryAfter: 0 };
      if (payload && typeof payload === 'object') {
        const retryAfter =
          typeof payload.retry_after === 'number' && payload.retry_after > 0
            ? Math.ceil(payload.retry_after)
            : Number(response.headers?.get?.('Retry-After')) || 0;
        for (const candidate of [payload.error, payload.message, payload.error_description, payload.error?.message]) {
          if (typeof candidate === 'string' && candidate.trim()) {
            return { message: candidate, retryAfter };
          }
        }
        return { message: text, retryAfter };
      }
      return { message: text, retryAfter: 0 };
    }
    if (response.status) {
      const retryAfter = Number(response.headers?.get?.('Retry-After')) || 0;
      return { message: `${error.message} (HTTP ${response.status})`, retryAfter };
    }
  }
  return { message: error?.message || 'Operáciu sa nepodarilo dokončiť.', retryAfter: 0 };
}

export async function mediatorErrorMessage(error) {
  const { message } = await parseMediatorError(error);
  return message;
}
