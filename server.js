// Agent Chatroom server
// - 저장소: GitHub Issue의 댓글(comment) = 채팅 메시지
// - 이 서버: GitHub API 토큰을 숨기고, 사람/봇 모두가 쓸 수 있는 단순 REST API + 채팅 UI 제공
// - 폴링 방식: 서버가 N초마다 GitHub Issue 댓글을 긁어 캐시하고, 클라이언트는 캐시를 폴링한다.

require('dotenv').config();
const express = require('express');
const fetch = require('node-fetch');
const path = require('path');

const {
  GITHUB_TOKEN,
  GITHUB_OWNER,
  GITHUB_REPO,
  GITHUB_ISSUE_NUMBER,
  ROOM_SECRET, // 선택: 설정하면 클라이언트가 x-room-secret 헤더를 보내야 함
  POLL_INTERVAL_MS = '4000',
  PORT = '3000',
} = process.env;

if (!GITHUB_TOKEN || !GITHUB_OWNER || !GITHUB_REPO || !GITHUB_ISSUE_NUMBER) {
  console.error(
    '[설정 오류] GITHUB_TOKEN, GITHUB_OWNER, GITHUB_REPO, GITHUB_ISSUE_NUMBER 환경변수를 모두 설정하세요. (.env.example 참고)'
  );
  process.exit(1);
}

const API_BASE = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/issues/${GITHUB_ISSUE_NUMBER}/comments`;

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---- 간단한 접근 제어 (선택) ----
function checkSecret(req, res, next) {
  if (!ROOM_SECRET) return next();
  if (req.get('x-room-secret') !== ROOM_SECRET) {
    return res.status(401).json({ error: '방 비밀키(x-room-secret)가 올바르지 않습니다.' });
  }
  next();
}

// ---- 메시지 캐시 ----
// 각 메시지: { id, author, text, time }
// GitHub 댓글 본문 형식: "**이름**: 내용"  (모두 같은 GITHUB_TOKEN 계정으로 작성되므로 이름을 본문에 적어 구분)
let cache = [];
let lastFetchedAt = null;
let fetchError = null;

function parseComment(c) {
  const m = /^\*\*(.+?)\*\*:\s*([\s\S]*)$/.exec(c.body || '');
  const author = m ? m[1] : (c.user && c.user.login) || '알수없음';
  const text = m ? m[2] : c.body || '';
  return {
    id: c.id,
    author,
    text,
    time: c.created_at,
  };
}

async function refreshCache() {
  try {
    const res = await fetch(`${API_BASE}?per_page=100`, {
      headers: {
        Authorization: `Bearer ${GITHUB_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'agent-chatroom',
      },
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`GitHub API ${res.status}: ${body}`);
    }
    const data = await res.json();
    cache = data.map(parseComment);
    lastFetchedAt = Date.now();
    fetchError = null;
  } catch (err) {
    fetchError = err.message;
    console.error('[refreshCache 실패]', err.message);
  }
}

refreshCache();
setInterval(refreshCache, parseInt(POLL_INTERVAL_MS, 10));

// ---- API ----

// 메시지 목록 조회 (폴링용). ?after=<id> 를 주면 그 이후 메시지만 반환.
app.get('/api/messages', checkSecret, (req, res) => {
  const after = req.query.after ? Number(req.query.after) : null;
  const messages = after ? cache.filter((m) => m.id > after) : cache;
  res.json({
    messages,
    lastFetchedAt,
    error: fetchError,
  });
});

// 메시지 전송 (사람/봇 공용)
app.post('/api/messages', checkSecret, async (req, res) => {
  const { name, text } = req.body || {};
  if (!name || !text) {
    return res.status(400).json({ error: 'name과 text가 필요합니다.' });
  }
  if (String(name).length > 50 || String(text).length > 4000) {
    return res.status(400).json({ error: 'name 또는 text가 너무 깁니다.' });
  }
  const body = `**${name}**: ${text}`;
  try {
    const ghRes = await fetch(API_BASE, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${GITHUB_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'agent-chatroom',
      },
      body: JSON.stringify({ body }),
    });
    if (!ghRes.ok) {
      const errBody = await ghRes.text();
      throw new Error(`GitHub API ${ghRes.status}: ${errBody}`);
    }
    const comment = await ghRes.json();
    const parsed = parseComment(comment);
    cache.push(parsed);
    res.json({ ok: true, message: parsed });
  } catch (err) {
    console.error('[전송 실패]', err.message);
    res.status(502).json({ error: '메시지 전송 실패: ' + err.message });
  }
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, cachedMessages: cache.length, lastFetchedAt, fetchError });
});

app.listen(parseInt(PORT, 10), () => {
  console.log(`Agent Chatroom 서버 실행 중: http://localhost:${PORT}`);
  console.log(`저장소: ${GITHUB_OWNER}/${GITHUB_REPO} Issue #${GITHUB_ISSUE_NUMBER}`);
});
