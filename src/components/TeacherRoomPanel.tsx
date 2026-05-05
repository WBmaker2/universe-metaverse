"use client";

import { PLANET_BY_ID } from "@/lib/planets";
import type { ClassroomSession, Participant } from "@/lib/types";
import { Lock, LockOpen, Power, RotateCcw, Shield, UserX, UsersRound } from "lucide-react";

type TeacherRoomPanelProps = {
  busyKey: string;
  participants: Participant[];
  session: ClassroomSession;
  onEndSession: () => void;
  onKickParticipant: (participant: Participant) => void;
  onReopenSession: () => void;
  onToggleChat: () => void;
};

export function TeacherRoomPanel({
  busyKey,
  participants,
  session,
  onEndSession,
  onKickParticipant,
  onReopenSession,
  onToggleChat,
}: TeacherRoomPanelProps) {
  const studentParticipants = participants.filter((participant) => participant.role !== "teacher");
  const sessionEnded = session.status === "ended";

  return (
    <aside className="teacher-room-panel" aria-label="교사 전용 제어 패널">
      <div className="panel-title">
        <Shield size={19} aria-hidden="true" />
        <h2>교사 제어</h2>
      </div>

      <div className="teacher-status-pills" aria-label="현재 수업 상태">
        <span className={sessionEnded ? "status-pill ended" : "status-pill active"}>
          {sessionEnded ? "세션 종료" : "세션 진행"}
        </span>
        <span
          className={
            session.chatOpen && !sessionEnded
              ? "status-pill chat-open"
              : "status-pill chat-closed"
          }
        >
          {session.chatOpen && !sessionEnded ? "학생 채팅 열림" : "학생 채팅 잠김"}
        </span>
        <span className="status-pill neutral">
          <UsersRound size={14} aria-hidden="true" />
          학생 {studentParticipants.length}명
        </span>
      </div>

      <div className="teacher-control-buttons single-column">
        <button
          className="secondary-action"
          type="button"
          disabled={busyKey === "chat-toggle" || sessionEnded}
          onClick={onToggleChat}
        >
          {session.chatOpen && !sessionEnded ? (
            <Lock size={18} aria-hidden="true" />
          ) : (
            <LockOpen size={18} aria-hidden="true" />
          )}
          {session.chatOpen && !sessionEnded ? "학생 채팅 잠금" : "학생 채팅 열기"}
        </button>

        {sessionEnded ? (
          <button
            className="primary-action"
            type="button"
            disabled={busyKey === "session-toggle"}
            onClick={onReopenSession}
          >
            <RotateCcw size={18} aria-hidden="true" />
            세션 다시 열기
          </button>
        ) : (
          <button
            className="primary-action danger-action"
            type="button"
            disabled={busyKey === "session-toggle"}
            onClick={onEndSession}
          >
            <Power size={18} aria-hidden="true" />
            세션 종료
          </button>
        )}
      </div>

      <div className="teacher-room-students">
        <div className="teacher-room-students-heading">
          <UsersRound size={18} aria-hidden="true" />
          <h3>학생 현황</h3>
        </div>

        {studentParticipants.length > 0 ? (
          <div className="teacher-room-student-list">
            {studentParticipants.map((participant) => (
              <article className="teacher-room-student-item" key={participant.id}>
                <div className="teacher-room-student-main">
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
                </div>
                <button
                  className="secondary-action teacher-kick-button"
                  type="button"
                  disabled={busyKey === `kick-${participant.id}`}
                  onClick={() => onKickParticipant(participant)}
                >
                  <UserX size={18} aria-hidden="true" />
                  퇴장
                </button>
              </article>
            ))}
          </div>
        ) : (
          <p className="empty-state">현재 메타버스 안에 입장한 학생이 없습니다.</p>
        )}
      </div>
    </aside>
  );
}
