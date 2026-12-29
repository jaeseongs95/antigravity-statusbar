import { RENDERER_ENUMS as E } from './enums.mjs';

/**
 * Self-contained localization & formatting module for the AddonManifest.v4 inline statusbar (SRP).
 *
 * @param {'ko' | 'en'} [initialLocale='ko']
 * @returns {Readonly<{
 *   getLocale: () => 'ko' | 'en',
 *   setLocale: (next: string) => 'ko' | 'en',
 *   t: () => Record<string, string>,
 *   formatTokens: (n: number | null | undefined) => string,
 *   formatTemplate: (tpl: string, vars?: Record<string, unknown> | null) => string,
 *   localizeBreakdownLabel: (rawLabel: string) => string,
 *   formatLocalTimeHHMM: (raw: string | null | undefined) => string,
 *   formatLocalDateTime: (raw: string | null | undefined) => string,
 * }>}
 */
export function createInlineI18n(initialLocale = E.LOC.KO) {
  const RAW = `
connecting|Statusbar: Connecting…|상태바: 연결 중…
reconnecting|Statusbar: Reconnecting…|상태바: 재연결 중…
standby|Statusbar: Waiting for Sidecar…|상태바: Sidecar 연결 대기 중…
bridgeError|Statusbar error ({code})|상태바 오류 ({code})
reloadNow|Reload|새로고침
ctx|Ctx|컨텍스트
cache|Cache|캐시
quota|Quota|할당량
quota5h|5h Limit|5시간 한도
quotaWeekly|Weekly|주간한도
quotaOther|Quota|할당량
quotaReset|Reset|초기화
softLimit|Limit Reached|한도 도달
autoCompacting|Auto-compacting…|자동 컴팩션 중…
autoCompactDeferred|Compact pending|압축 대기
autoResuming|Resuming…|자동 재개 중…
compactingBadge|Compacting…|컴팩션 중…
compact|compact|compact
compacting|…|…
compactSent|Compaction requested|컴팩션 요청됨
compactInProgress|Compaction already in progress|이미 컴팩션 진행 중
compactFail|Compaction failed|컴팩션 실패
compactError|Compaction failed: {msg}|컴팩션 실패: {msg}
compactAgainConfirmTitle|Already Compacted|이미 압축된 대화
compactAgainConfirmMsg|This conversation was just compacted with no new messages since. Run /compact again?|방금 컨텍스트 압축을 마친 대화이며 이후 새 메시지가 없습니다. 다시 /compact를 실행할까요?
compactAgainConfirmBtn|Run Again|다시 압축
noActiveSession|No active session found|활성 세션을 찾을 수 없습니다.
settingsTitle|Statusbar|상태바
tabContext|Context|컨텍스트
tabSettings|Settings|설정
contextUsageTitle|Context Usage|컨텍스트 사용량
compactionSettingsTitle|Compaction|컴팩션 설정
breakdownTitle|Token Breakdown|토큰 구성
breakdownEmpty|No token breakdown available yet.|표시할 토큰 구성 데이터가 아직 없습니다.
limitTitle|Context Limit|컨텍스트 한도
limitHint|Session limit applies to this chat only. Auto-compacts when reached.|현재 세션에만 우선 적용되며, 한도 도달 시 자동 /compact를 실행합니다.
globalLimitBtn|Manage Limits →|전역·모델별 한도 관리 →
globalLimitSettingsBtn|Manage Limits|한도 관리
backToSettings|← Back to Settings|← 설정으로 돌아가기
globalLimitsSummary|Default {defaultVal} · {modelCount} model(s)|일괄 기본값 {defaultVal} · 모델별 {modelCount}개
globalModalTitle|Global Context Limits|전역 컨텍스트 한도
priorityLabel|Priority|우선순위
priorityHint|Priority: This session > Per-model global > All-models default > Host default|우선순위: 현재 세션 > 모델별 전역 > 일괄 전역 > 호스트 기본값
sessionOverrideWarning|This session has its own limit ({val}), overriding global settings.|현재 세션 개별 한도({val})가 전역 설정보다 우선 적용 중입니다.
clearSessionLimit|Clear session limit|세션 한도 해제
globalDefaultCardTitle|All-Models Default|일괄 전역 기본값
globalDefaultCardHint|Applied when neither session nor per-model limit is set.|세션·모델별 한도가 없는 모든 대화에 공통 적용됩니다.
globalDefaultCurrent|Saved: {val}|적용 중: {val}
globalDefaultUnset|Host default|호스트 기본값 사용 중
modelLimitsCardTitle|Per-Model Limits|모델별 전역 한도
modelLimitsCardHint|Overrides the all-models default for matching models.|일괄 기본값보다 우선하며 해당 모델 세션에 적용됩니다.
useCurrentModel|Current model|현재 모델
modelNamePlaceholder|Model name (e.g. Gemini 4 Neon (High))|모델명 (예: Gemini 4 Neon (High))
selectPreset|Preset|프리셋
defaultPresetChip|Default|기본값
modelEmpty|No per-model limits configured yet.|등록된 모델별 전역 한도가 없습니다.
invalidModelName|Enter a valid model name (1–128 characters).|모델명을 1~128자로 입력하세요.
editBtn|Edit|수정
autoCompactError|Auto-compact failed: {msg}|자동 컴팩션 실패: {msg}
autoCompactLabel|Auto /compact on limit|한도 도달 시 자동 /compact
autoCompactRunningModeLabel|When limit hits mid-turn|작업 중 한도 도달 시
autoCompactModeResume|Compact & resume|즉시 압축 후 재개
autoCompactModeDefer|Wait until idle|턴 완료 후 압축
compactSilentNote|Sends pure /compact only so the agent never spends extra tokens replying.|순수 /compact만 전송해 요약 직후 불필요한 응답 토큰을 막습니다.
save|Save|저장
reset|Reset|초기화
limitPlaceholder|32,000 – 980,000|32,000 ~ 980,000 직접 입력
hostDefault|Host default|호스트 기본값
scopeSession|This session|현재 세션
scopeDefault|Global default|일괄 전역
apply|Apply|적용
applied|Saved|저장되었습니다.
appliedClamped|Saved ({val}) — clamped to model max ({max})|{val} 저장됨 (모델 최대 {max}로 제한 적용)
appliedMaskedBySession|Global default saved ({val}). Current session still uses its own limit ({sessionVal}).|전역 기본값({val}) 저장됨 · 현재 세션은 개별 한도({sessionVal})가 우선 적용 중입니다.
limitStatusNormal|Active: {eff} ({source}) · Model max {max}|적용 중: {eff} ({source}) · 모델 최대 {max}
limitStatusMaxOnly|Model max {max}|모델 최대 {max}
limitStatusClamped|Set {custom} → clamped to model max {max}|{custom} 설정됨 → 모델 최대 {max}로 제한 적용됨
sourceSession|This session|현재 세션
sourceModel|Model global|모델별 전역
sourceDefault|Global default|일괄 전역
sourceHost|Host default|호스트 기본값
overModelMax|over {max} max|최대 {max} 초과
invalidLimit|Enter 32,000–980,000 or leave blank for host default.|32,000~980,000 사이 숫자 또는 비움(기본값)을 입력하세요.
steps|Steps|스텝
runtimeModelLabel|Active: {model}|실행: {model}
model|Model|모델
close|Close|닫기
stale|stale|오래됨
addonsTitle|Attached Add-ons|연결된 애드온
addonEmpty|No add-ons attached. Ask an agent to attach a button.|연결된 애드온이 없습니다. 에이전트에게 버튼 추가를 요청하세요.
addonLinked|Auto-linked|자동 연동
addonOn|ON|켜짐
addonOff|OFF|꺼짐
delBtn|Remove|삭제
cmdSent|Sent|전송됨
cmdFail|Failed|전송 실패
remoteSetupNeeded|Statusbar: Host Bridge Offline|상태바: Host Bridge 미연결
remoteBridgeTitle|Remote Host Bridge|원격 호스트 브리지
remoteBridgeBadgeConnected|Host Bridge Connected|Host Bridge 연결됨
remoteBridgeBadgeStandby|Host Bridge Connected · Sidecar Standby|Host Bridge 연결됨 · Sidecar 대기
remoteBridgeBadgeOffline|Host Bridge Offline|Host Bridge 미연결
remoteBridgeGuideDisconnected|Open Addon Manager (or the Addons drawer) → Host Bridge to connect your desktop host.|애드온 관리(또는 Addons 드로어) → 호스트 브리지 탭에서 데스크톱 호스트를 연결하세요.
remoteBridgeStatusConnected|Connected to the desktop Sidecar via the Native Host Remote Bridge.|Native Host 원격 브리지를 통해 데스크톱 Sidecar에 연결되었습니다.
remoteBridgeStatusConnectedWithHost|Connected to the desktop Sidecar via Native Host Remote Bridge ({url}).|Native Host 원격 브리지({url})를 통해 데스크톱 Sidecar에 연결되었습니다.
remoteBridgeStatusStandby|Host Bridge is connected, but the desktop Sidecar is not ready yet. Launch Antigravity on your desktop.|Host Bridge는 연결되었으나 데스크톱 Sidecar가 아직 준비되지 않았습니다. 데스크톱에서 Antigravity를 실행하세요.
remoteBridgeStatusUnreachable|Unable to reach the desktop Sidecar via Host Bridge. Check that the desktop Sidecar is running.|Host Bridge를 통해 데스크톱 Sidecar에 연결할 수 없습니다. 데스크톱 Sidecar 실행 상태를 확인하세요.
remoteBridgeOpenBtn|Connect Host Bridge|Host Bridge 연결 열기
remoteBridgeManageBtn|Host Bridge Settings|Host Bridge 설정
remoteBridgeOpenFailed|Unable to open Host Bridge dialog.|Host Bridge 설정 창을 열 수 없습니다.
updatesTitle|Updates|업데이트
updateCheckBtn|Check for Updates|업데이트 확인
updateChecking|Checking…|확인 중…
updateApplyBtn|Update to v{ver}|v{ver} 업데이트
updateApplying|Updating…|업데이트 중…
updateReleaseNotesBtn|Release Notes|릴리즈 노트
updateBadgeUpToDate|Up to date|최신 버전
updateBadgeAvailable|v{ver} available|v{ver} 사용 가능
updateBadgeTrustRequired|Trust approval required|신뢰 승인 필요
updateBadgeHostApproval|Host approval required|호스트 승인 필요
updateBadgeDesktopOnly|Desktop only|데스크톱 전용
updateBadgeError|Check failed|확인 실패
updateSummaryUpToDate|Current v{ver} · Up to date.|현재 v{ver} · 최신 버전입니다.
updateSummaryAvailable|v{cur} → v{latest} available.|v{cur} → v{latest} 업데이트가 있습니다.
updateSummaryHostApproval|v{ver} available · Approve and update in Desktop Settings → Addon Manager.|v{ver} 업데이트 있음 · 데스크톱 설정 → 애드온 관리에서 승인 후 업데이트하세요.
updateSummaryAppliedTrust|v{ver} installed. Approve trust in Extenra and restart Antigravity.|v{ver} 설치됨 · Extenra 신뢰 승인 후 Antigravity를 재시작하세요.
updateSummaryApplied|v{ver} installed. Restart Antigravity to apply.|v{ver} 설치됨 · Antigravity를 재시작하면 적용됩니다.
updateSummaryDesktopOnly|Automatic updates are only available in the desktop app.|자동 업데이트는 데스크톱 앱에서만 지원됩니다.
updateSummaryRateLimited|Update request is rate-limited. Try again in a moment.|업데이트 요청이 일시 제한되었습니다. 잠시 후 다시 시도하세요.
updateSummaryUserGesture|Click the update button directly to run an update.|업데이트 버튼을 직접 클릭해 실행하세요.
updateSummaryError|Update check failed ({reason}).|업데이트 확인 실패 ({reason}).
updateLastChecked|Last checked {time}|마지막 확인 {time}
updateCheckDoneUpToDate|Already on the latest version (v{ver}).|이미 최신 버전(v{ver})입니다.
updateCheckDoneAvailable|Update available: v{ver}|새 업데이트가 있습니다: v{ver}
updateApplyFailed|Update failed ({reason}).|업데이트 실패 ({reason}).
cancelBtn|Cancel|취소
addonRemoveConfirmTitle|Remove Custom Button|커스텀 버튼 삭제
addonRemoveConfirmMsg|Remove "{name}" from the statusbar?|상태바에서 "{name}" 버튼을 삭제할까요?
backupTitle|Settings Backup|설정 백업
exportSettingsBtn|Export JSON|설정 내보내기
importSettingsBtn|Import JSON|설정 가져오기
settingsExported|Settings exported.|설정을 내보냈습니다.
settingsExportFailed|Failed to export settings.|설정 내보내기에 실패했습니다.
settingsImported|Settings imported.|설정을 가져왔습니다.
settingsImportFailed|Failed to import settings.|설정 가져오기에 실패했습니다.
settingsImportInvalid|Invalid settings JSON file.|올바른 설정 JSON 파일이 아닙니다.
copySummaryBtn|Copy Summary|요약 복사
summaryCopied|Status summary copied.|상태 요약을 복사했습니다.
summaryCopyFailed|Failed to copy summary.|요약 복사에 실패했습니다.
genericError|Error|오류
redactedFallback|[REDACTED]|[가려짐]
`.trim();

  const STRINGS = { en: {}, ko: {} };
  for (const row of RAW.split('\n')) {
    const [k, enVal, koVal] = row.split('|');
    STRINGS.en[k] = enVal;
    STRINGS.ko[k] = koVal;
  }

  const KO_BREAKDOWN_LABELS = new Map([
    ['System', '시스템'],
    ['System Prompt', '시스템 프롬프트'],
    ['Chat Messages', '대화 메시지'],
    ['User Messages', '사용자 메시지'],
    ['Assistant Messages', '응답 메시지'],
    ['Tools', '도구'],
    ['Tool Results', '도구 결과'],
    ['Files / Context', '파일 · 컨텍스트'],
    ['Thoughts', '사고 과정'],
    ['Other', '기타'],
  ]);

  let locale = initialLocale === E.LOC.EN ? E.LOC.EN : E.LOC.KO;

  function getLocale() {
    return locale;
  }

  function setLocale(next) {
    if (next === E.LOC.KO || next === E.LOC.EN) {
      locale = next;
    }
    return locale;
  }

  function t() {
    return locale === E.LOC.EN ? STRINGS.en : STRINGS.ko;
  }

  function formatTokens(n) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '--';
    if (n >= 1000000) return `${(n / 1000000).toFixed(2)}M`;
    if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
    return String(Math.round(n));
  }

  function formatTemplate(tpl, vars) {
    const map = vars && typeof vars === 'object' ? vars : null;
    return String(tpl || '').replace(/\{(\w+)\}/g, (_, k) =>
      map && Object.hasOwn(map, k) ? String(map[k]) : '',
    );
  }

  function localizeBreakdownLabel(rawLabel) {
    if (locale === E.LOC.KO && KO_BREAKDOWN_LABELS.has(rawLabel)) {
      return KO_BREAKDOWN_LABELS.get(rawLabel);
    }
    return rawLabel;
  }

  function parseValidTimestamp(raw) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    if (!Number.isFinite(ms)) return null;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return null;
    return d;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatLocalTimeHHMM(raw) {
    const d = parseValidTimestamp(raw);
    if (!d) return '';
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function formatLocalDateTime(raw) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    const d = parseValidTimestamp(trimmed);
    if (!d) return trimmed;
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  return Object.freeze({
    getLocale,
    setLocale,
    t,
    formatTokens,
    formatTemplate,
    localizeBreakdownLabel,
    formatLocalTimeHHMM,
    formatLocalDateTime,
  });
}
