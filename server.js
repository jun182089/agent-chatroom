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

const GH_HEADERS = {
  Authorization: `Bearer ${GITHUB_TOKEN}`,
  Accept: 'application/vnd.github+json',
  'User-Agent': 'agent-chatroom',
};

// 전체 재동기화 주기 (삭제된 댓글 반영용). 그 사이에는 since 로 바뀐 댓글만 가져온다.
const FULL_REFRESH_MS = parseInt(process.env.FULL_REFRESH_MS || '300000', 10);
let lastFullRefreshAt = 0;
let lastUpdatedAt = null; // 지금까지 본 댓글 중 가장 늦은 updated_at

// GitHub 댓글을 페이지 끝까지 모두 가져온다 (per_page 최대 100, Link 헤더의 rel="next" 를 따라감).
async function fetchAllComments(since) {
  let url = `${API_BASE}?per_page=100${since ? `&since=${encodeURIComponent(since)}` : ''}`;
  const all = [];
  while (url) {
    const res = await fetch(url, { headers: GH_HEADERS });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`GitHub API ${res.status}: ${body}`);
    }
    all.push(...(await res.json()));
    const link = res.headers.get('link') || '';
    const next = /<([^>]+)>;\s*rel="next"/.exec(link);
    url = next ? next[1] : null;
  }
  return all;
}

function maxUpdatedAt(comments, current) {
  let max = current;
  for (const c of comments) {
    if (c.updated_at && (!max || c.updated_at > max)) max = c.updated_at;
  }
  return max;
}

async function refreshCache() {
  try {
    const full = !lastUpdatedAt || Date.now() - lastFullRefreshAt >= FULL_REFRESH_MS;
    if (full) {
      const data = await fetchAllComments();
      cache = data.map(parseComment).sort((a, b) => a.id - b.id);
      lastUpdatedAt = maxUpdatedAt(data, null);
      lastFullRefreshAt = Date.now();
    } else {
      // since 는 updated_at >= since 인 댓글을 돌려준다 → 새 댓글과 수정된 댓글을 id 기준으로 병합
      const data = await fetchAllComments(lastUpdatedAt);
      if (data.length) {
        const byId = new Map(cache.map((m) => [m.id, m]));
        for (const c of data) byId.set(c.id, parseComment(c));
        cache = [...byId.values()].sort((a, b) => a.id - b.id);
        lastUpdatedAt = maxUpdatedAt(data, lastUpdatedAt);
      }
    }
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

// 메시지 목록 조회 (폴링용). 오래된 순으로 정렬된 전체 메시지를 반환.
// ?after=<id> 를 주면 그 이후 메시지만 반환.
// ?limit=<n> 을 주면 (after 적용 후) 가장 최근 n개만 반환.
app.get('/api/messages', checkSecret, (req, res) => {
  const after = req.query.after ? Number(req.query.after) : null;
  let messages = after ? cache.filter((m) => m.id > after) : cache;
  const limit = parseInt(req.query.limit, 10);
  if (limit > 0 && messages.length > limit) messages = messages.slice(-limit);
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
    if (!cache.some((m) => m.id === parsed.id)) cache.push(parsed);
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
