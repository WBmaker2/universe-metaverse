import { hasFirebaseConfig } from "@/lib/firebase/config";

/**
 * 서버 메모리 세션 API에는 교사 확인이 없으므로 로컬 개발 서버에서만 엽니다.
 * 운영 환경의 세션은 Firebase 로그인과 Realtime Database 규칙이 보호합니다.
 * 요청을 거절해야 하면 응답을, 처리해도 되면 null을 돌려줍니다.
 */
export function rejectOutsideLocalDemo() {
  if (process.env.NODE_ENV !== "production" && !hasFirebaseConfig()) {
    return null;
  }

  return Response.json(
    {
      code: "local-demo-disabled",
      error: "이 서버에서는 로컬 데모 세션을 사용할 수 없습니다. Firebase 설정을 확인해주세요.",
    },
    { status: 404 },
  );
}
