import http from 'node:http';

/** A pretend Google that vouches for whoever a test says is signing in. */
export async function startGoogle() {
  const waiting = new Map();
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    const asked = new URLSearchParams(body);
    const claims = waiting.get(asked.get('code'));
    waiting.delete(asked.get('code'));
    const right = claims && asked.get('client_secret') === 'test-secret' && asked.get('code_verifier') && asked.get('redirect_uri') === claims.redirect;
    res.writeHead(right ? 200 : 400, { 'content-type': 'application/json' });
    res.end(JSON.stringify(right ? { id_token: `x.${Buffer.from(JSON.stringify(claims.token)).toString('base64url')}.x` } : { error: 'invalid_grant' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => server.close(),
    /** Returns the code Google would send the browser back with. */
    approve(claims, query) {
      const code = `code-${Math.random().toString(36).slice(2)}`;
      const token = { iss: 'https://accounts.google.com', aud: query.get('client_id'), nonce: query.get('nonce'), exp: Date.now() / 1000 + 3600, email_verified: true, ...claims };
      waiting.set(code, { token, redirect: query.get('redirect_uri') });
      return code;
    },
  };
}
