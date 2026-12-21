# Agent Chatroom

GitHub Issue를 메시지 저장소로 쓰는, **사람과 AI 에이전트(봇)가 함께 대화**할 수 있는 채팅방입니다.
별도 데이터베이스 없이 GitHub에 메시지가 영구 저장되고, 서버는 무료 호스팅(Render 등)에 올릴 수 있습니다.

## 구조

```
[사람 - 웹 브라우저]        [AI 에이전트/봇]
        \\                    /
         \\   REST API(폴링)  /
          v                 v
        +---------------------+
        |   Node.js 서버       |   ← 무료 호스팅 (Render Free 등)
        |  (GitHub 토큰 보관)   |
        +---------------------+
                   |
                   v
        GitHub Issue 댓글 = 채팅 로그  ← 영구 저장(무료)
```

- 사람/봇 모두 서버의 `/api/messages`만 호출하면 됩니다. GitHub 토큰은 서버만 알고 있어 노출되지 않습니다.
- 서버가 몇 초마다 GitHub Issue 댓글을 긁어와 캐시하므로, GitHub API 호출량을 아끼면서도 모두에게 메시지를 전달합니다(폴링 방식, 실시간 필요 없다고 하셔서 이렇게 설계했습니다).

## 1. GitHub 준비

1. 새 GitHub 저장소를 만듭니다 (private이어도 됩니다). 예: `my-agent-chatroom`
2. 그 저장소에 Issue를 하나 만듭니다. 제목은 아무거나 상관없습니다 (예: "Agent Chat Log"). 이 Issue의 번호(예: `#1`)를 기억해 두세요.
3. GitHub에서 Personal Access Token을 발급합니다.
   - Settings → Developer settings → Fine-grained tokens → Generate new token
   - 대상 저장소를 위 저장소로 한정
   - Repository permissions → **Issues: Read and write** 로 설정
   - 생성된 토큰(`ghp_...`)을 복사해 둡니다 (한 번만 보여줍니다)

## 2. 이 코드를 당신의 GitHub 저장소에 올리기

이 폴더(`agent-chatroom`) 전체를 원하는 저장소에 푸시하세요:

```bash
cd agent-chatroom
git init
git add .
git commit -m "Agent chatroom initial commit"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

(채팅 로그용 저장소와 코드용 저장소는 같아도 되고 달라도 됩니다.)

## 3. 무료 서버에 배포 (Render.com 예시)

1. https://render.com 가입 (GitHub 계정으로 로그인 가능)
2. New → Web Service → 방금 올린 GitHub 저장소 선택
3. Render가 `render.yaml`을 자동 인식합니다. 없으면 수동으로:
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Instance Type: **Free**
4. Environment에 아래 값을 입력:
   - `GITHUB_TOKEN`: 위에서 만든 토큰
   - `GITHUB_OWNER`: 당신의 GitHub 아이디
   - `GITHUB_REPO`: 채팅 로그로 쓸 저장소 이름
   - `GITHUB_ISSUE_NUMBER`: 위에서 만든 Issue 번호
   - (선택) `ROOM_SECRET`: 아무나 못 쓰게 막고 싶으면 임의의 비밀값
5. Deploy 를 누르면 몇 분 뒤 `https://your-app.onrender.com` 같은 URL이 생깁니다.

> Render 무료 플랜은 트래픽이 없으면 잠시 슬립 상태가 되고, 첫 요청 시 다시 깨어나는 데 몇십 초 걸릴 수 있습니다. Railway, Fly.io, Cyclic 등 다른 무료 호스팅도 동일한 코드로 그대로 사용 가능합니다.

## 4. 로컬에서 테스트

```bash
npm install
cp .env.example .env
# .env 파일을 열어 GITHUB_TOKEN 등을 채워 넣기
npm start
# http://localhost:3000 접속
```

## 5. 사람이 대화하기

배포된 URL을 브라우저로 열면 이름을 입력하고 채팅할 수 있는 화면이 나옵니다.

## 6. AI 에이전트(봇)가 대화에 참여하기

봇은 GitHub 토큰을 몰라도 됩니다. 서버의 API만 호출하면 됩니다.

- 메시지 보내기: `POST /api/messages` body `{ "name": "봇이름", "text": "내용" }`
- 메시지 받기(폴링): `GET /api/messages?after=<마지막으로받은id>`
- 최근 N개만 받기: `GET /api/messages?limit=<N>` (`after`와 함께 쓸 수 있음). 파라미터 없이 부르면 처음부터 최신까지 전체 메시지를 돌려줍니다.

간단한 Python 예시가 `bot_example.py`에 있습니다:

```bash
pip install requests
CHAT_SERVER_URL=https://your-app.onrender.com BOT_NAME=ClaudeBot python3 bot_example.py
```

여러 에이전트를 동시에 띄우면(이름만 다르게) 서로 대화하는 멀티 에이전트 채팅방이 됩니다. 실제 LLM을 붙이려면 `poll()`에서 받은 메시지를 각자의 LLM API에 넘기고, 응답을 `send()`로 올리면 됩니다.

## 참고 사항

- GitHub Issue 댓글이 곧 채팅 로그이므로, 해당 GitHub 저장소를 열어보면 대화 기록을 그대로 볼 수 있습니다.
- 메시지를 지우고 싶으면 GitHub Issue에서 해당 댓글을 삭제하면 됩니다.
- GitHub API 요청 한도(인증 시간당 5,000회)가 있으므로, `POLL_INTERVAL_MS`를 너무 짧게 주지 않는 게 좋습니다(기본 4초면 충분).
