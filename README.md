# Minecraft Authentication Server - Cloudflare Workers

A custom Minecraft authentication server implemented as a Cloudflare Worker. This provides an alternative to Microsoft's official authentication service.

## Features

- User authentication with JWT tokens
- Session management for game servers
- Profile and texture information endpoints
- Compatible with custom Minecraft launchers and servers

## Setup

### Prerequisites

- Node.js 18+ and npm/yarn
- Wrangler CLI (`npm install -g wrangler`)
- Cloudflare account

### Installation

```bash
cd minecraft-auth-worker
npm install
```

### Configuration

1. Update the `secret-key` in `src/index.ts` with your own secret:
   ```typescript
   const secret = new TextEncoder().encode('your-secret-key-change-in-production');
   ```

2. Configure `wrangler.toml` with your Cloudflare account credentials:
   ```bash
   wrangler login
   ```

3. (Optional) Set up KV namespace for persistent storage:
   ```bash
   wrangler kv:namespace create "AUTH_CACHE"
   ```

### Development

Run locally:
```bash
npm run dev
```

This starts a development server on `http://localhost:8787`

### Deployment

Deploy to Cloudflare:
```bash
npm run deploy
```

## API Endpoints

### Authentication

**POST** `/auth/login`
```json
{
  "username": "testuser",
  "password": "testpass123"
}
```

Response:
```json
{
  "accessToken": "token",
  "clientToken": "uuid",
  "selectedProfile": {
    "id": "00000000000000000000000000000001",
    "name": "testuser"
  }
}
```

### Session Management

**POST** `/session/minecraft/join`
```json
{
  "accessToken": "token",
  "selectedProfile": {
    "id": "uuid",
    "name": "username"
  },
  "serverId": "server-id"
}
```

**GET** `/session/minecraft/hasJoined?username=testuser&serverId=server-id`

Returns user profile if session is valid.

### Profile Information

**GET** `/profiles/minecraft/:username`

Returns user profile with textures.

## Java Client Configuration

To use this custom authentication server with the Java client, set system properties:

```bash
java -Dminecraft.api.session.host=https://your-worker.com \
     -Dminecraft.api.services.host=https://your-worker.com \
     -jar your-app.jar
```

Or programmatically in your Java code:
```java
System.setProperty("minecraft.api.session.host", "https://your-worker.com");
System.setProperty("minecraft.api.services.host", "https://your-worker.com");
```

## Test User

Default test credentials:
- Username: `testuser`
- Password: `testpass123`

**Important**: Change these in production!

## Architecture

- **auth/login**: Handles user authentication and token generation
- **session/minecraft/join**: Registers a user session with the server
- **session/minecraft/hasJoined**: Validates session when user joins a server
- **profiles/minecraft**: Returns user profile with skin/cape textures

## Security Considerations

⚠️ **This is a demonstration/example implementation**

For production use:
1. Use strong, randomly generated secrets
2. Implement proper password hashing (bcrypt, argon2)
3. Add rate limiting
4. Use HTTPS/TLS only
5. Implement proper session expiration and invalidation
6. Store user data securely (use Cloudflare KV or external database)
7. Add authentication/authorization for admin endpoints
8. Implement CORS properly
9. Add request validation and sanitization
10. Consider using OAuth2 or similar for better security

## License

MIT
