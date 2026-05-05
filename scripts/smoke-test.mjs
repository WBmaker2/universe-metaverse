import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const baseUrl = process.env.SMOKE_BASE_URL ?? "http://localhost:3000";
const errors = [];
const browser = await chromium.launch({ headless: true });
const teacherPage = await browser.newPage({ viewport: { width: 1440, height: 960 } });
const studentPage = await browser.newPage({ viewport: { width: 1366, height: 900 } });
await mkdir("artifacts", { recursive: true });

for (const page of [teacherPage, studentPage]) {
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
}

teacherPage.on("dialog", (dialog) => dialog.accept());

await teacherPage.goto(`${baseUrl}/teacher`, { waitUntil: "networkidle" });
await teacherPage.getByLabel("교사 표시 이름").fill("김선생님");
await teacherPage.getByLabel("수업 이름").fill("스모크 테스트");
await teacherPage.getByRole("button", { name: /세션 생성/ }).click();
await teacherPage.waitForSelector(".session-code");
await teacherPage.waitForSelector(".teacher-ops");

const code = (await teacherPage.locator(".session-code").innerText()).trim();

await teacherPage.getByRole("button", { name: /교사 모드 입장/ }).click();
await teacherPage.waitForURL(new RegExp(`/room/${code}`));
await teacherPage.waitForSelector("canvas", { timeout: 8000 });
await teacherPage.getByText("교사 제어").waitFor({ timeout: 5000 });

await studentPage.goto(`${baseUrl}/join?code=${code}`, { waitUntil: "networkidle" });
await studentPage.getByLabel("이름").fill("민지");
await studentPage.getByRole("button", { name: "은빛 로봇" }).click();
await studentPage.getByRole("button", { name: /우주 입장/ }).click();
await studentPage.waitForURL(new RegExp(`/room/${code}`));
await studentPage.waitForSelector("canvas", { timeout: 8000 });
await studentPage.waitForTimeout(1200);
await studentPage.getByRole("button", { name: /오디오 켜기/ }).click();
await studentPage.waitForTimeout(300);

const initialJoinInfo = await studentPage.evaluate((sessionCode) => {
  const stored = localStorage.getItem(`universe:participant:${sessionCode}`);
  return stored ? JSON.parse(stored) : null;
}, code);
const canvasBoxBeforeClick = await studentPage.locator("canvas").boundingBox();
const targetPlanet = {
  name: "화성",
  trackTitle: "행성 중 제1곡 화성",
  x: 2300,
  y: 1050,
};

if (!canvasBoxBeforeClick || !initialJoinInfo?.participant) {
  throw new Error("Could not calculate a planet click position.");
}

await studentPage.locator("canvas").click({
  position: {
    x: targetPlanet.x - initialJoinInfo.participant.x + canvasBoxBeforeClick.width / 2,
    y: targetPlanet.y - initialJoinInfo.participant.y + canvasBoxBeforeClick.height / 2,
  },
});
await studentPage.waitForTimeout(700);
await studentPage.getByLabel("채팅 입력").fill("안녕 지구");
await studentPage.getByLabel("메시지 보내기").click();
await studentPage.getByText("안녕 지구").waitFor({ timeout: 5000 });
await teacherPage.getByText("민지").waitFor({ timeout: 5000 });

await teacherPage.getByRole("button", { name: "학생 채팅 잠금" }).click();
await studentPage.getByText("교사가 채팅을 잠가두었습니다.").waitFor({ timeout: 5000 });

await teacherPage.getByRole("button", { name: "학생 채팅 열기" }).click();
await studentPage.getByLabel("채팅 입력").waitFor({ timeout: 5000 });
await studentPage.getByLabel("채팅 입력").fill("목성도 가보고 싶어요");
await studentPage.getByLabel("메시지 보내기").click();
await studentPage.getByText("목성도 가보고 싶어요").waitFor({ timeout: 5000 });

const canvasBox = await studentPage.locator("canvas").boundingBox();
const bodyText = await studentPage.locator("body").innerText();
const teacherRoomText = await teacherPage.locator("body").innerText();
const storedJoinInfo = await studentPage.evaluate((sessionCode) => {
  const stored = localStorage.getItem(`universe:participant:${sessionCode}`);
  return stored ? JSON.parse(stored) : null;
}, code);
await teacherPage.screenshot({ path: "artifacts/teacher-ops-smoke.png", fullPage: true });
await studentPage.screenshot({ path: "artifacts/metaverse-smoke.png", fullPage: true });

if (!canvasBox || canvasBox.width < 300 || canvasBox.height < 300) {
  throw new Error(`Canvas did not render at expected size: ${JSON.stringify(canvasBox)}`);
}

if (!bodyText.includes("감상 상태") || !bodyText.includes("채팅")) {
  throw new Error("Room UI did not render expected panels.");
}

if (!teacherRoomText.includes("교사 제어")) {
  throw new Error("Teacher room controls did not render.");
}

if (storedJoinInfo?.participant?.avatarId !== "robot") {
  throw new Error("Selected avatar was not saved for the participant.");
}

if (!bodyText.includes(targetPlanet.name) || !bodyText.includes(targetPlanet.trackTitle)) {
  throw new Error(`Planet click did not update listening panel to ${targetPlanet.name}.`);
}

if (!bodyText.includes("안녕 지구") || !bodyText.includes("목성도 가보고 싶어요")) {
  throw new Error("Chat message did not appear in the room panel.");
}

await teacherPage.getByRole("button", { name: "퇴장" }).click();
await studentPage.getByText("교사가 이 학생 입장을 종료했습니다").waitFor({ timeout: 5000 });

const storedJoinInfoAfterKick = await studentPage.evaluate((sessionCode) => {
  const stored = localStorage.getItem(`universe:participant:${sessionCode}`);
  return stored ? JSON.parse(stored) : null;
}, code);

if (storedJoinInfoAfterKick !== null) {
  throw new Error("Forced participant removal did not clear stored join info.");
}

const recoveryCode = `R${code.slice(1)}`;
const recoveryResponse = await teacherPage.request.patch(`${baseUrl}/api/sessions`, {
  data: {
    action: "chat",
    code: recoveryCode,
    participantId: "participant-recovery",
    body: "복구 테스트",
    recoveryState: {
      session: {
        id: "session-recovery",
        code: recoveryCode,
        title: "복구 테스트 수업",
        teacherName: "김선생님",
        status: "active",
        chatOpen: true,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        endedAt: null,
      },
      participants: [
        {
          id: "participant-recovery",
          sessionCode: recoveryCode,
          displayName: "복구학생",
          role: "student",
          avatarId: "robot",
          color: "#7dd3fc",
          x: 1800,
          y: 1200,
          activePlanetId: null,
          joinedAt: new Date().toISOString(),
          lastSeenAt: new Date().toISOString(),
        },
      ],
      messages: [],
    },
  },
});

if (!recoveryResponse.ok()) {
  throw new Error(`Chat recovery failed: ${recoveryResponse.status()}`);
}

await browser.close();

if (errors.length) {
  throw new Error(`Browser errors: ${errors.join(" | ")}`);
}

console.log(
  JSON.stringify(
    {
      ok: true,
      code,
      canvas: canvasBox,
      screenshots: ["artifacts/teacher-ops-smoke.png", "artifacts/metaverse-smoke.png"],
    },
    null,
    2,
  ),
);
