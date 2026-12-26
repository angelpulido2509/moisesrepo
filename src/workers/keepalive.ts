interface KeepaliveEnv {
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
}

export default {
  async fetch(request: Request, env: KeepaliveEnv): Promise<Response> {
    if (env?.ASSETS?.fetch) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not Found', { status: 404 });
  },

  async scheduled(_controller: unknown, env: KeepaliveEnv): Promise<void> {
    const url = `${env.SUPABASE_URL}/rest/v1/tasa_cambio?select=id&limit=1`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
      },
    });
    if (!res.ok) {
      console.error('Supabase keepalive ping failed:', res.status);
    }
  },
};
