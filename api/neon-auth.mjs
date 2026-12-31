// Forwards the sign-in requests of the app to Neon Auth, under the app's own address so that
// browsers keep the session cookie. A rewrite in vercel.json cannot do it alone: Vercel then adds
// an X-Forwarded-Host header, which Neon Auth refuses.

const AUTH =
  'https://ep-weathered-butterfly-bh6jl7aj.neonauth.c-10.eu-central-1.aws.neon.tech/neondb/auth/';
/** Only what the app uses. */
const PATHS = ['sign-in/email', 'sign-up/email', 'sign-out', 'get-session'];
const TO_AUTH = ['content-type', 'cookie', 'origin', 'user-agent', 'x-forwarded-for'];
const TO_APP = ['content-type', 'set-auth-jwt', 'retry-after'];

async function forward(request) {
  const path = new URL(request.url, 'https://app').searchParams.get('path');
  if (!PATHS.includes(path)) return new Response(null, { status: 404 });

  let answer;
  try {
    answer = await fetch(AUTH + path, {
      method: request.method,
      headers: pick(request.headers, TO_AUTH),
      body: request.method === 'POST' ? await request.text() : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return Response.json({ code: 'AUTH_UNREACHABLE' }, { status: 502 });
  }
  const headers = pick(answer.headers, TO_APP);
  headers.set('cache-control', 'no-store');
  for (const cookie of answer.headers.getSetCookie()) headers.append('set-cookie', cookie);
  return new Response(await answer.text(), { status: answer.status, headers });
}

function pick(headers, names) {
  const picked = new Headers();
  for (const name of names) {
    const value = headers.get(name);
    if (value !== null) picked.set(name, value);
  }
  return picked;
}

export { forward as GET, forward as POST };
