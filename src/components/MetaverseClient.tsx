"use client";

import { ChatPanel } from "@/components/ChatPanel";
import { TeacherRoomPanel } from "@/components/TeacherRoomPanel";
import { UniverseCanvas } from "@/components/UniverseCanvas";
import {
  hasFirebaseConfig,
  removeFirebaseParticipant,
  sendFirebaseChatMessage,
  subscribeFirebaseRoom,
  updateFirebaseSessionControls,
  updateFirebaseParticipant,
} from "@/lib/firebase/client";
import { PLANET_BY_ID } from "@/lib/planets";
import type {
  ChatMessage,
  ClassroomSession,
  JoinResponse,
  Participant,
  PlanetTrack,
  RoomState,
  SessionStatus,
} from "@/lib/types";
import { usePlanetAudio } from "@/hooks/usePlanetAudio";
import { Headphones, LogOut, Music2, Volume2, Wifi } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type MetaverseClientProps = {
  code: string;
};

type MoveSnapshot = {
  x: number;
  y: number;
  activePlanetId: PlanetTrack["id"] | null;
};

function readStoredJoinInfo(code: string) {
  if (typeof window === "undefined") {
    return null;
  }

  const stored = localStorage.getItem(`universe:participant:${code}`);
  if (!stored) {
    return null;
  }

  try {
    const parsed = JSON.parse(stored) as JoinResponse;
    return {
      ...parsed,
      participant: {
        ...parsed.participant,
        role: parsed.participant.role === "teacher" ? "teacher" : "student",
      },
    } satisfies JoinResponse;
  } catch {
    localStorage.removeItem(`universe:participant:${code}`);
    return null;
  }
}

