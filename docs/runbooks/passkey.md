# 런북: 승인 패스키 (시제품, W0-5)

DS-04. 승인 인증기는 PC 밖의 휴대폰 2대다. 기본은 iPhone(iCloud 키체인), 예비는 Android(Google 비밀번호 관리자)다(본문 5.8절).
이 런북은 W0-5 시제품 절차다. Phase 1(PR 16)에서는 승인 페이지가 `fw-approve` 서비스로 돌고, 키를 효력 있게 하는 단계는
`sudo -u fw-publish fw-executor credential accept`(OS 비밀번호)로 바뀐다.

## 준비

- PC와 휴대폰 모두 블루투스와 인터넷이 켜져 있어야 한다. 하이브리드 서명은 Apple·Google 중계 서버를 거친다.
- 승인에 쓰는 PC 브라우저 프로필에는 예비 휴대폰의 Google 계정으로 로그인하지 않는다(본문 5.8절 4번).
- 휴대폰의 사설 DNS(광고 차단 DNS), VPN, 광고 차단 앱을 끈다. Google·Apple 중계 서버가 막히면 QR 뒤 휴대폰에 "문제가 발생했습니다. 다른 기기에서 프로세스를 다시 시작하여…"가 뜬다(W0-5에서 Android 사설 DNS로 확인).
- 7710 포트가 비어 있는지 본다: `ss -ltn | grep :7710` (출력이 없어야 한다).
- 명령은 저장소 루트에서 실행한다. `D`는 시제품 파일 폴더다.

```bash
export D=~/fw-w05-approve                             # 두 터미널 모두에서 실행한다
node apps/approval-web/src/cli.ts serve --dir "$D"      # 터미널 1: 끝날 때까지 켜 둔다
```

## 등록 (휴대폰마다 한 번)

1. 터미널 2: `node apps/approval-web/src/cli.ts register --dir "$D" --label "iPhone (iCloud 키체인)"`.
   출력된 `http://localhost:7710/register/...` 주소는 10분 동안 한 번만 쓸 수 있다.
2. Windows 브라우저(Chrome 또는 Edge)로 주소를 연다. 화면 아래 줄에 "보안 컨텍스트: 예"가 보여야 한다.
3. "패스키 만들기"를 누른다. 브라우저가 저장 위치를 물으면 **"다른 기기 사용" 또는 "iPhone, iPad 또는 Android 기기"**를 고른다.
   Windows Hello(이 PC)에 저장하지 않는다(본문 5.8절 1번).
4. 화면의 QR 코드를 휴대폰 카메라로 찍고, 휴대폰에서 Face ID·지문으로 확인한다.
5. 브라우저에 지문(16자)과 `accept <후보 ID>`가 나온다. 터미널 2에서:
   `node apps/approval-web/src/cli.ts accept --dir "$D" <후보 ID>`. 터미널의 지문이 브라우저와 같을 때만 `yes`를 입력한다.
6. Android도 `--label "Android (Google 비밀번호 관리자)"`로 1~5를 반복한다.

## 승인 시험

1. `node apps/approval-web/src/cli.ts sample --dir "$D"`. 출력된 `/a/apr_...` 주소를 브라우저로 연다.
2. 내용을 확인하고 "휴대폰 패스키로 승인"을 누른다. QR 코드나 휴대폰 알림이 오면 휴대폰에서 확인한다.
3. "서명이 저장되었습니다"가 나오면 `node apps/approval-web/src/cli.ts check --dir "$D" apr_...`를 실행한다.
   기대 출력: `stored assertion: ok`, `one byte changed in the signature: APV_SIGNATURE`, 종료 코드 0.

## 기록할 것 (`apps/approval-web/results.md`)

- 브라우저 이름과 버전, 화면 아래 줄 전체(보안 컨텍스트, getPublicKey, getAuthenticatorData) → OQ-01, OQ-02
- 휴대폰마다: 등록 성공 여부, 지문 일치, 오류 문구가 있으면 그대로 → OQ-05
- `check` 출력 → AC-6
- 7700·7710 포트 점유 여부 → OQ-04

## 폐기와 정리

- 시제품: `$D/credentials.json`에서 그 항목을 지운다. Phase 1부터는 `sudo -u fw-publish fw-executor credential revoke <자격증명 ID>`(본문 5.7절).
- 시험이 끝나면 휴대폰의 시험 패스키를 지운다. iPhone: 설정 → 암호 → `localhost`. Android: Google 비밀번호 관리자 → `localhost`.
- `rm -rf "$D"`.
- 휴대폰을 잃으면 그 자격증명을 폐기하고 남은 휴대폰으로 승인한다. 둘 다 잃으면 OS 비밀번호로 새 기기를 등록한다(본문 5.8절 7번).
