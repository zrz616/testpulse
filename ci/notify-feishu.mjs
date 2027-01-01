#!/usr/bin/env node
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

function readWebhook() {
  for (const p of ['/etc/feishu-auth/url', '/etc/feishu-auth/webhook']) {
    try {
      if (fs.existsSync(p)) {
        const v = fs.readFileSync(p, 'utf8').trim();
        if (v) return v;
      }
    } catch {
      // ignore
    }
  }
  return (process.env.FEISHU_WEBHOOK_URL || '').trim();
}

function postJson(urlStr, payload) {
  return new Promise((resolve, reject) => {
    const target = new URL(urlStr);
    const body = JSON.stringify(payload);
    const proxyRaw = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || '';
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
    };
    const onResp = (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode || 0, data }));
    };
    if (proxyRaw && target.protocol === 'https:') {
      const proxy = new URL(proxyRaw);
      const cReq = http.request({
        host: proxy.hostname,
        port: proxy.port || 80,
        method: 'CONNECT',
        path: `${target.hostname}:${target.port || 443}`,
      });
      cReq.on('connect', (res, socket) => {
        if (res.statusCode !== 200) return reject(new Error(`Proxy HTTP ${res.statusCode}`));
        const tlsSock = tls.connect({ socket, servername: target.hostname });
        const req = https.request(
          {
            hostname: target.hostname,
            port: target.port || 443,
            path: target.pathname + target.search,
            method: 'POST',
            headers,
            createConnection: () => tlsSock,
          },
          onResp,
        );
        req.on('error', reject);
        req.write(body);
        req.end();
      });
      cReq.on('error', reject);
      cReq.end();
      return;
    }
    const req = https.request(
      {
        hostname: target.hostname,
        port: target.port || 443,
        path: target.pathname + target.search,
        method: 'POST',
        headers,
      },
      onResp,
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function main() {
  const url = readWebhook();
  if (!url) {
    console.log('[feishu] No webhook configured; skipping notification.');
    return;
  }
  const branch = process.env.GIT_BRANCH_NAME || 'main';
  const sha = (process.env.GIT_SHA || '').slice(0, 7);
  const buildUrl = process.env.BUILD_URL || 'https://jenkins.tapmaster.io/job/testpulse/';
  const card = {
    msg_type: 'interactive',
    card: {
      header: {
        template: 'red',
        title: { tag: 'plain_text', content: `❌ Jenkins CI 失败：testpulse (${branch})` },
      },
      elements: [
        {
          tag: 'markdown',
          content: `**仓库**：\`${process.env.GITHUB_REPO || 'zrz616/testpulse'}\`\n**分支**：\`${branch}\` (\`${sha}\`)\n**构建号**：#${process.env.BUILD_NUMBER || '?'}\n[查看 Jenkins 构建日志](${buildUrl})`,
        },
      ],
    },
  };
  const res = await postJson(url, card);
  console.log(`[feishu] Sent notification: HTTP ${res.status}`);
}

main().catch((err) => {
  console.error('[feishu] warn:', err.message);
});
