export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request(env, path, options, fallback) {
  let response;
  try {
    response = await env.fetch(path, options);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError(error.message || fallback, 0, 'network_error');
  }
  let result;
  try {
    result = await response.json();
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError(fallback, response.status, 'invalid_response');
  }
  if (!response.ok) {
    throw new ApiError(result?.error || fallback, response.status, result?.code || 'http_' + response.status);
  }
  return result;
}

export function createApi(env) {
  const api = {
    token: null,
    getJSON(path) {
      return request(env, path, undefined, '本地资料暂时不可用');
    },
    post(path, payload = {}, signal) {
      if (!api.token) return Promise.reject(new ApiError('助手还没连接，请稍后重试', 0, 'not_connected'));
      return request(env, path, {
        method: 'POST', signal,
        headers: {'Content-Type': 'application/json', 'X-Companion-Token': api.token},
        body: JSON.stringify(payload),
      }, '操作失败');
    },
  };
  return api;
}
