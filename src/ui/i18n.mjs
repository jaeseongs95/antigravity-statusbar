/**
 * Self-contained UI localization dictionary (en / ko).
 * Separated from core error codes with zero vendor references.
 */
const RAW_UI_STRINGS = `
title|Statusbar|상태바
connecting|Connecting|연결 중
connected|Live|실시간
offline|Offline|오프라인
session|Session|세션
modeAuto|Auto|자동
modeManual|Pinned|고정
noSessions|No active sessions|활성 세션 없음
contextWindow|Context Window|컨텍스트 창
sourceHost|Host|호스트
sourceSession|Session Soft|세션 한도
sourceModel|Model Global|모델별 전역
sourceDefault|Default Soft|기본 한도
softLimitExceeded|Soft context limit reached. Run compact to reduce usage.|설정한 소프트 컨텍스트 한도에 도달했습니다. compact 실행을 권장합니다.
compactBtn|compact|compact
compactingBtn|compacting...|압축 중...
contextBtn|context|context
tokenBreakdown|Token Breakdown|토큰 상세 내역
stepsLabel|steps|스텝
modelUnavailable|Model: unavailable|모델: 확인 불가
noBreakdown|Breakdown unavailable|상세 내역 없음
customLimit|Soft Context Limit|소프트 컨텍스트 한도
scopeSession|This session|현재 세션
scopeDefault|Default|전체 기본값
presetHostDefault|Host default|호스트 기본값
applyBtn|Apply|적용
limitSaved|Limit updated.|한도가 저장되었습니다.
limitInvalid|Enter an integer between 32,000 and 980,000.|32,000 ~ 980,000 사이의 정수를 입력하세요.
limitSaveFailed|Failed to save limit.|한도 저장에 실패했습니다.
cacheHit|Prompt Cache Hit|프롬프트 캐시 적중률
cacheUnavailable|Cache telemetry unavailable|캐시 정보 없음
quotaTitle|Account Quota|계정 할당량
quotaStale|Stale|캐시됨
quotaUnavailable|Quota unavailable|할당량 정보 없음
compactAccepted|Compaction requested...|컨텍스트 압축 요청됨...
compactCompleted|Compaction completed.|컨텍스트 압축 완료.
compactInProgress|Compaction already in progress.|이미 압축이 진행 중입니다.
compactFailed|Compaction failed.|컨텍스트 압축 요청 실패.
toggleLocaleLabel|KO|EN
resetPrefix|resets|초기화
ariaSession|Session selector|세션 선택
ariaContext|Context usage|컨텍스트 사용량
ariaBreakdown|Context breakdown|컨텍스트 상세 내역
ariaCustomLimit|Custom context limit|소프트 컨텍스트 한도 설정
ariaLimitScope|Limit scope|한도 적용 범위
ariaCache|Prompt cache|프롬프트 캐시
ariaQuota|Account quota|계정 할당량
`.trim();

const uiEn = {};
const uiKo = {};
for (const row of RAW_UI_STRINGS.split('\n')) {
  const [k, enVal, koVal] = row.split('|');
  uiEn[k] = enVal;
  uiKo[k] = koVal;
}

export const UI_LOCALE = Object.freeze({
  EN: 'en',
  KO: 'ko',
});

export const UI_STRINGS = Object.freeze({
  [UI_LOCALE.EN]: Object.freeze(uiEn),
  [UI_LOCALE.KO]: Object.freeze(uiKo),
});

/**
 * @param {string} locale
 * @returns {typeof UI_STRINGS.en}
 */
export function getStrings(locale) {
  return locale === UI_LOCALE.KO ? UI_STRINGS[UI_LOCALE.KO] : UI_STRINGS[UI_LOCALE.EN];
}

/**
 * @param {number | null | undefined} value
 * @returns {string}
 */
export function formatTokenCount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return '--';
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}K`;
  }
  return String(Math.floor(value));
}

/**
 * @param {string | null | undefined} isoString
 * @returns {string}
 */
export function formatResetTime(isoString) {
  if (typeof isoString !== 'string' || !isoString.trim()) {
    return '--';
  }
  const ms = Date.parse(isoString);
  if (!Number.isFinite(ms)) {
    return isoString;
  }
  const diffMs = ms - Date.now();
  if (diffMs <= 0) {
    return '0m';
  }
  const totalMin = Math.ceil(diffMs / 60_000);
  const days = Math.floor(totalMin / (60 * 24));
  const hours = Math.floor((totalMin % (60 * 24)) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}
