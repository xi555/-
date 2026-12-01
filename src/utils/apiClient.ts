export class ApiClientError extends Error {
  status: number;
  code?: string;
  isNetworkOrGatewayError: boolean;

  constructor(
    message: string,
    options: { status?: number; code?: string; isNetworkOrGatewayError?: boolean } = {}
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = options.status ?? 0;
    this.code = options.code;
    this.isNetworkOrGatewayError = Boolean(options.isNetworkOrGatewayError);
  }
}

export async function apiFetchJson<T = Record<string, unknown>>(
  input: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers || {});
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (init.body && !headers.has('Content-Type') && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(input, { ...init, headers });
  } catch {
    throw new ApiClientError('تعذر الاتصال بالخادم حاليًا. تحقق من اتصال الشبكة.', {
      status: 0,
      isNetworkOrGatewayError: true,
    });
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();
  const trimmed = rawText.trim();

  const looksLikeHtml =
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<');

  if (!contentType.includes('application/json') || looksLikeHtml) {
    throw new ApiClientError(
      'استجابة غير متوقعة من الخادم (تعذر الوصول إلى واجهة البيانات JSON).',
      {
        status: res.status || 502,
        isNetworkOrGatewayError: true,
      }
    );
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = trimmed ? (JSON.parse(trimmed) as Record<string, unknown>) : {};
  } catch {
    throw new ApiClientError('تعذر قراءة استجابة الخادم (بيانات JSON غير مكتملة).', {
      status: res.status || 502,
      isNetworkOrGatewayError: true,
    });
  }

  if (!res.ok) {
    const errMsg =
      typeof parsed.error === 'string' && parsed.error.trim()
        ? parsed.error
        : `تعذر إتمام الطلب (رمز الحالة ${res.status})`;
    const isGateway = res.status >= 502 && res.status <= 504;
    throw new ApiClientError(errMsg, {
      status: res.status,
      code: typeof parsed.code === 'string' ? parsed.code : undefined,
      isNetworkOrGatewayError: isGateway,
    });
  }

  return parsed as T;
}
