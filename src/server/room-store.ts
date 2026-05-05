import { DEFAULT_AVATAR_ID, normalizeAvatarId } from "@/lib/avatars";
import { PLANETS, WORLD_SIZE } from "@/lib/planets";
import { moderateChatMessage } from "@/lib/moderation";
import type {
  ChatMessage,
  ClassroomSession,
  Participant,
  ParticipantRole,
  PlanetId,
  RoomState,
  SessionStatus,
} from "@/lib/types";

type RoomRecord = {
  session: ClassroomSession;
  participants: Map<string, Participant>;
  messages: ChatMessage[];
};

type MemoryStore = {
  rooms: Map<string, RoomRecord>;
};

const SESSION_HOURS = 8;
const STALE_PARTICIPANT_MS = 2 * 60 * 1000;
const MAX_MESSAGES = 80;
const MAX_PARTICIPANTS = 64;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PARTICIPANT_COLORS = [
  "#7dd3fc",
  "#fda4af",
  "#86efac",
  "#fde68a",
  "#c4b5fd",
  "#f0abfc",
  "#67e8f9",
  "#fdba74",
];

const globalForRooms = globalThis as unknown as {
  __universeMetaverseStore?: MemoryStore;
};

const store =
  globalForRooms.__universeMetaverseStore ??
  (globalForRooms.__universeMetaverseStore = {
    rooms: new Map<string, RoomRecord>(),
  });

function isoNow() {
  return new Date().toISOString();
}

function addHours(date: Date, hours: number) {
  return new Date(date.getTime() + hours * 60 * 60 * 1000);
}

function generateSessionCode() {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    let code = "";
    for (let index = 0; index < 6; index += 1) {
      code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }

    if (!store.rooms.has(code)) {
      return code;
    }
  }

  return crypto.randomUUID().slice(0, 6).toUpperCase();
}

function createStartPosition(index: number) {
  const angle = (index / 8) * Math.PI * 2;
  return {
    x: WORLD_SIZE.width / 2 + Math.cos(angle) * 120,
    y: WORLD_SIZE.height / 2 + Math.sin(angle) * 120,
  };
}

