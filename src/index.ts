import * as jose from 'jose';

// Types for Minecraft authentication
interface GameProfile {
  id: string;
  name: string;
  properties: Array<{
    name: string;
    value: string;
    signature?: string;
  }>;
}

interface SessionRequest {
  accessToken: string;
  selectedProfile: {
    id: string;
    name: string;
  };
  serverId: string;
}

// In-memory user database (replace with KV in production)
const users: Record<string, { password: string; profile: GameProfile }> = {
  'testuser': {
    password: 'testpass123',
    profile: {
      id: '00000000000000000000000000000001',
      name: 'testuser',
      properties: [
        {
          name: 'textures',
          value: 'eyJ0aW1lc3RhbXAiOjE2MzM2MzAwMDAwMDAsInByb2ZpbGVJZCI6IjAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAxIiwicHJvZmlsZU5hbWUiOiJ0ZXN0dXNlciIsInRleHR1cmVzIjp7IlNLSU4iOnsidXJsIjoiaHR0cHM6Ly90ZXh0dXJlcy5taW5lY3JhZnQubmV0L3RleHR1cmUvZjg0ZTcwNDcxNTk4YjZmZGZiMzUyMzY4ZjlkNWMyYWY4MzM2MjE1NWJkMjg0NzU0Nzk2ZjQ5YTA4MzQ5YTZhYSJ9fX0=',
          signature: ''
        }
      ]
    }
  }
};

// Session storage (replace with KV in production)
const sessions: Record<string, { userId: string; profile: GameProfile; expiresAt: number }> = {};

// Generate a JWT token
async function generateToken(userId: string, expiresIn: number = 3600): Promise<string> {
  const secret = new TextEncoder().encode('your-secret-key-change-in-production');
  const alg = 'HS256';
  
  const jwt = await new jose.SignJWT({
    sub: userId,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + expiresIn
  })
    .setProtectedHeader({ alg })
    .sign(secret);
  
  return jwt;
}

// Verify JWT token
async function verifyToken(token: string): Promise<any> {
  const secret = new TextEncoder().encode('your-secret-key-change-in-production');
  try {
    const verified = await jose.jwtVerify(token, secret);
    return verified.payload;
  } catch (e) {
    return null;
  }
}

// Simple router function
function routeRequest(method: string, path: string): string {
  // POST endpoints
  if (method === 'POST') {
    if (path === '/auth/login') return 'POST_AUTH_LOGIN';
    if (path === '/session/minecraft/join') return 'POST_SESSION_JOIN';
  }
  
  // GET endpoints
  if (method === 'GET') {
    if (path === '/session/minecraft/hasJoined') return 'GET_SESSION_HAS_JOINED';
    if (path.startsWith('/profiles/minecraft/')) return 'GET_PROFILE';
    if (path === '/publickeys') return 'GET_PUBLICKEYS';
    if (path === '/health') return 'GET_HEALTH';
    if (path.startsWith('/user/profiles/') && path.endsWith('/names')) return 'GET_USER_NAMES';
  }
  
  return 'NOT_FOUND';
}