export function MetaverseClient({ code }: MetaverseClientProps) {
  const firebaseReady = hasFirebaseConfig();
  const [joinInfo, setJoinInfo] = useState<JoinResponse | null>(null);
  const [joinInfoStatus, setJoinInfoStatus] = useState<"checking" | "ready">("checking");
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [focusedPlanet, setFocusedPlanet] = useState<PlanetTrack | null>(null);
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [error, setError] = useState("");
  const [teacherBusyKey, setTeacherBusyKey] = useState("");
  const lastMoveSentRef = useRef(0);
  const isMountedRef = useRef(false);
  const currentSession = roomState?.session ?? joinInfo?.session ?? null;
  const sessionActive = currentSession?.status === "active";
  const { status: audioStatus } = usePlanetAudio(sessionActive ? focusedPlanet : null, audioEnabled);

  const self = useMemo<Participant | null>(() => {
    if (!joinInfo) {
      return null;
    }

    if (!roomState) {
      return joinInfo.participant;
    }

    return roomState.participants.find((participant) => participant.id === joinInfo.participant.id) ?? null;
  }, [joinInfo, roomState]);

  const peers = useMemo(() => {
    if (!joinInfo || !roomState) {
      return [];
    }

    return roomState.participants.filter(
      (participant) => participant.id !== joinInfo.participant.id,
    );
  }, [joinInfo, roomState]);

  const participantCount = roomState?.participants.length ?? (self ? 1 : 0);
  const studentCount = (roomState?.participants ?? []).filter(
    (participant) => participant.role !== "teacher",
  ).length;
  const chatOpen = currentSession?.chatOpen ?? true;
  const isTeacherMode = (self ?? joinInfo?.participant)?.role === "teacher";
  const chatDisabledMessage = !sessionActive
    ? "수업 세션이 종료되어 채팅이 잠시 멈췄습니다."
    : "교사가 채팅을 잠가두었습니다.";
  const visibleMessages = chatOpen || isTeacherMode ? roomState?.messages ?? [] : [];

  const fetchState = useCallback(async () => {
    const response = await fetch(`/api/sessions?code=${encodeURIComponent(code)}`, {
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error("세션 상태를 불러오지 못했습니다.");
    }

    const state = (await response.json()) as RoomState;
    setRoomState(state);
  }, [code]);

  useEffect(() => {
    isMountedRef.current = true;
    const joinInfoTimer = window.setTimeout(() => {
      if (!isMountedRef.current) {
        return;
      }

      setJoinInfo(readStoredJoinInfo(code));
      setJoinInfoStatus("ready");
    }, 0);

    return () => {
      isMountedRef.current = false;
      window.clearTimeout(joinInfoTimer);
    };
  }, [code]);

  useEffect(() => {
    if (!joinInfo) {
      return;
    }

    if (firebaseReady) {
      const unsubscribe = subscribeFirebaseRoom(
        code,
        (state) => {
          if (isMountedRef.current) {
            setRoomState(state);
            setError("");
          }
        },
        (caught) => {
          if (isMountedRef.current) {
            setError(
              caught instanceof Error ? caught.message : "세션 상태를 불러오지 못했습니다.",
            );
          }
        },
      );

      return () => {
        unsubscribe?.();
      };
    }

    const firstFetch = window.setTimeout(() => {
      void fetchState().catch((caught) => {
        if (isMountedRef.current) {
          setError(caught instanceof Error ? caught.message : "세션 상태를 불러오지 못했습니다.");
        }
      });
    }, 0);

    const timer = window.setInterval(() => {
      void fetchState().catch(() => undefined);
    }, 900);

    return () => {
      window.clearTimeout(firstFetch);
      window.clearInterval(timer);
    };
  }, [code, fetchState, firebaseReady, joinInfo]);

  const handleMove = useCallback(
    (snapshot: MoveSnapshot) => {
      if (!joinInfo || !sessionActive) {
        return;
      }

      const now = performance.now();
      setRoomState((current) => {
        if (!current) {
          return current;
        }

        return {
          ...current,
          participants: current.participants.map((participant) =>
            participant.id === joinInfo.participant.id
              ? {
                  ...participant,
                  x: snapshot.x,
                  y: snapshot.y,
                  activePlanetId: snapshot.activePlanetId,
                }
              : participant,
          ),
        };
      });

      if (now - lastMoveSentRef.current < 1000) {
        return;
      }
      lastMoveSentRef.current = now;

      if (firebaseReady) {
        void updateFirebaseParticipant(code, joinInfo.participant.id, snapshot).catch(() => undefined);
      } else {
        void fetch("/api/sessions", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            action: "update-participant",
            code,
            participantId: joinInfo.participant.id,
            x: snapshot.x,
            y: snapshot.y,
            activePlanetId: snapshot.activePlanetId,
          }),
        }).catch(() => undefined);
      }
    },
    [code, firebaseReady, joinInfo, sessionActive],
  );

  const handlePlanetFocus = useCallback((planet: PlanetTrack | null) => {
    setFocusedPlanet(planet);
  }, []);

  const handlePlanetClick = useCallback((planet: PlanetTrack) => {
    setFocusedPlanet(planet);
  }, []);

  const handleChatSent = useCallback(
    (message: ChatMessage) => {
      setRoomState((current) => {
        const alreadyAdded = current?.messages.some(
          (currentMessage) => currentMessage.id === message.id,
        );

        if (!current || alreadyAdded) {
          return current;
        }

        return {
          ...current,
          messages: [...current.messages, message].slice(-80),
        };
      });

      if (!firebaseReady) {
        void fetchState().catch(() => undefined);
      }
    },
    [fetchState, firebaseReady],
  );

  const handleSendChat = useCallback(
    async (body: string) => {
      if (!joinInfo || !self) {
        throw new Error("참가자 정보를 찾을 수 없습니다.");
      }

      if (!sessionActive) {
        throw new Error("종료된 세션에서는 채팅을 보낼 수 없습니다.");
      }

      if (!chatOpen && !isTeacherMode) {
        throw new Error("지금은 교사가 채팅을 잠가두었습니다.");
      }

      if (firebaseReady) {
        return sendFirebaseChatMessage({
          code,
          participantId: joinInfo.participant.id,
          displayName: self.displayName,
          body,
        });
      }

      const response = await fetch("/api/sessions", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "chat",
          code,
          participantId: joinInfo.participant.id,
          body,
          recoveryState: roomState,
        }),
      });

      const data = (await response.json()) as { error?: string; message?: ChatMessage };

      if (!response.ok || !data.message) {
        throw new Error(data.error ?? "메시지를 보낼 수 없습니다.");
      }

      return data.message;
    },
    [chatOpen, code, firebaseReady, isTeacherMode, joinInfo, roomState, self, sessionActive],
  );

  const handleTeacherSessionUpdate = useCallback(
    async (
      next: { status?: SessionStatus; chatOpen?: boolean },
      busyKey: string,
    ) => {
      if (!currentSession) {
        return;
      }

      setTeacherBusyKey(busyKey);
      setError("");

      try {
        const nextSession = firebaseReady
          ? await updateFirebaseSessionControls(code, next)
          : await updateLocalRoomSession(code, next);

        setRoomState((current) =>
          current
            ? {
                ...current,
                session: nextSession,
              }
            : current,
        );

        if (!firebaseReady) {
          await fetchState();
        }
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "세션 제어 중 문제가 생겼습니다.");
      } finally {
        setTeacherBusyKey("");
      }
    },
    [code, currentSession, fetchState, firebaseReady],
  );

  const handleTeacherKickParticipant = useCallback(
    async (participant: Participant) => {
      const confirmed = window.confirm(
        `${participant.displayName} 학생을 수업 세션에서 퇴장시키시겠습니까?`,
      );
      if (!confirmed) {
        return;
      }

      setTeacherBusyKey(`kick-${participant.id}`);
      setError("");

      try {
        if (firebaseReady) {
          await removeFirebaseParticipant(code, participant.id);
        } else {
          await removeLocalRoomParticipant(code, participant.id);
          await fetchState();
        }
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "학생을 퇴장시키지 못했습니다.");
      } finally {
        setTeacherBusyKey("");
      }
    },
    [code, fetchState, firebaseReady],
  );

  useEffect(() => {
    if (!joinInfo || !roomState) {
      return;
    }

    const isStillJoined = roomState.participants.some(
      (participant) => participant.id === joinInfo.participant.id,
    );

    if (!isStillJoined) {
      localStorage.removeItem(`universe:participant:${code}`);
    }
  }, [code, joinInfo, roomState]);

  if (joinInfoStatus === "checking") {
    return (
      <main className="room-fallback">
        <div className="section-heading">
          <p className="eyebrow">입장 확인</p>
          <h1>수업 공간을 준비하고 있습니다</h1>
          <p>브라우저에 저장된 참가자 정보를 확인하는 중입니다.</p>
        </div>
      </main>
    );
  }

  if (!joinInfo) {
    return (
      <main className="room-fallback">
        <div className="section-heading">
          <p className="eyebrow">입장 정보 필요</p>
          <h1>학생 입장을 먼저 진행해주세요</h1>
          <p>현재 브라우저에 세션 참가자 정보가 없습니다.</p>
        </div>
        <Link className="primary-action" href={`/join?code=${code}`}>
          <LogOut size={20} aria-hidden="true" />
          입장 화면으로 이동
        </Link>
      </main>
    );
  }

  if (roomState && !self) {
    return (
      <main className="room-fallback">
        <div className="section-heading">
          <p className="eyebrow">입장 종료</p>
          <h1>
            {joinInfo.participant.role === "teacher"
              ? "교사 모드 연결이 종료되었습니다"
              : "교사가 이 학생 입장을 종료했습니다"}
          </h1>
          <p>
            {joinInfo.participant.role === "teacher"
              ? "교사 페이지에서 다시 세션을 열고 교사 모드로 재입장해주세요."
              : "다시 참여하려면 세션코드를 확인한 뒤 새로 입장해주세요."}
          </p>
        </div>
        <Link className="primary-action" href={joinInfo.participant.role === "teacher" ? "/teacher" : `/join?code=${code}`}>
          <LogOut size={20} aria-hidden="true" />
          {joinInfo.participant.role === "teacher" ? "교사 페이지로 이동" : "다시 입장하기"}
        </Link>
      </main>
    );
  }

  const activeSelf = self ?? joinInfo.participant;
  const activeTrack = sessionActive && focusedPlanet ? PLANET_BY_ID[focusedPlanet.id] : null;

  return (
    <main className="metaverse-shell">
      <header className="room-header">
        <Link href="/" className="room-brand">
          우주 음악 메타버스
        </Link>
        <div className="room-meta">
          <span>
            <Wifi size={16} aria-hidden="true" />
            {code}
          </span>
          <span>{isTeacherMode ? `학생 ${studentCount}명` : `${participantCount}명 접속`}</span>
        </div>
      </header>

      {!sessionActive ? (
        <div className="room-session-banner" role="status">
          수업 세션이 종료되었습니다. 교사가 다시 열기 전까지 이동과 채팅이 멈춥니다.
        </div>
      ) : !chatOpen ? (
        <div className="room-session-banner subtle" role="status">
          교사가 학생 채팅을 잠가두었습니다. 감상은 계속할 수 있습니다.
        </div>
      ) : null}

      <section
        className={isTeacherMode ? "metaverse-stage teacher-mode" : "metaverse-stage"}
        aria-label="우주 메타버스"
      >
        <UniverseCanvas
          interactive={sessionActive}
          self={activeSelf}
          peers={peers}
          messages={visibleMessages}
          onMove={handleMove}
          onPlanetFocus={handlePlanetFocus}
          onPlanetClick={handlePlanetClick}
        />

        <div className="listening-panel">
          <div className="panel-title">
            <Headphones size={19} aria-hidden="true" />
            <h1>감상 상태</h1>
          </div>
          {!sessionActive ? (
            <>
              <p className="eyebrow">수업 종료</p>
              <strong>교사가 세션을 종료했습니다.</strong>
              <p>다시 시작되면 이동과 채팅을 이어서 사용할 수 있습니다.</p>
            </>
          ) : activeTrack ? (
            <>
              <p className="eyebrow">{activeTrack.name}</p>
              <strong>{activeTrack.trackTitle}</strong>
              <p>{activeTrack.note}</p>
            </>
          ) : (
            <>
              <p className="eyebrow">이동 중</p>
              <strong>행성 가까이 가면 음악이 시작됩니다.</strong>
              <p>방향키, WASD, 클릭 또는 터치로 움직일 수 있습니다.</p>
            </>
          )}

          <button
            className={audioEnabled ? "audio-toggle enabled" : "audio-toggle"}
            type="button"
            disabled={!sessionActive}
            onClick={() => setAudioEnabled((enabled) => !enabled)}
          >
            {audioEnabled ? (
              <Volume2 size={19} aria-hidden="true" />
            ) : (
              <Music2 size={19} aria-hidden="true" />
            )}
            {audioEnabled ? "오디오 켜짐" : "오디오 켜기"}
          </button>
          <p className="audio-status">
            상태:{" "}
            {!sessionActive
              ? "세션 종료"
              : audioStatus === "playing"
              ? "재생 중"
              : audioStatus === "blocked"
                ? "브라우저가 재생을 막았습니다. 오디오 버튼을 다시 눌러주세요."
                : audioStatus === "locked"
                  ? "대기"
                  : "정지"}
          </p>
        </div>

        {isTeacherMode && currentSession && roomState ? (
          <TeacherRoomPanel
            busyKey={teacherBusyKey}
            participants={roomState.participants}
            session={currentSession}
            onEndSession={() => {
              const confirmed = window.confirm(
                "세션을 종료하면 학생 이동과 채팅이 즉시 멈춥니다. 계속하시겠습니까?",
              );
              if (!confirmed) {
                return;
              }

              void handleTeacherSessionUpdate({ status: "ended" }, "session-toggle");
            }}
            onKickParticipant={(participant) => {
              void handleTeacherKickParticipant(participant);
            }}
            onReopenSession={() => {
              void handleTeacherSessionUpdate(
                { status: "active", chatOpen: true },
                "session-toggle",
              );
            }}
            onToggleChat={() => {
              void handleTeacherSessionUpdate(
                { chatOpen: !currentSession.chatOpen },
                "chat-toggle",
              );
            }}
          />
        ) : null}

        <ChatPanel
          disabled={!sessionActive || (!chatOpen && !isTeacherMode)}
          disabledMessage={chatDisabledMessage}
          messages={visibleMessages}
          onSend={handleSendChat}
          onSent={handleChatSent}
        />
      </section>

      {error ? <p className="room-error">{error}</p> : null}
    </main>
  );
}

async function updateLocalRoomSession(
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

async function removeLocalRoomParticipant(code: string, participantId: string) {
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
