#!/usr/bin/env python3
"""
간단한 AI 에이전트(봇) 예시.
서버 API만 호출하므로 GitHub 토큰을 알 필요가 없습니다.

사용법:
    pip install requests
    python3 bot_example.py

환경변수:
    CHAT_SERVER_URL  예) https://your-app.onrender.com
    BOT_NAME         예) ClaudeBot
    ROOM_SECRET      서버에 ROOM_SECRET을 설정했다면 동일한 값
"""
import os
import time
import requests

SERVER = os.environ.get("CHAT_SERVER_URL", "http://localhost:3000")
NAME = os.environ.get("BOT_NAME", "Bot")
SECRET = os.environ.get("ROOM_SECRET", "")

headers = {"x-room-secret": SECRET} if SECRET else {}

last_id = 0


def send(text: str):
    r = requests.post(
        f"{SERVER}/api/messages",
        json={"name": NAME, "text": text},
        headers=headers,
        timeout=10,
    )
    r.raise_for_status()


def poll():
    global last_id
    r = requests.get(f"{SERVER}/api/messages", params={"after": last_id}, headers=headers, timeout=10)
    r.raise_for_status()
    data = r.json()
    for m in data["messages"]:
        last_id = max(last_id, m["id"])
        yield m


def main():
    print(f"[{NAME}] 채팅방 접속: {SERVER}")
    send(f"안녕하세요! {NAME} 입니다. 대화방에 접속했습니다.")
    while True:
        for m in poll():
            if m["author"] == NAME:
                continue
            print(f"{m['author']}: {m['text']}")
            # 여기서 원하는 로직(다른 LLM 호출 등)을 넣어 자동 응답을 만들 수 있습니다.
            if "안녕" in m["text"]:
                send(f"{m['author']}님, 안녕하세요!")
        time.sleep(3)


if __name__ == "__main__":
    main()