// Authentication endpoint - login
async function handleAuthLogin(req: Request): Promise<Response> {
  try {
    let body;
    try {
      body = await req.json();
    } catch (e) {
      console.error('Failed to parse JSON:', e);
      return new Response(JSON.stringify({
        error: 'InvalidJsonException',
        errorMessage: 'Invalid JSON in request body'
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const username = body.username;
    const password = body.password;

    if (!username || !password) {
      return new Response(JSON.stringify({
        error: 'InvalidArgumentException',
        errorMessage: 'username and password are required'
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const user = users[username];
    if (!user || user.password !== password) {
      return new Response(JSON.stringify({
        error: 'ForbiddenOperationException',
        errorMessage: 'Invalid credentials'
      }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const accessToken = await generateToken(username);
    const clientToken = crypto.randomUUID();

    return new Response(JSON.stringify({
      accessToken,
      clientToken,
      selectedProfile: {
        id: user.profile.id,
        name: user.profile.name
      },
      user: {
        id: user.profile.id,
        properties: [
          {
            name: 'preferredLanguage',
            value: 'en'
          }
        ]
      }
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error) {
    console.error('Auth login error:', error);
    return new Response(JSON.stringify({
      error: 'InternalServerError',
      errorMessage: 'An error occurred during authentication'
    }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

// Session endpoint - join server
async function handleSessionJoin(req: Request): Promise<Response> {
  try {
    const body = await req.json() as SessionRequest;
    const { accessToken, selectedProfile, serverId } = body;

    // Verify access token
    const payload = await verifyToken(accessToken);
    if (!payload || payload.sub !== selectedProfile.name) {
      return new Response(JSON.stringify({
        error: 'ForbiddenOperationException',
        errorMessage: 'Invalid token'
      }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // Create session
    sessions[serverId] = {
      userId: selectedProfile.name,
      profile: selectedProfile,
      expiresAt: Date.now() + 3600000 // 1 hour
    };

    return new Response('', {
      status: 204,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error) {
    return new Response(JSON.stringify({
      error: 'InternalServerError',
      errorMessage: 'An error occurred'
    }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

// Session endpoint - check session validity
async function handleSessionHasJoined(req: Request): Promise<Response> {
  try {
    const url = new URL(req.url);
    const username = url.searchParams.get('username');
    const serverId = url.searchParams.get('serverId');

    if (!username || !serverId) {
      return new Response(JSON.stringify({
        error: 'InvalidArgumentException',
        errorMessage: 'username and serverId are required'
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const session = sessions[serverId];
    if (!session || session.userId !== username || session.expiresAt < Date.now()) {
      return new Response(JSON.stringify({
        error: 'ForbiddenOperationException',
        errorMessage: 'Session not found or expired'
      }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // Return user profile
    const user = users[username];
    if (!user) {
      return new Response(JSON.stringify({
        error: 'ResourceNotFoundException',
        errorMessage: 'User not found'
      }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    return new Response(JSON.stringify({
      id: user.profile.id,
      name: user.profile.name,
      properties: user.profile.properties
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error) {
    return new Response(JSON.stringify({
      error: 'InternalServerError',
      errorMessage: 'An error occurred'
    }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

// Get profile endpoint
async function handleGetProfile(req: Request): Promise<Response> {
  try {
    const username = req.url.split('/').pop()?.split('?')[0] || '';
    const user = users[username];

    if (!user) {
      return new Response(JSON.stringify({
        error: 'ResourceNotFoundException',
        errorMessage: `User not found: ${username}`
      }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    return new Response(JSON.stringify({
      id: user.profile.id,
      name: user.profile.name,
      properties: user.profile.properties
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error) {
    return new Response(JSON.stringify({
      error: 'InternalServerError',
      errorMessage: 'An error occurred'
    }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

// Public keys endpoint
async function handlePublicKeys(): Promise<Response> {
  return new Response(JSON.stringify({
    profileserver: 'test-public-key',
    api: 'test-public-key'
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}

// Health check
async function handleHealth(): Promise<Response> {
  return new Response(JSON.stringify({
    status: 'ok',
    timestamp: new Date().toISOString()
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}

// Get user names endpoint
async function handleGetUserNames(): Promise<Response> {
  return new Response(JSON.stringify([]), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}

// 404 handler
async function handle404(): Promise<Response> {
  return new Response(JSON.stringify({
    error: 'NotFound',
    errorMessage: 'Endpoint not found'
  }), {
    status: 404,
    headers: { 'Content-Type': 'application/json' }
  });
}

// Main fetch handler
export default {
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const method = req.method;
    const path = url.pathname;
    
    const route = routeRequest(method, path);
    
    try {
      switch (route) {
        case 'POST_AUTH_LOGIN':
          return await handleAuthLogin(req);
        case 'POST_SESSION_JOIN':
          return await handleSessionJoin(req);
        case 'GET_SESSION_HAS_JOINED':
          return await handleSessionHasJoined(req);
        case 'GET_PROFILE':
          return await handleGetProfile(req);
        case 'GET_PUBLICKEYS':
          return await handlePublicKeys();
        case 'GET_HEALTH':
          return await handleHealth();
        case 'GET_USER_NAMES':
          return await handleGetUserNames();
        default:
          return await handle404();
      }
    } catch (error) {
      console.error('Error handling request:', error);
      return new Response(JSON.stringify({
        error: 'InternalServerError',
        errorMessage: 'An unexpected error occurred'
      }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  }
};
