import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function printUsage() {
  console.error('Usage: node scripts/run_apps_script.mjs [--user profile] [--script-id id] [--nondev] <functionName> [arg1] [arg2 ...]');
  console.error('Arguments are parsed as JSON when possible and passed positionally to the Apps Script function.');
}

function parseArgs(argv) {
  const options = {
    user: process.env.APPS_SCRIPT_USER || 'bodycomp-run',
    scriptId: '',
    devMode: true,
  };
  const positional = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--user') {
      options.user = argv[i + 1];
      i += 1;
      continue;
    }
    if (arg === '--script-id') {
      options.scriptId = argv[i + 1];
      i += 1;
      continue;
    }
    if (arg === '--nondev') {
      options.devMode = false;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    positional.push(arg);
  }

  return { options, positional };
}

function parseParameter(raw) {
  if (raw === 'undefined') return null;
  try {
    return JSON.parse(raw);
  } catch (err) {
    return raw;
  }
}

async function refreshAccessToken(token) {
  const body = new URLSearchParams({
    client_id: token.client_id,
    client_secret: token.client_secret,
    refresh_token: token.refresh_token,
    grant_type: 'refresh_token',
  });

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  });

  const payload = await response.json();
  if (!response.ok) {
    throw new Error('Failed to refresh Google access token: ' + JSON.stringify(payload));
  }

  return payload.access_token;
}

async function run() {
  const { options, positional } = parseArgs(process.argv.slice(2));
  if (options.help || positional.length < 1) {
    printUsage();
    process.exit(options.help ? 0 : 1);
  }

  const functionName = positional[0];
  const parameters = positional.slice(1).map(parseParameter);

  const claspPath = path.join(process.cwd(), '.clasp.json');
  const claspConfig = JSON.parse(fs.readFileSync(claspPath, 'utf8'));
  const scriptId = options.scriptId || claspConfig.scriptId;
  if (!scriptId) {
    throw new Error('Could not determine scriptId. Pass --script-id or configure .clasp.json.');
  }

  const rcPath = path.join(os.homedir(), '.clasprc.json');
  const rcConfig = JSON.parse(fs.readFileSync(rcPath, 'utf8'));
  const token = rcConfig.tokens?.[options.user];
  if (!token) {
    throw new Error('No clasp profile named "' + options.user + '" found in ' + rcPath + '.');
  }

  const accessToken = await refreshAccessToken(token);
  const response = await fetch('https://script.googleapis.com/v1/scripts/' + scriptId + ':run', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + accessToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      function: functionName,
      parameters,
      devMode: options.devMode,
    }),
  });

  const payload = await response.json();
  if (!response.ok || payload.error) {
    console.error(JSON.stringify(payload, null, 2));
    process.exit(1);
  }

  console.log(JSON.stringify(payload, null, 2));
}

run().catch(function(err) {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