function normalizeCode(code: string) {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function sanitizeDisplayName(name: string) {
  return name.trim().replace(/\s+/g, " ").slice(0, 16) || "학생";
}

function sanitizeColor(color: unknown, fallback: string) {
  return typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
}

function safeIsoDate(value: unknown, fallback = isoNow()) {
  if (typeof value !== "string") {
    return fallback;
  }

  return Number.isNaN(Date.parse(value)) ? fallback : value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPlanetId(value: unknown): value is PlanetId {
  return typeof value === "string" && PLANETS.some((planet) => planet.id === value);
}

function normalizeParticipantRole(value: unknown): ParticipantRole {
  return value === "teacher" ? "teacher" : "student";
}

function mergeRoomMessages(existing: ChatMessage[], incoming: ChatMessage[]) {
  const byId = new Map<string, ChatMessage>();

  for (const message of [...existing, ...incoming]) {
    byId.set(message.id, message);
  }

  return [...byId.values()]
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .slice(-MAX_MESSAGES);
}

function pruneRoom(room: RoomRecord) {
  if (
    room.session.status === "active" &&
    Date.parse(room.session.expiresAt) <= Date.now()
  ) {
    room.session = {
      ...room.session,
      status: "ended",
      chatOpen: false,
      endedAt: room.session.endedAt ?? isoNow(),
    };
  }

  const cutoff = Date.now() - STALE_PARTICIPANT_MS;

  for (const [participantId, participant] of room.participants.entries()) {
    if (new Date(participant.lastSeenAt).getTime() < cutoff) {
      room.participants.delete(participantId);
    }
  }
}

export function recoverRoomState(snapshot: unknown, expectedCodeInput?: string) {
  if (!isRecord(snapshot) || !isRecord(snapshot.session)) {
    return false;
  }

  const code = normalizeCode(String(snapshot.session.code ?? ""));
  const expectedCode = expectedCodeInput ? normalizeCode(expectedCodeInput) : code;

  if (!code || code !== expectedCode) {
    return false;
  }

  const session: ClassroomSession = {
    id: typeof snapshot.session.id === "string" ? snapshot.session.id : crypto.randomUUID(),
    code,
    title:
      typeof snapshot.session.title === "string" && snapshot.session.title.trim()
        ? snapshot.session.title.trim().slice(0, 32)
        : "우주 음악 감상 수업",
    teacherName:
      typeof snapshot.session.teacherName === "string" && snapshot.session.teacherName.trim()
        ? snapshot.session.teacherName.trim().slice(0, 18)
        : "선생님",
    status: snapshot.session.status === "ended" ? "ended" : "active",
    chatOpen: snapshot.session.chatOpen !== false,
    createdAt: safeIsoDate(snapshot.session.createdAt),
    expiresAt: safeIsoDate(
      snapshot.session.expiresAt,
      addHours(new Date(), SESSION_HOURS).toISOString(),
    ),
    endedAt:
      typeof snapshot.session.endedAt === "string" && snapshot.session.endedAt.trim()
        ? safeIsoDate(snapshot.session.endedAt)
        : null,
  };

  const room =
    store.rooms.get(code) ??
    ({
      session,
      participants: new Map<string, Participant>(),
      messages: [],
    } satisfies RoomRecord);

  const rawParticipants = Array.isArray(snapshot.participants) ? snapshot.participants : [];
  for (const [index, rawParticipant] of rawParticipants.slice(0, MAX_PARTICIPANTS).entries()) {
    if (!isRecord(rawParticipant) || typeof rawParticipant.id !== "string") {
      continue;
    }

    const existing = room.participants.get(rawParticipant.id);
    const participant: Participant = {
      id: rawParticipant.id,
      sessionCode: code,
      displayName: sanitizeDisplayName(String(rawParticipant.displayName ?? "학생")),
      role: normalizeParticipantRole(rawParticipant.role),
      avatarId: normalizeAvatarId(rawParticipant.avatarId),
      color: sanitizeColor(
        rawParticipant.color,
        PARTICIPANT_COLORS[index % PARTICIPANT_COLORS.length],
      ),
      x: Math.min(
        WORLD_SIZE.width,
        Math.max(
          0,
          typeof rawParticipant.x === "number" ? rawParticipant.x : WORLD_SIZE.width / 2,
        ),
      ),
      y: Math.min(
        WORLD_SIZE.height,
        Math.max(
          0,
          typeof rawParticipant.y === "number" ? rawParticipant.y : WORLD_SIZE.height / 2,
        ),
      ),
      activePlanetId: isPlanetId(rawParticipant.activePlanetId)
        ? rawParticipant.activePlanetId
        : null,
      joinedAt: safeIsoDate(rawParticipant.joinedAt),
      lastSeenAt: safeIsoDate(rawParticipant.lastSeenAt),
    };

    if (!existing || Date.parse(participant.lastSeenAt) >= Date.parse(existing.lastSeenAt)) {
      room.participants.set(participant.id, participant);
    }
  }

  const participantIds = new Set(room.participants.keys());
  const rawMessages = Array.isArray(snapshot.messages) ? snapshot.messages : [];
  const messages: ChatMessage[] = [];

  for (const rawMessage of rawMessages.slice(-MAX_MESSAGES)) {
    if (
      !isRecord(rawMessage) ||
      typeof rawMessage.id !== "string" ||
      typeof rawMessage.participantId !== "string" ||
      typeof rawMessage.body !== "string" ||
      !participantIds.has(rawMessage.participantId)
    ) {
      continue;
    }

    messages.push({
      id: rawMessage.id,
      sessionCode: code,
      participantId: rawMessage.participantId,
      displayName: sanitizeDisplayName(String(rawMessage.displayName ?? "학생")),
      body: rawMessage.body.trim().slice(0, 180),
      createdAt: safeIsoDate(rawMessage.createdAt),
      moderationStatus: rawMessage.moderationStatus === "blocked" ? "blocked" : "allowed",
    });
  }

  room.messages = mergeRoomMessages(room.messages, messages);
  store.rooms.set(code, room);
  return true;
}

export function createSession(input: { teacherName?: string; title?: string }) {
  const now = new Date();
  const code = generateSessionCode();
  const session: ClassroomSession = {
    id: crypto.randomUUID(),
    code,
    title: input.title?.trim() || "우주 음악 감상 수업",
    teacherName: input.teacherName?.trim() || "선생님",
    status: "active",
    chatOpen: true,
    createdAt: now.toISOString(),
    expiresAt: addHours(now, SESSION_HOURS).toISOString(),
    endedAt: null,
  };

  store.rooms.set(code, {
    session,
    participants: new Map<string, Participant>(),
    messages: [],
  });

  return session;
}

export function getRoom(codeInput: string) {
  const code = normalizeCode(codeInput);
  const room = store.rooms.get(code);

  if (!room) {
    return null;
  }

  pruneRoom(room);
  return room;
}

export function getRoomState(codeInput: string): RoomState | null {
  const room = getRoom(codeInput);

  if (!room) {
    return null;
  }

  return {
    session: room.session,
    participants: [...room.participants.values()],
    messages: room.messages,
  };
}

export function joinRoom(
  codeInput: string,
  name: string,
  avatarId: unknown = DEFAULT_AVATAR_ID,
  role: ParticipantRole = "student",
  participantIdInput?: string,
) {
  const room = getRoom(codeInput);

  if (
    !room ||
    room.session.status !== "active" ||
    Date.parse(room.session.expiresAt) <= Date.now()
  ) {
    return null;
  }

  const participantId = participantIdInput?.trim() || crypto.randomUUID();
  const existingParticipant = room.participants.get(participantId);
  const activeParticipants = [...room.participants.values()].filter(
    (participant) => participant.role === role,
  );
  const existingIndex = existingParticipant ? activeParticipants.indexOf(existingParticipant) : -1;
  const participantIndex = existingIndex >= 0 ? existingIndex : activeParticipants.length;
  const position = createStartPosition(participantIndex);
  const participant: Participant = {
    id: participantId,
    sessionCode: room.session.code,
    displayName: sanitizeDisplayName(name),
    role,
    avatarId: normalizeAvatarId(avatarId),
    color: PARTICIPANT_COLORS[participantIndex % PARTICIPANT_COLORS.length],
    x: existingParticipant?.x ?? position.x,
    y: existingParticipant?.y ?? position.y,
    activePlanetId: existingParticipant?.activePlanetId ?? null,
    joinedAt: existingParticipant?.joinedAt ?? isoNow(),
    lastSeenAt: isoNow(),
  };

  room.participants.set(participant.id, participant);

  return {
    session: room.session,
    participant,
  };
}

export function updateParticipant(
  codeInput: string,
  participantId: string,
  input: { x?: number; y?: number; activePlanetId?: PlanetId | null },
) {
  const room = getRoom(codeInput);

  if (!room) {
    return null;
  }

  const participant = room.participants.get(participantId);

  if (!participant) {
    return null;
  }

  const nextX = typeof input.x === "number" ? input.x : participant.x;
  const nextY = typeof input.y === "number" ? input.y : participant.y;
  let activePlanetId: PlanetId | null = participant.activePlanetId;

  const requestedPlanetId = input.activePlanetId;

  if (requestedPlanetId === null) {
    activePlanetId = null;
  } else if (
    typeof requestedPlanetId === "string" &&
    PLANETS.some((planet) => planet.id === requestedPlanetId)
  ) {
    activePlanetId = requestedPlanetId;
  }

  const updated: Participant = {
    ...participant,
    x: Math.min(WORLD_SIZE.width, Math.max(0, nextX)),
    y: Math.min(WORLD_SIZE.height, Math.max(0, nextY)),
    activePlanetId,
    lastSeenAt: isoNow(),
  };

  room.participants.set(participant.id, updated);
  return updated;
}

export function addChatMessage(codeInput: string, participantId: string, body: string) {
  const room = getRoom(codeInput);

  if (!room) {
    return {
      ok: false as const,
      reason: "세션을 찾을 수 없습니다.",
    };
  }

  const participant = room.participants.get(participantId);

  if (!participant) {
    return {
      ok: false as const,
      reason: "참가자 정보를 찾을 수 없습니다.",
    };
  }

  if (room.session.status !== "active") {
    return {
      ok: false as const,
      reason: "종료된 세션에서는 채팅을 보낼 수 없습니다.",
    };
  }

  if (!room.session.chatOpen && participant.role !== "teacher") {
    return {
      ok: false as const,
      reason: "지금은 교사가 채팅을 잠가두었습니다.",
    };
  }

  const moderation = moderateChatMessage(body);

  if (!moderation.allowed) {
    return {
      ok: false as const,
      reason: moderation.reason ?? "메시지를 보낼 수 없습니다.",
    };
  }

  const message: ChatMessage = {
    id: crypto.randomUUID(),
    sessionCode: room.session.code,
    participantId: participant.id,
    displayName: participant.displayName,
    body: moderation.sanitized,
    createdAt: isoNow(),
    moderationStatus: "allowed",
  };

  room.messages = [...room.messages, message].slice(-MAX_MESSAGES);
  participant.lastSeenAt = isoNow();
  room.participants.set(participant.id, participant);

  return {
    ok: true as const,
    message,
  };
}

export function updateRoomSession(
  codeInput: string,
  input: { status?: SessionStatus; chatOpen?: boolean },
) {
  const room = getRoom(codeInput);

  if (!room) {
    return null;
  }

  const nextStatus = input.status ?? room.session.status;
  const now = new Date();
  const nextSession: ClassroomSession = {
    ...room.session,
    status: nextStatus,
    chatOpen:
      nextStatus === "ended"
        ? false
        : typeof input.chatOpen === "boolean"
          ? input.chatOpen
          : room.session.chatOpen,
    expiresAt:
      room.session.status === "ended" && nextStatus === "active"
        ? addHours(now, SESSION_HOURS).toISOString()
        : room.session.expiresAt,
    endedAt:
      nextStatus === "ended"
        ? room.session.endedAt ?? now.toISOString()
        : room.session.status === "ended"
          ? null
          : room.session.endedAt,
  };

  room.session = nextSession;
  return nextSession;
}

export function removeParticipantFromRoom(codeInput: string, participantId: string) {
  const room = getRoom(codeInput);

  if (!room) {
    return null;
  }

  const participant = room.participants.get(participantId);
  if (!participant) {
    return null;
  }

  room.participants.delete(participantId);
  return participant;
}
