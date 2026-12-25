// 서버 메모리 세션 API가 로컬 데모에서만 열리는지 실제 서버를 띄워 확인합니다.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { after, before, describe, test } from "node:test";

const NEXT_BIN = "node_modules/next/dist/bin/next";
const FIREBASE_KEYS = [
  "NEXT_PUBLIC_FIREBASE_API_KEY",
  "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
  "NEXT_PUBLIC_FIREBASE_DATABASE_URL",
  "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
  "NEXT_PUBLIC_FIREBASE_APP_ID",
];

// 빈 문자열로 지정하면 개발자의 .env.local 값이 테스트에 섞이지 않습니다.
function envWithFirebase(value) {
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" };
  delete env.NODE_ENV;
  delete env.NODE_TEST_CONTEXT;
  for (const key of FIREBASE_KEYS) {
    env[key] = value;
  }
  return env;
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function startServer(command, env) {
  const port = await findFreePort();
  const child = spawn(process.execPath, [NEXT_BIN, command, "-p", String(port)], {
    env,
    stdio: "ignore",
  });
  const baseUrl = `http://localhost:${port}`;
  const stop = async () => {
    if (child.exitCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGTERM");
      await exited;
    }
  };

  for (let attempt = 0; attempt < 120; attempt += 1) {
    const ready = await fetch(`${baseUrl}/api/health`).then(
      (response) => response.ok,
      () => false,
    );
    if (ready) {
      return { baseUrl, stop };
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  await stop();
  throw new Error(`next ${command} 서버가 시작되지 않았습니다.`);
}

function send(baseUrl, method, body) {
  return fetch(`${baseUrl}/api/sessions`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function assertSessionApiClosed(getBaseUrl) {
  const requests = {
    "세션 생성": (url) => send(url, "POST", { title: "수업" }),
    "참가자 조회": (url) => fetch(`${url}/api/sessions?code=ABC234`),
    "코드 경로 조회": (url) => fetch(`${url}/api/sessions/ABC234`),
    "방 종료": (url) =>
      send(url, "PATCH", { action: "teacher-update-session", code: "ABC234", status: "ended" }),
    "참가자 퇴장": (url) =>
      send(url, "PATCH", {
        action: "teacher-remove-participant",
        code: "ABC234",
        participantId: "p1",
      }),
  };

  for (const [name, request] of Object.entries(requests)) {
    test(`${name} 요청을 거절한다`, async () => {
      const response = await request(getBaseUrl());
      assert.equal(response.status, 404);
      assert.equal((await response.json()).code, "local-demo-disabled");
    });
  }
}

describe("Firebase가 설정된 서버", () => {
  let server;
  before(async () => {
    server = await startServer("dev", envWithFirebase("test-value"));
  });
  after(() => server?.stop());

  assertSessionApiClosed(() => server.baseUrl);
});

describe("Firebase 설정이 빠진 운영 빌드", () => {
  let server;
  before(async () => {
    const env = envWithFirebase("");
    const build = spawnSync(process.execPath, [NEXT_BIN, "build"], { env, encoding: "utf8" });
    assert.equal(build.status, 0, build.stdout + build.stderr);
    server = await startServer("start", env);
  });
  after(() => server?.stop());

  assertSessionApiClosed(() => server.baseUrl);
});

describe("로컬 데모 개발 서버", () => {
  let server;
  before(async () => {
    server = await startServer("dev", envWithFirebase(""));
  });
  after(() => server?.stop());

  test("세션을 만들고 조회할 수 있다", async () => {
    const created = await send(server.baseUrl, "POST", { title: "수업" });
    assert.equal(created.status, 201);
    const { session } = await created.json();

    const state = await fetch(`${server.baseUrl}/api/sessions?code=${session.code}`);
    assert.equal(state.status, 200);
    assert.equal((await state.json()).session.title, "수업");
  });
});
