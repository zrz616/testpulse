#!/usr/bin/env node
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

const cfg = {
  githubRepo: (process.env.GITHUB_REPO || 'zrz616/testpulse').trim(),
  gitopsBranch: (process.env.GITOPS_BRANCH || 'gitops-test').trim(),
  gitopsFile: (process.env.GITOPS_FILE || 'k8s/kustomization.yaml').trim(),
  imageTag: (process.env.IMAGE_TAG || '').trim(),
  sourceBranch: (process.env.SOURCE_BRANCH || 'main').trim(),
  gitSha: (process.env.GIT_SHA || process.env.GIT_COMMIT || '').trim(),
  buildNumber: (process.env.BUILD_NUMBER || '').trim(),
};

function readSecret(filePath, envName) {
  try {
    if (fs.existsSync(filePath)) {
      const val = fs.readFileSync(filePath, 'utf8').trim();
      if (val) return val;
    }
  } catch {
    // fallback to env
  }
  return (process.env[envName] || '').trim();
}

const githubToken = readSecret('/etc/github-auth/password', 'GITHUB_TOKEN');

function shouldBypassProxy(hostname) {
  const noProxy = process.env.NO_PROXY || process.env.no_proxy || '';
  if (!noProxy) return false;
  const h = hostname.toLowerCase();
  for (const raw of noProxy.split(',')) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*' || entry === h) return true;
    if (entry.startsWith('.') && h.endsWith(entry)) return true;
    if (entry === '10.0.0.0/8' && h.startsWith('10.')) return true;
    if (entry === '127.0.0.0/8' && h.startsWith('127.')) return true;
  }
  return false;
}

function getProxyUrl(targetUrl) {
  if (shouldBypassProxy(targetUrl.hostname)) return null;
  const raw =
    targetUrl.protocol === 'https:'
      ? process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy
      : process.env.HTTP_PROXY || process.env.http_proxy;
  return raw ? new URL(raw) : null;
}

function requestJson(method, urlStr, headers = {}, bodyObj = null, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const target = new URL(urlStr);
    const proxy = getProxyUrl(target);
    const body = bodyObj == null ? null : JSON.stringify(bodyObj);
    const reqHeaders = {
      'User-Agent': 'testpulse-gitops-updater/1.0',
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...headers,
    };
    if (body != null) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(body);
    }

    const handleResponse = (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        let json = null;
        try {
          json = data ? JSON.parse(data) : null;
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode || 0, json, text: data });
      });
    };

    if (proxy && target.protocol === 'https:') {
      const targetPort = target.port || '443';
      const connectReq = http.request({
        host: proxy.hostname,
        port: proxy.port || (proxy.protocol === 'https:' ? 443 : 80),
        method: 'CONNECT',
        path: `${target.hostname}:${targetPort}`,
        timeout: timeoutMs,
      });
      connectReq.on('connect', (res, socket) => {
        if (res.statusCode !== 200) {
          socket.destroy();
          reject(new Error(`Proxy CONNECT failed with HTTP ${res.statusCode}`));
          return;
        }
        const tlsSocket = tls.connect({ socket, servername: target.hostname });
        const req = https.request(
          {
            hostname: target.hostname,
            port: targetPort,
            path: target.pathname + target.search,
            method,
            headers: reqHeaders,
            createConnection: () => tlsSocket,
            timeout: timeoutMs,
          },
          handleResponse,
        );
        req.on('error', reject);
        req.on('timeout', () => req.destroy(new Error('HTTPS request timed out')));
        if (body != null) req.write(body);
        req.end();
      });
      connectReq.on('error', reject);
      connectReq.on('timeout', () => connectReq.destroy(new Error('Proxy CONNECT timed out')));
      connectReq.end();
      return;
    }

    const mod = target.protocol === 'https:' ? https : http;
    const req = mod.request(
      {
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        path: target.pathname + target.search,
        method,
        headers: reqHeaders,
        timeout: timeoutMs,
      },
      handleResponse,
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('HTTP request timed out')));
    if (body != null) req.write(body);
    req.end();
  });
}

async function main() {
  if (!cfg.imageTag) throw new Error('IMAGE_TAG is required');
  if (!githubToken) throw new Error('No GitHub PAT found (/etc/github-auth/password or GITHUB_TOKEN)');

  const authHeaders = { Authorization: `Bearer ${githubToken}` };
  const fileUrl = `https://api.github.com/repos/${cfg.githubRepo}/contents/${cfg.gitopsFile}`;

  const getRes = await requestJson('GET', `${fileUrl}?ref=${encodeURIComponent(cfg.gitopsBranch)}`, authHeaders);
  if (getRes.status !== 200 || !getRes.json?.content) {
    throw new Error(`Failed to fetch ${cfg.gitopsBranch}:${cfg.gitopsFile} (HTTP ${getRes.status}): ${getRes.text.slice(0, 300)}`);
  }

  const currentContent = Buffer.from(getRes.json.content, 'base64').toString('utf8');
  const tagRegex = /^(\s*newTag:\s*)(['"]?)[^'"\r\n]+\2(\s*)$/m;
  if (!tagRegex.test(currentContent)) {
    throw new Error(`Could not find newTag entry in ${cfg.gitopsBranch}:${cfg.gitopsFile}`);
  }

  const updatedContent = currentContent.replace(tagRegex, `$1"${cfg.imageTag}"$3`);
  if (updatedContent === currentContent) {
    console.log(`[gitops-update] ${cfg.gitopsBranch}:${cfg.gitopsFile} already points to tag "${cfg.imageTag}"; no commit needed.`);
    return;
  }

  const shortSha = cfg.gitSha ? cfg.gitSha.slice(0, 7) : 'unknown';
  const msg = `chore(gitops): deploy testpulse:${cfg.imageTag} (from ${cfg.sourceBranch}@${shortSha}, build #${cfg.buildNumber || '?'})`;
  const putRes = await requestJson('PUT', fileUrl, authHeaders, {
    message: msg,
    content: Buffer.from(updatedContent, 'utf8').toString('base64'),
    sha: getRes.json.sha,
    branch: cfg.gitopsBranch,
  });

  if (putRes.status < 200 || putRes.status >= 300) {
    throw new Error(`Failed to update ${cfg.gitopsBranch}:${cfg.gitopsFile} (HTTP ${putRes.status}): ${putRes.text.slice(0, 300)}`);
  }
  console.log(`[gitops-update] Updated ${cfg.gitopsBranch}:${cfg.gitopsFile} -> newTag="${cfg.imageTag}" (${putRes.json?.commit?.html_url || ''}).`);
}

main().catch((err) => {
  console.error(`[gitops-update] ERROR: ${err.message}`);
  process.exit(1);
});
