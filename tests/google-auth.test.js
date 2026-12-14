import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerCommunityRoutes } from '../backend/community.js';

test('Google OAuth creates a verified session and blocks guest access', async () => {
  const keys = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI', 'AUTH_SESSION_SECRET', 'FRONTEND_URL'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: 'test-client',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    GOOGLE_REDIRECT_URI: 'http://localhost:3001/api/community/auth/google/callback',
    AUTH_SESSION_SECRET: 'a'.repeat(32),
    FRONTEND_URL: 'http://localhost:5173'
  });
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'arcaneforge-auth-test-'));
  const app = express();
  app.use(express.json());
  let challenge;
  const ctx = {
    getPool: () => null,
    isDbReady: () => false,
    dataDir: directory,
    loadSourceDeck: async () => ({
      id: 'deck', format: 'modern',
      entries: [{ card: { id: 'card', name: 'Card' }, quantity: 1, zone: 'mainboard' }]
    }),
    buildValidation: () => ({}),
    buildAnalytics: () => ({}),
    buildArenaExport: () => '',
    googleFetch: async (url, options) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        assert.equal(createHash('sha256').update(options.body.get('code_verifier')).digest('base64url'), challenge);
        assert.equal(options.body.get('client_secret'), 'test-secret');
        return Response.json({ access_token: options.body.get('code') });
      }
      assert.equal(url, 'https://openidconnect.googleapis.com/v1/userinfo');
      return Response.json({ sub: options.headers.Authorization.slice(7), name: 'Google Account Name' });
    }
  };
  registerCommunityRoutes(app, ctx);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/community`;
  try {
    const guestToken = 'a'.repeat(64);
    const guestHash = createHash('sha256').update(guestToken).digest('hex');
    await fs.writeFile(path.join(directory, 'community.json'), JSON.stringify({
      profiles: [{ id: 'guest', displayName: 'Old guest', tokenHash: guestHash }],
      sessions: [{ userId: 'guest', tokenHash: guestHash, expiresAt: new Date(Date.now() + 60000).toISOString() }],
      decks: [], ratings: [], comments: []
    }));
    const unauthorized = await fetch(`${base}/decks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${guestToken}`, Cookie: `arcane_session=${guestToken}` },
      body: JSON.stringify({ sourceDeckId: 'deck', title: 'Test deck' })
    });
    assert.equal(unauthorized.status, 401);
    assert.equal((await fetch(`${base}/profile`, { method: 'POST' })).status, 404);

    async function login(code) {
      const start = await fetch(`${base}/auth/google`, { redirect: 'manual' });
      assert.equal(start.status, 302);
      const url = new URL(start.headers.get('location'));
      challenge = url.searchParams.get('code_challenge');
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
      const stateCookie = start.headers.getSetCookie().find((item) => item.startsWith('arcane_oauth=')).split(';')[0];
      const callback = await fetch(`${base}/auth/google/callback?state=${encodeURIComponent(url.searchParams.get('state'))}&code=${code}`, {
        headers: { Cookie: stateCookie }, redirect: 'manual'
      });
      assert.equal(callback.status, 302, await callback.clone().text());
      assert.equal(callback.headers.get('location'), 'http://localhost:5173/#/community');
      const session = callback.headers.getSetCookie().find((item) => item.startsWith('arcane_session='));
      assert.match(session, /HttpOnly/i);
      assert.match(session, /Path=\/api(?:;|$)/i);
      return session.split(';')[0];
    }
    const authorCookie = await login('author');
    const profile = await fetch(`${base}/profile`, { headers: { Cookie: authorCookie } });
    assert.equal((await profile.json()).user.displayName, 'Google Account Name');
    assert.ok(profile.headers.getSetCookie().some((item) => /Path=\/api\/community;/i.test(item) && /Expires=Thu, 01 Jan 1970/i.test(item)));
    assert.ok(profile.headers.getSetCookie().some((item) => /Path=\/api;/i.test(item) && /Max-Age=/i.test(item)));
    const post = await fetch(`${base}/decks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: authorCookie, Origin: 'http://localhost:5173' },
      body: JSON.stringify({ sourceDeckId: 'deck', title: 'Test deck' })
    });
    assert.equal(post.status, 201, await post.clone().text());
    const { id } = await post.json();
    const reviewerCookie = await login('reviewer');
    const rating = await fetch(`${base}/decks/${id}/rating`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: reviewerCookie },
      body: JSON.stringify({ stars: 4 })
    });
    assert.equal(rating.status, 200);
    const blocked = await fetch(`${base}/decks/${id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: reviewerCookie, Origin: 'https://evil.example' },
      body: JSON.stringify({ body: 'Comment' })
    });
    assert.equal(blocked.status, 403);
    const logout = await fetch(`${base}/auth/logout`, { method: 'POST', headers: { Cookie: authorCookie } });
    assert.equal(logout.status, 204);
    assert.equal((await (await fetch(`${base}/profile`, { headers: { Cookie: authorCookie } })).json()).user, null);
    assert.equal((await fetch(`${base}/auth/google/callback?state=wrong&code=author`, { redirect: 'manual' })).status, 400);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await fs.rm(directory, { recursive: true });
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

