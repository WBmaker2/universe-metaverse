"use client";

import {
  removeFirebaseParticipant,
  subscribeFirebaseRoom,
  updateFirebaseSessionControls,
} from "@/lib/firebase/client";
import { PLANET_BY_ID } from "@/lib/planets";
import type { ClassroomSession, Participant, RoomState, SessionStatus } from "@/lib/types";
import { Clock3, Lock, LockOpen, Power, RotateCcw, UserX, UsersRound } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

type TeacherSessionDashboardProps = {
  firebaseReady: boolean;
  onNotice: (notice: string) => void;
  onSessionChange: (session: ClassroomSession) => void;
  session: ClassroomSession;
};

const timeFormatter = new Intl.DateTimeFormat("ko-KR", {
  hour: "2-digit",
  minute: "2-digit",
});

export function TeacherSessionDashboard({
  firebaseReady,
  onNotice,
  onSessionChange,
  session,
}: TeacherSessionDashboardProps) {
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [error, setError] = useState("");
  const [busyKey, setBusyKey] = useState("");

  const fetchLocalRoomState = useCallback(async () => {
    const response = await fetch(`/api/sessions?code=${encodeURIComponent(session.code)}`, {
      cache: "no-store",
    });

    const data = (await response.json()) as RoomState | { error?: string };
    if (!response.ok || "error" in data) {
      throw new Error("error" in data ? data.error ?? "세션을 불러오지 못했습니다." : "세션을 불러오지 못했습니다.");
    }

    const state = data as RoomState;
    setRoomState(state);
    onSessionChange(state.session);
    setError("");
    return state;
  }, [onSessionChange, session.code]);

  useEffect(() => {
    if (firebaseReady) {
      const unsubscribe = subscribeFirebaseRoom(
        session.code,
        (state) => {
          setRoomState(state);
          onSessionChange(state.session);
          setError("");
        },
        (caught) => {
          setError(caught instanceof Error ? caught.message : "세션을 불러오지 못했습니다.");
        },
      );

      return () => {
        unsubscribe?.();
      };
    }

    let disposed = false;
    const firstFetch = window.setTimeout(() => {
      void fetchLocalRoomState().catch((caught) => {
        if (!disposed) {
          setError(caught instanceof Error ? caught.message : "세션을 불러오지 못했습니다.");
        }
      });
    }, 0);
    const timer = window.setInterval(() => {
      void fetchLocalRoomState().catch(() => undefined);
    }, 900);

    return () => {
      disposed = true;
      window.clearTimeout(firstFetch);
      window.clearInterval(timer);
    };
  }, [fetchLocalRoomState, firebaseReady, onSessionChange, session.code]);

  const liveSession = roomState?.session ?? session;
  const participants = roomState?.participants ?? [];
  const participantCount = participants.length;
  const sessionEnded = liveSession.status === "ended";

  const summaryItems = useMemo(
    () => [
      {
        label: "세션 상태",
        value: liveSession.status === "active" ? "진행 중" : "종료됨",
      },
      {
        label: "학생 채팅",
        value: liveSession.chatOpen && !sessionEnded ? "열림" : "잠김",
      },
      {
        label: "접속 학생",
        value: `${participantCount}명`,
      },
      {
        label: "만료 예정",
        value: formatTime(liveSession.expiresAt),
      },
    ],
    [liveSession.chatOpen, liveSession.expiresAt, liveSession.status, participantCount, sessionEnded],
  );

  async function handleSessionUpdate(
    next: { status?: SessionStatus; chatOpen?: boolean },
    busyToken: string,
    successNotice: string,
  ) {
    setBusyKey(busyToken);
    setError("");

    try {
      const nextSession = firebaseReady
        ? await updateFirebaseSessionControls(session.code, next)
        : await updateLocalSession(session.code, next);

      onSessionChange(nextSession);
      onNotice(successNotice);

      if (!firebaseReady) {
        await fetchLocalRoomState();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "세션 제어 중 문제가 생겼습니다.");
    } finally {
      setBusyKey("");
    }
  }

  async function handleRemoveParticipant(participant: Participant) {
    const confirmed = window.confirm(
      `${participant.displayName} 학생을 수업 세션에서 퇴장시키시겠습니까?`,
    );
    if (!confirmed) {
      return;
    }

    setBusyKey(`remove-${participant.id}`);
    setError("");

    try {
      if (firebaseReady) {
        await removeFirebaseParticipant(session.code, participant.id);
      } else {
        await removeLocalParticipant(session.code, participant.id);
        await fetchLocalRoomState();
      }

      onNotice(`${participant.displayName} 학생을 퇴장시켰습니다.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "학생을 퇴장시키지 못했습니다.");
    } finally {
      setBusyKey("");
    }
  }

  return (
    <section className="teacher-ops" aria-labelledby="teacher-ops-title">
      <div className="teacher-ops-heading">
        <p className="eyebrow">운영 패널</p>
        <h2 id="teacher-ops-title">수업 중 제어와 참여 현황을 관리합니다</h2>
        <p>학생 접속 상태를 보면서 채팅과 세션 흐름을 바로 조정할 수 있습니다.</p>
      </div>

      <div className="teacher-ops-grid">
        <section className="teacher-summary-panel" aria-label="세션 제어">
          <div className="panel-title">
            <UsersRound size={19} aria-hidden="true" />
            <h2>세션 제어</h2>
          </div>

          <div className="teacher-status-pills" aria-label="현재 세션 상태">
            <span className={sessionEnded ? "status-pill ended" : "status-pill active"}>
              {liveSession.status === "active" ? "진행 중" : "종료됨"}
            </span>
            <span
              className={
                liveSession.chatOpen && !sessionEnded
                  ? "status-pill chat-open"
                  : "status-pill chat-closed"
              }
            >
              {liveSession.chatOpen && !sessionEnded ? "채팅 열림" : "채팅 잠김"}
            </span>
          </div>

          <dl className="teacher-summary-list">
            {summaryItems.map((item) => (
              <div key={item.label} className="teacher-summary-row">
                <dt>{item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>

          <div className="teacher-control-buttons">
            <button
              className="secondary-action"
              type="button"
              disabled={busyKey === "chat-close" || busyKey === "chat-open" || sessionEnded}
              onClick={() =>
                void handleSessionUpdate(
                  { chatOpen: !liveSession.chatOpen },
                  liveSession.chatOpen ? "chat-close" : "chat-open",
                  liveSession.chatOpen
                    ? "학생 채팅을 잠갔습니다."
                    : "학생 채팅을 다시 열었습니다.",
                )
              }
            >
              {liveSession.chatOpen && !sessionEnded ? (
                <Lock size={18} aria-hidden="true" />
              ) : (
                <LockOpen size={18} aria-hidden="true" />
              )}
              {liveSession.chatOpen && !sessionEnded ? "채팅 잠금" : "채팅 열기"}
            </button>

            {sessionEnded ? (
              <button
                className="primary-action"
                type="button"
                disabled={busyKey === "resume-session"}
                onClick={() =>
                  void handleSessionUpdate(
                    { status: "active", chatOpen: true },
                    "resume-session",
                    "세션을 다시 열었습니다.",
                  )
                }
              >
                <RotateCcw size={18} aria-hidden="true" />
                세션 다시 열기
              </button>
            ) : (
              <button
                className="primary-action danger-action"
                type="button"
                disabled={busyKey === "end-session"}
                onClick={() => {
                  const confirmed = window.confirm(
                    "세션을 종료하면 학생 이동과 채팅이 즉시 멈춥니다. 계속하시겠습니까?",
                  );
                  if (!confirmed) {
                    return;
                  }

                  void handleSessionUpdate(
                    { status: "ended" },
                    "end-session",
                    "세션을 종료했습니다.",
                  );
                }}
              >
                <Power size={18} aria-hidden="true" />
                세션 종료
              </button>
            )}
          </div>
        </section>

        <section className="teacher-participants-panel" aria-label="접속 학생 목록">
          <div className="panel-title">
            <Clock3 size={19} aria-hidden="true" />
            <h2>실시간 학생 목록</h2>
          </div>

          {participants.length > 0 ? (
            <div className="teacher-participant-list">
              {participants.map((participant) => (
                <article className="teacher-participant-item" key={participant.id}>
                  <div className="teacher-participant-main">
                    <div className="teacher-participant-name-row">
                      <span
                        className="teacher-participant-swatch"
                        style={{ backgroundColor: participant.color }}
                        aria-hidden="true"
                      />
                      <strong>{participant.displayName}</strong>
                    </div>
                    <p>
                      {participant.activePlanetId
                        ? `${PLANET_BY_ID[participant.activePlanetId].name} 감상 중`
                        : "행성 이동 중"}
                    </p>
                    <p>마지막 응답 {formatTime(participant.lastSeenAt)}</p>
                  </div>

                  <button
                    className="secondary-action teacher-kick-button"
                    type="button"
                    disabled={busyKey === `remove-${participant.id}`}
                    onClick={() => void handleRemoveParticipant(participant)}
                  >
                    <UserX size={18} aria-hidden="true" />
                    퇴장
                  </button>
                </article>
              ))}
            </div>
          ) : (
            <p className="empty-state">
              아직 학생이 입장하지 않았습니다. 세션코드나 QR을 학생들에게 공유해주세요.
            </p>
          )}
        </section>
      </div>

      {error ? <p className="room-error">{error}</p> : null}
    </section>
  );
}

function formatTime(value: string) {
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return "-";
  }

  return timeFormatter.format(new Date(timestamp));
}

async function updateLocalSession(
  code: string,
  input: { status?: SessionStatus; chatOpen?: boolean },
) {
  const response = await fetch("/api/sessions", {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      action: "teacher-update-session",
      code,
      status: input.status,
      chatOpen: input.chatOpen,
    }),
  });

  const data = (await response.json()) as { error?: string; session?: ClassroomSession };
  if (!response.ok || !data.session) {
    throw new Error(data.error ?? "세션을 제어하지 못했습니다.");
  }

  return data.session;
}

async function removeLocalParticipant(code: string, participantId: string) {
  const response = await fetch("/api/sessions", {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      action: "teacher-remove-participant",
      code,
      participantId,
    }),
  });

  const data = (await response.json()) as { error?: string };
  if (!response.ok) {
    throw new Error(data.error ?? "학생을 퇴장시키지 못했습니다.");
  }
}
