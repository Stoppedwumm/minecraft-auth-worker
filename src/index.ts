// worker.ts
import * as jose from 'jose';

export interface Env {
  DB: D1Database;
  SECRET: string; // Set this in Cloudflare secrets
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    // Discovery Endpoint for authlib-injector
    if (method === 'GET' && (path === '/' || path === '/yggdrasil')) {
      return Response.json({
        meta: { serverName: "CustomAuth", implementationName: "D1-Ygg", version: "1.0.0" },
        skinDomains: [url.hostname],
        signaturePublickey: "-----BEGIN PUBLIC KEY-----\n...YOUR_RSA_PUBLIC_KEY...\n-----END PUBLIC KEY-----"
      });
    }

    // Custom API for Launcher
    if (method === 'POST' && path === '/api/register') return handleRegister(req, env);
    if (method === 'POST' && path === '/api/login') return handleLauncherLogin(req, env);
    if (method === 'POST' && path === '/api/validate') return handleValidate(req, env);

    // Yggdrasil Protocol Endpoints
    if (path.includes('/authenticate')) return handleAuthenticate(req, env);
    if (path.includes('/join')) return handleJoin(req, env);
    if (path.includes('/hasJoined')) return handleHasJoined(req, env);
    if (path.startsWith('/session/minecraft/profile/')) return handleProfile(req, env);

    return new Response("Not Found", { status: 404 });
  }
};

async function hashPassword(pass: string) {
  const msgUint8 = new TextEncoder().encode(pass);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgUint8);
  return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function handleRegister(req: Request, env: Env) {
  const { username, password } = await req.json() as any;
  const userId = crypto.randomUUID();
  const profileId = crypto.randomUUID().replace(/-/g, '');
  const passHash = await hashPassword(password);
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)").bind(userId, username, passHash),
      env.DB.prepare("INSERT INTO profiles (id, user_id, name) VALUES (?, ?, ?)").bind(profileId, userId, username)
    ]);
    return Response.json({ success: true });
  } catch (e) { return Response.json({ error: "User already exists" }, { status: 400 }); }
}

async function handleLauncherLogin(req: Request, env: Env) {
  const { username, password } = await req.json() as any;
  const passHash = await hashPassword(password);
  const user: any = await env.DB.prepare("SELECT * FROM users WHERE username = ? AND password_hash = ?").bind(username, passHash).first();
  if (!user) return Response.json({ error: "Invalid credentials" }, { status: 403 });
  
  const profile: any = await env.DB.prepare("SELECT id, name FROM profiles WHERE user_id = ?").bind(user.id).first();
  const accessToken = crypto.randomUUID().replace(/-/g, '');
  await env.DB.prepare("INSERT INTO sessions (access_token, user_id, profile_id, expires_at) VALUES (?, ?, ?, ?)").bind(accessToken, user.id, profile.id, Date.now() + 604800000).run();
  
  return Response.json({ accessToken, profile: { id: profile.id, name: profile.name } });
}

async function handleValidate(req: Request, env: Env) {
  const { accessToken } = await req.json() as any;
  const session = await env.DB.prepare("SELECT profile_id FROM sessions WHERE access_token = ? AND expires_at > ?").bind(accessToken, Date.now()).first();
  return session ? new Response(null, { status: 204 }) : Response.json({ error: "Invalid Token" }, { status: 403 });
}

async function handleJoin(req: Request, env: Env) {
  const { accessToken, selectedProfile, serverId } = await req.json() as any;
  await env.DB.prepare("UPDATE sessions SET server_id = ? WHERE access_token = ? AND profile_id = ?").bind(serverId, accessToken, selectedProfile).run();
  return new Response(null, { status: 204 });
}

async function handleHasJoined(req: Request, env: Env) {
  const { searchParams } = new URL(req.url);
  const user = searchParams.get('username');
  const sid = searchParams.get('serverId');
  const profile: any = await env.DB.prepare("SELECT p.id, p.name FROM profiles p JOIN sessions s ON p.id = s.profile_id WHERE p.name = ? AND s.server_id = ?").bind(user, sid).first();
  if (!profile) return new Response(null, { status: 204 });
  return Response.json({ id: profile.id, name: profile.name, properties: [] });
}

// Fallback for profile lookups
async function handleProfile(req: Request, env: Env) {
  const uuid = req.url.split('/').pop()?.split('?')[0];
  const profile: any = await env.DB.prepare("SELECT id, name FROM profiles WHERE id = ?").bind(uuid).first();
  return profile ? Response.json({ id: profile.id, name: profile.name, properties: [] }) : new Response(null, { status: 204 });
}

async function handleAuthenticate(req: Request, env: Env) {
    const { username, password } = await req.json() as any;
    // Yggdrasil standard auth
    const passHash = await hashPassword(password);
    const user: any = await env.DB.prepare("SELECT * FROM users WHERE username = ? AND password_hash = ?").bind(username, passHash).first();
    if (!user) return Response.json({ error: "ForbiddenOperationException" }, { status: 403 });
    const profile: any = await env.DB.prepare("SELECT id, name FROM profiles WHERE user_id = ?").bind(user.id).first();
    const token = crypto.randomUUID().replace(/-/g, '');
    return Response.json({ accessToken: token, selectedProfile: profile });
}
