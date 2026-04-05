import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { URL, URLSearchParams } from 'node:url';
import { execFile } from 'node:child_process';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DEFAULT_SCOPE = 'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly';

function printUsage() {
  console.error('Usage: node scripts/google_health_oauth.mjs --client /path/to/credentials.json [--scope scope]');
}

function parseArgs(argv) {
  const options = {
    clientPath: '',
    scope: DEFAULT_SCOPE,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--client') {
      options.clientPath = argv[index + 1] || '';
      index += 1;
      continue;
    }
    if (arg === '--scope') {
      options.scope = argv[index + 1] || '';
      index += 1;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    throw new Error('Unknown argument: ' + arg);
  }

  return options;
}

function loadClientConfig(clientPath) {
  const raw = JSON.parse(fs.readFileSync(clientPath, 'utf8'));
  const client = raw.installed || raw.web;
  if (!client || !client.client_id || !client.client_secret) {
    throw new Error('Credential file must contain either an "installed" or "web" OAuth client.');
  }
  return client;
}

function createLoopbackServer() {
  return new Promise(function(resolve, reject) {
    const server = http.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', function() {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Could not determine local callback address.'));
        return;
      }
      resolve({
        server,
        redirectUri: 'http://127.0.0.1:' + address.port + '/oauth2callback',
      });
    });
  });
}

function waitForAuthorizationCode(server, expectedState) {
  return new Promise(function(resolve, reject) {
    const timeout = setTimeout(function() {
      server.close();
      reject(new Error('Timed out waiting for the Google OAuth callback.'));
    }, 5 * 60 * 1000);

    server.on('request', function(req, res) {
      const requestUrl = new URL(req.url, 'http://127.0.0.1');
      const state = requestUrl.searchParams.get('state') || '';
      const code = requestUrl.searchParams.get('code') || '';
      const error = requestUrl.searchParams.get('error') || '';

      if (error) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<p>Google authorization failed. You can close this tab.</p>');
        clearTimeout(timeout);
        server.close();
        reject(new Error('Google OAuth error: ' + error));
        return;
      }

      if (!code || state !== expectedState) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<p>Invalid OAuth callback. You can close this tab.</p>');
        clearTimeout(timeout);
        server.close();
        reject(new Error('Received an invalid OAuth callback.'));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<p>Google Health authorization captured. You can close this tab.</p>');
      clearTimeout(timeout);
      server.close();
      resolve(code);
    });
  });
}

function openInBrave(url) {
  return new Promise(function(resolve, reject) {
    execFile('open', ['-a', 'Brave Browser', url], function(err) {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
}

async function exchangeCodeForTokens(client, redirectUri, code) {
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      client_id: client.client_id,
      client_secret: client.client_secret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    }),
  });

  const payload = await response.json();
  if (!response.ok) {
    throw new Error('Failed to exchange the Google OAuth code: ' + JSON.stringify(payload));
  }

  if (!payload.refresh_token) {
    throw new Error('Google returned no refresh_token. Retry and make sure the consent flow uses prompt=consent.');
  }

  return payload;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help || !options.clientPath) {
    printUsage();
    process.exit(options.help ? 0 : 1);
  }

  const client = loadClientConfig(options.clientPath);
  const state = crypto.randomBytes(16).toString('hex');
  const { server, redirectUri } = await createLoopbackServer();

  const authUrl = new URL(GOOGLE_AUTH_URL);
  authUrl.search = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: options.scope,
    access_type: 'offline',
    prompt: 'consent',
    state,
  }).toString();

  console.error('Opening Google authorization in Brave...');
  console.error('If Brave does not open, visit this URL manually:\n' + authUrl.toString());
  await openInBrave(authUrl.toString());

  const code = await waitForAuthorizationCode(server, state);
  const tokens = await exchangeCodeForTokens(client, redirectUri, code);

  console.log(JSON.stringify({
    clientId: client.client_id,
    clientSecret: client.client_secret,
    scope: options.scope,
    refreshToken: tokens.refresh_token,
  }, null, 2));
}

main().catch(function(err) {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
