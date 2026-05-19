import * as jose from 'jose';

interface Env {
  DB: D1Database;
  PRIVATE_KEY: string; // RSA Private Key for skin signing
  PUBLIC_KEY: string;  // RSA Public Key for metadata
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    // --- 1. Metadata / Discovery (For authlib-injector) ---
    if (method === 'GET' && (path === '/' || path === '/yggdrasil')) {
      return Response.json({
        meta: {
          serverName: "MyCustomAuth",
          implementationName: "Cloudflare-Yggdrasil",
          version: "1.0.0"
        },
        skinDomains: [url.hostname],
        signaturePublickey: env.PUBLIC_KEY
      });
    }

    // --- 2. Custom Launcher API (Register/Login) ---
    if (method === 'POST' && path === '/api/register') return handleRegister(req, env);
    if (method === 'POST' && path === '/api/login') return handleLauncherLogin(req, env);

    // --- 3. Yggdrasil Authentication (The Game) ---
    if (method === 'POST' && path.includes('/authenticate')) return handleYggAuthenticate(req, env);
    if (method === 'POST' && path.includes('/refresh')) return handleYggRefresh(req, env);
    if (method === 'POST' && path.includes('/join')) return handleYggJoin(req, env);
    
    // --- 4. Session Validation (The Minecraft Server) ---
    if (method === 'GET' && path.includes('/hasJoined')) return handleYggHasJoined(req, env);
    if (method === 'GET' && path.startsWith('/session/minecraft/profile/')) return handleYggProfile(req, env);

    return new Response("Not Found", { status: 404 });
  }
};

/**
 * UTILS: Password Hashing & Security
 */
async function hashPassword(password: string) {
  const encoder = new TextEncoder();
  const data = encoder.encode(password);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function signData(data: string, privateKeyPem: string) {
  // Logic to sign texture data with RSA-SHA1 (required by MC)
  // For simplicity in this snippet, we return empty. Use 'jose' or 'crypto.subtle' to implement RSA signing.
  return ""; 
}

/**
 * HANDLERS: Custom Launcher API
 */
async function handleRegister(req: Request, env: Env) {
  const { username, password } = await req.json() as any;
  const userId = crypto.randomUUID();
  const profileId = crypto.randomUUID().replace(/-/g, ''); // Minecraft UUIDs are hex
  const passHash = await hashPassword(password);

  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)").bind(userId, username, passHash),
      env.DB.prepare("INSERT INTO profiles (id, user_id, name) VALUES (?, ?, ?)").bind(profileId, userId, username)
    ]);
    return Response.json({ success: true });
  } catch (e) {
    return Response.json({ error: "User exists" }, { status: 400 });
  }
}

async function handleLauncherLogin(req: Request, env: Env) {
  const { username, password } = await req.json() as any;
  const passHash = await hashPassword(password);

  const user: any = await env.DB.prepare("SELECT * FROM users WHERE username = ? AND password_hash = ?").bind(username, passHash).first();
  if (!user) return Response.json({ error: "Invalid credentials" }, { status: 403 });

  const profile: any = await env.DB.prepare("SELECT id FROM profiles WHERE user_id = ?").bind(user.id).first();
  const accessToken = crypto.randomUUID().replace(/-/g, '');

  await env.DB.prepare("INSERT INTO sessions (access_token, user_id, profile_id, expires_at) VALUES (?, ?, ?, ?)")
    .bind(accessToken, user.id, profile.id, Date.now() + 86400000).run();

  return Response.json({ accessToken, profile });
}

/**
 * HANDLERS: Yggdrasil Implementation
 */
async function handleYggAuthenticate(req: Request, env: Env) {
  const body = await req.json() as any;
  // Minecraft sends 'username' and 'password'
  const passHash = await hashPassword(body.password);
  
  const user: any = await env.DB.prepare("SELECT * FROM users WHERE username = ? AND password_hash = ?")
    .bind(body.username, passHash).first();

  if (!user) return Response.json({ error: "ForbiddenOperationException", errorMessage: "Invalid credentials" }, { status: 403 });

  const profile: any = await env.DB.prepare("SELECT id, name FROM profiles WHERE user_id = ?").bind(user.id).first();
  const accessToken = crypto.randomUUID().replace(/-/g, '');

  await env.DB.prepare("INSERT INTO sessions (access_token, user_id, profile_id, expires_at) VALUES (?, ?, ?, ?)")
    .bind(accessToken, user.id, profile.id, Date.now() + 86400000).run();

  return Response.json({
    accessToken,
    clientToken: body.clientToken || crypto.randomUUID(),
    selectedProfile: { id: profile.id, name: profile.name },
    availableProfiles: [{ id: profile.id, name: profile.name }]
  });
}

async function handleYggJoin(req: Request, env: Env) {
  const { accessToken, selectedProfile, serverId } = await req.json() as any;
  
  // Update session with serverId to complete the handshake
  const result = await env.DB.prepare("UPDATE sessions SET server_id = ? WHERE access_token = ? AND profile_id = ?")
    .bind(serverId, accessToken, selectedProfile).run();

  if (result.meta.changes === 0) return new Response(null, { status: 401 });
  return new Response(null, { status: 204 });
}

async function handleYggHasJoined(req: Request, env: Env) {
  const { searchParams } = new URL(req.url);
  const username = searchParams.get('username');
  const serverId = searchParams.get('serverId');

  const session: any = await env.DB.prepare(`
    SELECT p.id, p.name, p.skin_url 
    FROM sessions s 
    JOIN profiles p ON s.profile_id = p.id 
    WHERE p.name = ? AND s.server_id = ?
  `).bind(username, serverId).first();

  if (!session) return new Response(null, { status: 204 }); // MC protocol: Empty response if not found

  // Build the texture property
  const textureData = JSON.stringify({
    timestamp: Date.now(),
    profileId: session.id,
    profileName: session.name,
    textures: { SKIN: { url: session.skin_url || "http://assets.mojang.com/skin/steve.png" } }
  });
  const textureBase64 = btoa(textureData);

  return Response.json({
    id: session.id,
    name: session.name,
    properties: [{
      name: "textures",
      value: textureBase64,
      signature: await signData(textureBase64, env.PRIVATE_KEY)
    }]
  });
}

async function handleYggProfile(req: Request, env: Env) {
  const uuid = req.url.split('/').pop()?.split('?')[0];
  const profile: any = await env.DB.prepare("SELECT * FROM profiles WHERE id = ?").bind(uuid).first();

  if (!profile) return new Response(null, { status: 204 });

  return Response.json({
    id: profile.id,
    name: profile.name,
    properties: [] // Add textures here similar to handleYggHasJoined
  });
}
