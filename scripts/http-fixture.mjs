export function authenticatedFetch(server) {
  return (url, options = {}) => {
    const headers = new Headers(options.headers);
    headers.set('Cookie', `dd2l_session_${server.address().port}=${server.accessToken}`);
    return globalThis.fetch(url, { ...options, headers });
  };
}
