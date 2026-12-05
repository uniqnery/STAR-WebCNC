# Star-WebCNC 실행 가이드

## 개발 변경 및 버전별 배포 관리 절차

- 배포 저장 위치는 `output/releases/<제품 버전>/`이며 `SmartThinkingPro-<제품 버전>.exe` 한 개만 제공한다. 이 파일 하나가 신규 설치·업데이트·동일 버전 복구를 처리한다. `설치/`·`업데이트/` 폴더와 Setup/Update 이름의 중복 EXE는 만들지 않는다. 같은 폴더에 `.exe.sha256`, `변경내역.md`, `배포정보.json`, 새 빌드의 `구성파일.json`, 실제 검증 후 `검증결과.json`을 둔다. 업데이트 전용 경량 패치가 아니다.
- 빌드 전 이 문서에 `<!-- release-notes:제품버전 -->`부터 `<!-- /release-notes -->`까지 해당 버전의 변경 내역을 작성한다. 버전 표시는 `installer/product.json`의 숫자 버전과 일치시킨다. 빌드 도구는 이 내용을 `변경내역.md`로 자동 복사하며, 내용이 없거나 버전 폴더가 이미 있으면 빌드를 중단한다. 확정 전 내용도 기존 버전 폴더를 덮어쓰지 말고 새 시험 버전으로 관리한다.
- 변경 내역에는 **직전 기준 버전, 화면/기능별 이전→이후 개선, 수정/추가/제외 사항, 데이터/설정 변환, 지원 이전 버전, 검증 결과와 남은 확인, 복구 방법**을 사람이 읽을 수 있게 작성한다. Git 로그만으로 개선 설명을 대체하지 않는다. 개발 중에는 아래 미배포 변경에 누적하고 배포 범위를 확정할 때 해당 버전 기록으로 옮긴다.
- 기존 `output/installers` 산출물은 과거 보관본이다. `node tools/release-package.cjs --archive-existing`는 기존 EXE의 SHA256을 대조하고 새 버전 폴더로 복사한다. 과거 EXE와 현재 작업 폴더가 일치한다고 가정하지 않으므로 과거 보관본에는 구성 파일 검증 목록을 소급 생성하지 않는다. 원본은 유지한다.
- 배포 규칙의 기준은 `AGENTS.md`(필수 규칙), 이 문서(실행 절차·버전별 검증/복구), `BRIEFING.md`(제품 방향/결정)다. 구현은 `tools/build-installer.cjs`·`tools/release-package.cjs`와 `installer/product.json`·`installer/SmartThinkingPro.iss`에 반영하고 `node --test tools/release-package.test.cjs`로 단일 파일·원본 보존·오류 차단을 검사한다. 단일 파일이어도 빈 환경 신규 설치와 지원 이전 버전 업데이트 검증을 각각 수행하는 원칙은 유지한다.
- 기존 동일 EXE 두 개를 사용자의 명시 요청으로 통합할 때만 `node tools/release-package.cjs --consolidate <버전>`을 사용한다. 원본 전체를 `output/release-archives/<버전>-dual-layout/`에 보존하고 같은 SHA256의 한 파일을 원래 버전 폴더에 둔다. 배포정보의 installerFile은 배포 파일명이며 embeddedInstallerFile은 바이너리 내부의 기존 제작 파일명이다. 내부 product.json/구성파일 해시는 재작성하지 않는다. EXE 코드·설정 묶음 내용이 바뀌는 재빌드는 반드시 새 버전으로 한다.

### 미배포 변경

#### 2026-12-04 개발 이전 자료 준비 결과 — 이 PC 준비 완료 / 데스크톱 구축 전
- 소스/문서와 기존 미푸시 커밋을 GitHub master에 동기화했다. 설치형 EXE는 새로 만들지 않았으며 기존8의 원래 해시를 보존한다. ADMIN-0000은 이번 개발 소스의 초기값이고, 이미 업체에서 변경한 코드와 기존 설치 DB는 변경하지 않았다. 실제 데스크톱의 코드/데이터를 조회하거나 갱신한 작업이 아니다.
- 본사 전용 이전 자료는 이 PC 사용자 Temp의 SmartThinkingPro-Development-20261204 폴더에 준비한다. 정확한 로컬 경로는 output/development-transfer/20261204/transfer-location.json에 기록한다. 웹 프로젝트 안에는 위치 안내만 두고 인증 원문을 추가 복제하지 않는다. Git 오프라인 bundle·STARTUP/BRIEFING·transfer-manifest.json, hq-only의 인증 원본/검증파일, development-env의 새 개발용 .env, release-archive의 기존3~8 배포본/검증문서, untracked-auxiliary의 미등록35개 보조 파일을 구분한다. 임시 폴더 정리 전에 데스크톱으로 복사하고 검증한다.
- 현재 서비스의 실제 .env, 회사 DB/실적/계정/설정, Docker 볼륨·실행 디렉터리·node_modules는 이전 묶음에 넣지 않았다. 개발 DB 비밀번호/JWT 비밀값은 새로 생성했고 HQ 검증값과 원본 코드의 일치를 확인했다. 새 env는 전용 DB/Redis/MQTT·루프백HOST로 검증했으며 파일 경로/해시만 manifest에 넣고 인증값/새 비밀값을 콘솔이나 GitHub에 출력하지 않았다. 기존 미등록 보조 파일은 원래 위치에서도 보존하고 GitHub에 올리지 않았다.
- 검증: 서버 빌드,49개 파일492개 회귀, 실제 분리DB/API69개, 개발Compose/초기화 가드4개 통과. initializer는 도구/문법 및 잘못된 대상 차단을 확인했지만 이 PC에서 실행해 개발DB를 만들지는 않았다. compose config 검사도 기동/이미지 다운로드와 구분한다. demo seed 문법은 실행 없이 확인했다. 데스크톱 Windows10의 도구 설치·clone/npm ci·환경 복사·DB 초기화·로그인·서비스 동시 사용·CNC 시험은 아직 미실시다. 아래 절차로 대상 데스크톱에서 확인한 뒤 이전 완료로 처리한다.

#### 2026-12-04 데스크톱 개발 이전 준비·초기 가입코드 변경 — 소스 반영 / 기존 EXE 미변경
- 초기 업체 코드를 ADMIN-0000으로 변경했다. 이름과 관계없이 USER 가입만 허용하고 관리자/대표 지정은 기존 본사/대표 권한 절차를 유지한다. 이전 고정 코드 STP-START-2026 및 업체가 변경한 코드는 덮어쓰지 않는다. 기존의 미변경16자리hex·업체계정0 조건인 초기 가입 복구는 유지한다. 개발용 구형 demo seed도 동일 initializeCompanyRegistration을 사용하도록 하여 일반코드를 재설정하지 않고, 더 이상 새 관리자 가입코드를 만들지 않는다. seed 자체는 샘플 계정/설비를 만들므로 이전/실고객 DB에는 실행하지 않는다.
- 파일/영향: server/auth/companyRegistration.ts·companyRegistration.test.ts·prisma/seed.ts·tools/verify-user-management.cjs, 선택형 docker/docker-compose.development.yml·docker/.env.development.example·packages/server/.env.development.example, tools/initialize-development-db.cjs·development-isolation.test.cjs 및 기존 문서. 서버 빌드·49개 파일/492개 회귀·실제 분리DB/API69개(새코드USER가입/이전초기코드·업체코드보존 포함)·개발설정/잘못된DB거부4개 검사 통과. 감사 실패 로그는 기존 롤백 시험의 의도된 실패이며 최종 성공 수와 구분한다.
- 현재 EXE2.0.0.8은 fcbba1a의 원래 코드/검증값을 보존한다. ADMIN-0000 변경은 미배포 소스이며 다음 새 버전 전체 빌드에 포함한다. 설치된 데스크톱의 프로그램/DB/업체 가입코드·외부 접속·카메라·Agent는 건드리지 않았다. 이 PC의 기존 .env 및 Docker 서비스도 변경/재시작하지 않았다. 기본 docker-compose.yml은 유지하며 개발 전용 파일만 추가했다.
- 개발 전용 구성은 현재 PC에서 기동하지 않았고 Desktop Windows10의 SDK/실행·DB 초기화/로그인·재부팅은 미검증이다. Docker config와 이름/포트/볼륨/로컬 바인딩 검증만 수행했다. 초기화 도구의 DB 쓰기는 실제 실행하지 않고 잘못된 대상 거부를 검사했다. 기존 작업 소스는 확정 Git 이력으로 복구할 수 있으며 현재 설치본에는 적용하지 않았으므로 설치DB 복원은 필요 없다.

#### 데스크톱 개발 환경 이전 절차 (2026-12-04)

설치형은 직원 공유용으로 유지하고 개발은 별도 Git 체크아웃에서 한다. 아래 명령은 대상 데스크톱의 개발 폴더에서만 실행한다. 현재 설치 폴더·ProgramData/SmartThinkingPro·설치형 DB/볼륨은 개발 작업 대상으로 지정하지 않는다.

1. 이 PC의 검증한 소스/문서를 커밋·GitHub 동기화한다. AGENTS.md는 작업/배포 규칙, BRIEFING.md는 방향·최근 결정, STARTUP.md는 실행·검증·배포 이력이다. 과거 이력을 지우지 않고 최근 결정/미배포 변경을 우선 읽는다.
2. 데스크톱의 설치형 버전·데이터/설정·템플릿 백업을 먼저 확보한다. 회사 가입코드·직원 계정·실적은 설치 DB에 남기고 개발용으로 초기화/복사하지 않는다.
3. Git, 검증 기준 Node24.11.0, .NET8 SDK, Codex를 준비한다. 설치 EXE를 제작할 때는 Inno Setup과 빌드 도구도 준비한다. 도구 버전/WSL/Docker 상태는 해당 데스크톱에서 실제 확인한다.
4. 설치 폴더와 다른 경로(예: C:\Star-WebCNC)에 `git clone https://github.com/uniqnery/STAR-WebCNC.git C:\Star-WebCNC`로 받는다. GitHub가 안 되면 별도 개발 이전 폴더의 STAR-WebCNC.git.bundle로 clone하고 origin을 위 GitHub 주소로 바꾼다. node_modules/dist/publish는 복사하지 않고 `npm ci`로 새로 설치한다.
5. `output/development-transfer/20261204/transfer-location.json`이 안내하는 프로젝트 밖 로컬 이전 폴더의 transfer-manifest.json을 확인한다. hq-only에서 승인된 본사 인증 원본을 검증해 개발 저장소의 docs/private/installation-key.txt에 배치한다. 검증값만 installer의 Git 제외 경로에 두고 이후에는 지정 원본을 직접 참조한다. development-env의 새 개발용 설정은 해당 packages/server/.env·packages/web/.env.local·docker/.env.development.local에 배치한다. 이 폴더는 설치/업데이트 배포본이 아니며 인증정보가 있으므로 본사 개발 PC에만 옮긴다. 실제 기존 .env는 재사용하지 않고 새 비밀값·개발 포트로 준비한다. Git 추적 템플릿2개는 소스에 포함되지만 회사 추가 템플릿/서버 DB는 별도로 확인한다. untracked-auxiliary의 미등록 연구/UI 보조 파일은 별도 보관하고 검토 없이 소스 루트에 합치지 않는다.
6. 과거 배포 EXE·변경내역·메타데이터·검증값은 release-archive/output/releases에서 개발 폴더 output/releases에 복원한다. 준비된3~8 보관본을 유지하고 기존 버전을 덮어쓰지 않는다. 개발 HEAD가 배포 소스보다 앞서 있어도 제품버전8 EXE를 새로 만들면 안 되며 다음 배포는 새 버전과 확정 커밋을 사용한다.
7. 개발 주소는 `http://localhost:5173`, API는 로컬3000, DB/Redis/MQTT는127.0.0.1의17401/17402/17403을 사용한다. 먼저 설치형 실제 포트와 다른 프로그램 점유를 확인하고 충돌 시 설치형을 중지하지 말고 개발 설정을 조정한다. 개발 Docker 프로젝트/네트워크/볼륨은 stp-development로 별도이고 자동 재시작하지 않는다. 쿠키는 포트만으로 분리되지 않으므로 설치형 기본127.0.0.1과 개발 localhost를 구분한다. 설치형도localhost를 사용한다면 개발은 별도 브라우저 프로필을 사용한다.
8. 준비된 개발 env 파일을 확인한 다음 아래 명령으로 개발 서비스와 DB만 준비한다. initialize-development-db는 DB 주소/이름/사용자·Redis/MQTT 포트·로컬HOST·설치 런타임/템플릿 경로를 확인해 다른 대상이면 쓰기 전에 중단한다. 데이터 손실 강제 옵션·demo seed·운영 DB 복원은 실행하지 않는다. 각 도구의 성공을 확인한 뒤 다음 단계로 간다.

```powershell
Set-Location C:\Star-WebCNC
npm ci
docker compose --env-file docker/.env.development.local -f docker/docker-compose.development.yml -p stp-development up -d
node tools/initialize-development-db.cjs
```

서버는 별도 터미널에서 환경 파일을 먼저 읽어 실행한다(상속된 설치용 환경변수를 사용하지 않는다). 처음에는 Agent·start-all 배치를 실행하지 않고, 기본 템플릿/화면·가입/로그인부터 검증한다.

```powershell
Set-Location C:\Star-WebCNC\packages\server
node --env-file=.env --import tsx --watch src/index.ts
```

프런트엔드는 또 다른 터미널에서 로컬 인터페이스로 실행하고 `http://localhost:5173`로 접속한다.

```powershell
Set-Location C:\Star-WebCNC
npm -w @star-webcnc/web run dev -- --host 127.0.0.1
```

9. 개발 DB의 첫 본사 계정은 별도 본사 인증으로 개설한다. 이 단계가 설치형 계정이나 업체 가입코드를 바꾸지 않는다. 개발 자동 시작/설비 Agent는 초기에는 켜지 않는다. 실제 CNC 시험이 필요할 때 해당 설비는 개발·설치 환경 중 한 Agent만 연결하도록 시험 시간과 대상을 정한다. 설치형과 개발용이 같은 설비를 동시에 제어하지 않는다.
10. 데스크톱에서 빌드·검사·로그인·파일/설정 분리 및 설치형의 직원 접속 유지를 확인한 뒤 개발 거점 전환 완료로 기록한다. 이후 개발→자체 시험→확정 커밋→새 버전 통합 EXE→설치형 업데이트 시험→직원 공유 순서다. 이 PC의 원본은 전환 검증 전 삭제하지 않는다.

**대상 데스크톱 구축 결과 — C:\Star-WebCNC (2026-12-04)**

- GitHub master 5951d87을 별도 체크아웃에 복제했다. 개발 전용 도구는 output/dev-tools에 Node 24.11.0, npm 11.6.1, .NET SDK 8.0.428로 준비했다. npm ci와 서버·Web 빌드 성공. 기존 패키지 deprecated, Browserslist 데이터 및 번들 크기 경고가 있었다.
- 신규 비밀값을 Git 제외 설정 파일에 생성했다. stp-development의 별도 네트워크와 네 개 볼륨, 127.0.0.1:17401–17403에서 개발 DB·Redis·MQTT를 기동했다. initialize-development-db.cjs로 개발 DB만 준비했고 tools/development-isolation.test.cjs 4/4 통과. 개발 서버 작업 경로는 packages/server이며 기본 파일·템플릿은 개발 체크아웃을 사용한다.
- localhost:5173 웹/localhost:3000 API 기동, 가입 HTTP 201, 로그인 및 인증 API HTTP 200을 일반 USER 시험 계정으로 확인했다. 개발 호스트만 세션 쿠키를 받았고 설치형 127.0.0.1에는 전송되지 않음을 HTTP 클라이언트로 확인했다. 설치형 2.0.0.6의 로컬 웹과 /health 모두 HTTP 200이며 설치형 Docker 자원과 기존 Agent 3개 실행을 확인했다. 개발 Agent와 start-all은 실행하지 않았다.
- 재기동 시 각 터미널에서 개발용 Node 폴더 output/dev-tools/node-v24.11.0-win-x64를 PATH 앞에 추가한 뒤 위 Compose 및 서버/Web 명령을 사용한다. 이미 준비된 DB에는 초기화 명령을 반복할 필요가 없다. 실행 로그는 output/dev-runtime에 있다. 설치형의 기존 백업 폴더 존재만 확인했으며 새 백업 생성 및 복원 검증은 이번에 수행하지 않았다.
- 본사 이전 자료와 과거 EXE 3~8의 실제 보관 파일은 이 체크아웃에서 확인되지 않았다. HQ 가입용 installer/hq-registration.sha256과 통합 EXE 빌드용 docs/private/installation-key.txt 및 installer/install-key.sha256은 승인된 본사 이전 자료에서 확인한다. 브라우저 로그인 UI, HQ 가입, 직원 외부 접속, 실제 CNC·카메라, EXE 생성·신규 설치·이전 버전 업데이트는 미검증이다. 새 배포본 생성과 운영 업데이트 전 기존 EXE/검증 기록 확보, 설치형 백업 및 복원 점검을 진행한다.


- 개발 모바일 확인은 Tailscale Serve의 비공개 HTTPS 8443을 사용한다. 개발 웹으로 API·WebSocket을 같은 주소에서 프록시하며 개발 쿠키 이름은 로컬 env에서 분리한다. HTTPS 웹·가입·로그인·갱신·인증 WebSocket과 기존 직원용 HTTPS 응답 및 443/10000 경로 보존을 데스크톱에서 확인했다. 휴대폰 실기기 접속은 별도 확인한다. 중지 시 개발 경로에만 tailscale serve --https=8443 off를 실행한다.

#### 본사 인증파일 관리 및 검증

- 정식 원본 경로는 개발 저장소의 docs/private/installation-key.txt이다. 빌드·배포·개발 이전에 같은 원본을 직접 참조하며 output/release-source-* 또는 임시 폴더에 원문을 복사하는 절차를 두지 않는다. 승인된 개발 PC 이전 시에는 수신 파일을 검증해 지정 원본 경로에 배치한다. 다른 사본을 자동 선택하거나 누락된 원본을 임의 재생성하지 않는다.
- 참조 변경이 필요하면 tools/build-installer.cjs, tools/hq-registration.cjs, tools/verify-install-key.cjs, tools/verify-installer.cjs의 입력 경로와 검증 흐름을 확인한다. 변경 범위와 검증 방법을 브리핑한 뒤 승인받아 수정한다. 원문·설치 키·가입 코드를 채팅/로그/명령 출력에 표시하지 않으며 GitHub와 설치·업데이트 EXE에 포함하지 않는다. 기존 사본은 경로와 원본 일치 여부만 확인하며 승인 없이 삭제하거나 덮어쓰지 않는다.
- 릴리스 확인은 원본의 설치 키 및 본사 가입 코드가 각각 기존 검증값과 일치하는지, Git 제외/미추적 상태인지 확인하는 것으로 시작한다. 새 EXE를 생성하면 실제 EXE 추출물을 대상으로 비공개 파일과 키·코드 원문이 제외됐는지 확인하고, 검사 결과와 미검증 항목을 버전별 기록에 남긴다.
- 2026-12-04 새 개발 PC에서 수신본과 지정 원본이 바이트 단위로 일치함을 확인했다. 설치 키 검증, 기존 본사 가입 검증 함수, Git 제외/미추적 검사 모두 통과했다. 수신본은 보존했다. 이 체크아웃의 공개 배포 EXE와 추출 페이로드가 없어 실제 산출물 제외 검사는 미실시다. 당시 도구는 실행 소스 루트를 기준으로 원본을 찾았다. 이 단계에서는 도구 및 EXE를 수정하지 않았다.
- 후속 승인으로 빌드·설치 시험·실제 EXE 추출 검증 도구가 한 원본을 공유하도록 수정했다. 별도 클린 빌드 폴더에서는 PowerShell에서 $env:STP_HQ_SOURCE_ROOT = 'C:\Star-WebCNC'를 설정한다. 지정 경로는 절대 경로이며 원본과 두 검증값을 읽기 전용으로 참조한다. 누락하거나 불일치하면 중단한다. 원본 저장소 자체에서 실행할 때는 변수 없이 해당 저장소 경로를 사용한다.
- 원본 검사 명령은 node tools/verify-install-key.cjs --credentials-only이고, 페이로드 또는 실제 EXE 추출물을 별도로 검사할 때는 node tools/verify-install-key.cjs "<추출 폴더>"를 사용한다. verify-extracted-release.cjs도 런타임 시험 전에 추출물을 검사한다. 비공개 파일과 두 인증 원문의 UTF-8/UTF-16LE 노출 차단, 블록 경계 및 잘못된 검증값 차단을 합성 자료로 검증했고, 실제 원본의 두 검증값과 Git 제외 상태도 다시 확인했다. 분리 회귀 검사와 합쳐 5개 통과했다.
- 이번 작업은 인증 참조 및 검사 도구 변경이다. 실제 신규 EXE 생성·추출 검사·설치 또는 직원용 업데이트는 미실시다.

#### 2026-12-04 2.0.0.8 EXE 구성·PMC 재기동·신규/4·5·6·7 업데이트 검증 완료
- 파일: output/releases/2.0.0.8/SmartThinkingPro-2.0.0.8.exe, 226,435,823 bytes, SHA256 3be1be651854b55914bb9b3434338266964bbc76d7c5a0170a8c12f7da2ec6d4. 확정 소스 fcbba1a482253549a7898716788ac4e595d556fd의 깨끗한 output/release-source-2.0.0.8에서 새 전체 빌드했고 containsUncommittedChanges=false·빌드 후 tracked tree clean 확인.7 EXE SHA7511e6661efa1b69c3eea08894a52aa2ba9c4b2e8e059274dfafb982e748ad2b 그대로 보존했다.
- 구성 검증: 실제 EXE 추출4,530개 구성 해시 전부 일치. Inno 공통 스트림의 product.json/node.exe/update-policy.cjs3개는 같은 EXE의 {tmp} 파일과 같은 SHA임을 확인해 {app} 경로를 재구성했다. 이전 빌드와 파일을 섞지 않았다. 메타데이터·구성·검증·변경내역·SHA는 같은 버전 폴더에 보관한다. 빌드는 Node24.11.0/Inno6.7.4이며 기존 번들/FOCAS nullable/의존성 deprecated 경고는 유지한다.
- 소스/DB 검사: 전체49개 파일491개, 실제 별도Postgres schema 왕복5개 시나리오, Node 배포/아이콘/DB 준비 도구10개 통과. 모의 저장소의 내보내기 필드 전체 왕복 검사로 PMC 외 필드 누락도 감지한다. 운영 DB/설비에 쓰지 않는 시험이며 source변경 전 백업은 rollback-pmc-template-import-20261204에 보존했다.
- 실제 EXE 신규/재기동: output/exe-install-smoke/ad4a2704-30e4-4238-ae3a-850756f32bf6/result.json의9개 시나리오 통과. 빈 초기계정/설비/템플릿/이력, 본사 인증/로그인, 동시refresh, 초기 USER가입/대표지정/코드변경/옛코드차단, Cloudflare 자격정보마스킹/초기비활성에 이어 서버재기동으로 JSON메시지5개 반영, 구형파일의 필드생략 뒤재기동 시5개/UUID보존, 대표가 바꾼가입코드 보존까지 확인했다. 실제Host SELECT1 대기 게이트 통과(최종 신규 fixture retries=0) 후 개별조회로 판정했다.
- 실제 업데이트: 4→8(60bbfb78-9ddf-42eb-8163-7f4c8069c4a3), 5→8(a83c8e87-ec89-458b-87df-4e79ff767a0d), 6→8(68c8453b-b940-44f8-9486-c5c1bb772af8), 7→8(c2545db9-70d7-4b00-9247-24d9a1158aa7) 각11개 통과. 기존빈PMC템플릿에파일5개 반영·UUID/수집키 유지, 계정/비밀번호/기존템플릿/설비/생산이력/파일/설정/포트/설치ID/로그인토큰 보존, 정상종료/재실행, 이전DB dump를 독립DB에 pg_restore한 스키마/데이터 확인.4/5는 원래 배포구성과 같은해시의 기준묶음,6/7은 이전실제EXE추출 기준. 검증용컨테이너는모두종료하고 기존개발서비스7개실행 유지 확인.
- 검사 중 실패/한계: 최초 병렬 신규 fixture b564135f-1ed0-49f2-b6dc-165e3f550f08은 기본7개시나리오 통과후 재기동 뒤독립Prisma연결에서P1001, 최초7 fixture62eff4d3-0c94-414d-97d1-57332c560aaa도 수정전7의최초직접DB조회에서P1001로실패했다. DB OOM/재시작없음을확인했고 TCP성공만으로DB연결을판정할수없었다. 보조진단의셸JS문자열/$변수및상대경로오류는진단스크립트만정정했으며제품원인으로해석하지않았다. pg_isready후 동일패키지클라이언트의실제SQL접속은성공했지만 병렬Host연결의정확한OS/포워딩타이밍원인은미확정이다. 실패로그를보존하고성공으로바꾸지않았다.
- 도구 개선/재검증: tools/wait-test-database.cjs가 첫Host SQL이 실제성공해야진행하며 P1001만최대30초준비대기한다. 인증/스키마/알수없는오류는즉시실패하고지속미연결은 TEST_DB_HOST_READY_TIMEOUT으로실패한다. 새도구3개회귀에서실제SQL성공필수/기타오류차단/한도초과실패를검사했다. 실제신규/7→8은새fixture에서재실행해통과했다. tools/verify-version-update.cjs에빈PMC기존row+파일5개와식별값보존을추가했다. 사후검증도구변경은EXE바이트/제품원본커밋을바꾸지않으며 검증결과.json에각도구SHA를기록했다.5개시험서버동시부하의Host연결안정성은이번완료범위에포함하지않는다.
- 현장/복구: 실제고객PC설치마법사/UAC/바탕화면/재부팅·실제CNC/모바일PMC신호표시는미검증이며 현재데스크톱에는아직미적용이다. 회사템플릿/원문인증정보/독립PC점검EXE/UI시안은제외했다. 제거/초기화없이같은경로로업데이트하고재기동후항목을확인한다. 파일에메시지가있으면반영하지만 이미JSON에서도[]로저장됐다면원본을다시복사해야한다. 기존7과업데이트전프로그램/DB/템플릿백업을보관하며 필요시같은시점으로복구한다. EXE만되돌려이미반영한메시지까지원상복구됐다고보지않는다.

#### 2026-12-04 PMC 메시지 파일 가져오기 누락 수정 — 2.0.0.8 제작 중
- 변경 전: JSON 내보내기는 pmcMessages를 포함하지만 파일→DB create/update 양쪽에서 빠져 신규 데스크톱에는 기본[]가 남았다. 변경 후: packages/server/src/lib/templateSync.ts가 두 경로 모두 제공된 메시지를 반영한다. 필드가 생략된 구형 파일은 신규 템플릿[]·기존 템플릿 원래 메시지 보존, 명시적[]는 삭제 의도로 처리한다. 기존 필수 필드 검사는 유지하고 파일 가져오기에서만 pmcMessages 생략 호환을 적용한다.
- 안전/영향: pmcMessages가 배열이며 항목의 id/pmcAddr/message가 문자열인지 확인한 뒤 upsert한다. 잘못된 타입/null/object는 해당 템플릿 전체 저장 전에 차단한다. 기존 편집 화면의 빈 입력 행은 허용하며 새 주소 범위/내용 제한이나 CNC 쓰기는 추가하지 않는다. 가져오기 외 다른 필드의 기본값·기존 UUID/카운터 수집키·Agent/FOCAS·DB 모델/스키마·권한/가입·카메라·네트워크·자동 시작 정책은 바꾸지 않는다. 파일이 명시한 메시지를 DB에 반영하므로 배포 전 프로그램/DB/템플릿 원본 백업을 유지한다. 실제 고객 파일/DB를 직접 수정하지 않았다.
- 예방 검사: 새 필드 체크리스트에 이 파일의 create/update·export와 왕복 검사를 명시했다. packages/server/tests/templateSync.test.ts의13개에서 원본5개 가져오기·갱신/모든 내보낸 필드의 새DB 왕복·반복 기동·생략/명시적[] 구분·잘못된 타입 차단·다른 필수 필드 검사·빈 입력 행 호환을 검사했다. 서버 빌드·전체49개 파일/491개 회귀·배포/아이콘 Node7개 통과. tools/verify-template-messages.cjs의 실제 분리 Postgres+임시 폴더5개 시나리오 통과(output/pmc_import_verify_89b0f02f0ef2f7297fc6/result.json). tools/verify-extracted-release.cjs에8 이상 실제 설치 프로그램 재기동 후5개 반영/구형 생략 보존/변경된 회사 코드 보존을 추가한다. 운영DB/실설비/MQTT에는 접속하지 않는 시험이다.
- 배포/복구: 기존7 EXE는 덮어쓰지 않고8의 확정 커밋에서 전체 빌드한다. 7에서 복사해 둔 템플릿 파일은8 서버 재기동 때 반영될 수 있으며 실제 파일/DB 확인은 현장에서 한다. 이미 빈 목록으로 저장해 원본 JSON 자체에서도 메시지가 지워진 경우, 이번 수정만으로 원래 메시지를 복원할 수 없어 원본/백업을 사용한다. 코드 변경 전 사본은 agent-runtime/startup/rollback-pmc-template-import-20261204에 보존했다. 신규 설치·지원 이전 버전 업데이트·메시지 반영 및 백업 복원 결과는8 검증결과.json에 구분한다. 현재 데스크톱에는 아직 미적용이다.

#### 2026-12-04 2.0.0.9 통합 EXE 생성 및 격리 검증 완료
- 확정 커밋 a286856683709de02cfc48aee9c1da4c91ac5878에서 새로 빌드했다. EXE 226,462,399바이트, SHA256 7f15ef4ce9a0cde3411719113b595ba4e005e3a180e5c3880c065ec322590cfe. 위치는 output/releases/2.0.0.9이다. 첫 커밋의 EXE는 작업 폴더에 시험 산출물로 보존했다. 개발용 Tailscale/Vite·쿠키 변경은 릴리스에 포함하지 않았다.
- 서버 49개 파일/492개 및 Node 검사 5개 통과. 최종 실제 EXE 압축 무결성, 구성 4530개 해시, 원본 인증파일과 설치 키·HQ 코드 원문 제외를 확인했다. 추출물로 신규 기동·가입·로그인·동시 갱신·PMC 확인, 설치형에서 프로그램 파일 해시만 대조해 구성한 2.0.0.6 기준본에서 업데이트·계정/설비/템플릿/생산 이력 보존·재기동·독립 DB에 실제 복원 확인. 격리 시험에서 Windows 설치 마법사·재부팅·실기기는 미검증이다.
- 초기 검사에서 인증 스캐너 시그니처 변경 후 기존 회귀 호출이 어긋나 테스트를 새 호출 방식에 맞췄다. 클린 소스의 산출물 의존 회귀는 웹/서버 빌드 후 실행해 재검증했다. 첫 EXE 예행 동시 갱신에서 격리 DB P1001이 발생했으며 정확한 타이밍 원인은 확정하지 않았다. 최종 EXE에서 같은 동시 갱신과 격리 시나리오가 통과했다.
- 직원용 업데이트 전 ProgramData의 2026-12-04T10-07-31-059Z 백업에 2.0.0.6 DB·설정·파일을 보존했고 pg_restore 목록 검사를 확인했다. 설치 EXE를 관리자 실행 요청했으며 이 기록 시점에 Windows UAC 대기다. 설치형은 2.0.0.6 / 공개 Health HTTP 200이며, 실제 적용 완료 판정은 설치 후 버전·Health·데이터·외부 접속 비교를 근거로 갱신한다.

#### 모바일 승인 후 무인 업데이트 준비
- 운영 변경 전 읽기 전용 사전 확인에 output/dev-runtime/Test-DeploymentReadiness.ps1 -Version <버전>을 사용한다. EXE SHA256, 깨끗한 커밋, 실제 EXE 추출 및 인증자료 제외, 대상 버전의 격리 신규/업데이트, 백업 완료 기록, 운영 /health를 확인한다. 2.0.0.9 후보에서 통과했으며 운영은 2.0.0.6이다. 실행 시점의 새 백업과 설치 후 상태 검증은 실제 배포 단계에서 별도로 수행한다.
- 2026-12-04 점검 시 운영용 관리자 배포 작업 및 서명 인증서를 확인하지 못했다. 현재 2.0.0.9 EXE는 미서명이고, 설치 런타임이 찾는 Docker CLI는 현재 사용자 프로필에 있으며 해당 사용자가 파일을 바꿀 수 있다. 일반 사용자 쓰기 가능한 개발 폴더의 스크립트·EXE·JSON이나 사용자 프로필의 실행 경로를 관리자 작업에서 직접 사용하지 않는다. 현재 검증 JSON과 SHA256은 빌드 대조 자료이며 관리자 실행 승인 근거는 관리자가 보호하는 경로에 따로 둔다.
- 최초 관리자 설정 시 보호된 실행 경로와 실제 설치를 담당하는 기존 Windows 계정을 사용한다. 설치 프로그램은 실행 계정을 데이터 ACL에 반영하며 HKCU 자동 시작도 계정에 연결된다. Docker 도구 및 실행 탐색 경로를 검증한 뒤 보호된 위치에서 고정하고, 기존 Docker 접속과 운영 기능을 확인한다. 배포 승인에는 보호된 고정 해시(해당 버전 한정) 또는 지정 서명자의 서명(향후 버전)을 사용한다. 설치 EXE 버전·경로·실행 인수는 고정 규칙으로 제한한다.
- 실제 배포 작업은 1회 실행 잠금, 현재 설치/대상 버전 검사, 새 운영 백업, EXE 실행, HTTPS/로컬 Health 및 Agent 상태 검사, 결과 기록 순으로 설계한다. 격리 환경에서 실제 예약 실행 계정과 설치 마법사 경로를 먼저 확인한다. 관리자 작업 등록, 운영 Docker 변경, 직원용 업데이트는 이 준비 단계에서 실행하지 않았다.

#### 2026-12-04 2.0.0.10 EXE 생성 및 업데이트 실패 경로 재검증
- 커밋 1903422, 226,464,075바이트. 실제 EXE 압축 무결성·구성 4,530개 해시·비공개 인증 원문 제외를 확인했다. 서버 회귀 492개와 Node 회귀 7개 통과.
- 운영 로그에서 pg_restore 목록 검사 중 write EOF/EPIPE와 함께 실제 덤프 두 개가 완료 표시 없이 남은 사실을 확인했다. 기존 앱 파일은 4,525개 해시가 그대로였고 2.0.0.6을 기동해 로컬·공개 HTTP 200 및 Agent/카메라 상태를 확인했다. 과거 실패 기록과 백업을 보존했다.
- 3.66MB 격리 덤프에서 기존 EPIPE와 새 검사·완료 표시를 검증했다. 최종 EXE 추출물로 중단된 2.0.0.9 기록과 구형 백업 EOF를 함께 재현해 2.0.0.6→2.0.0.10 업데이트, 데이터 보존, 재기동, 독립 DB 복원까지 통과했다. 첫 격리 기준본의 17801 DB 기동 오류는 보존했고, 최종 시험은 18100 포트 범위에서 통과했다. 기존 백업 폴더가 없는 시험 사례는 원본 도구에서 보완한 후 다시 빌드했다.
- 최종 EXE 추출물의 신규 기동·본사 가입·로그인과 동시 세션 갱신도 통과했다. 실제 운영 업데이트, Windows 설치 마법사, 재부팅과 실기기 동작은 미검증이다.

<!-- release-notes:2.0.0.11 -->
## 2.0.0.11 변경 내역
- 기준은 2.0.0.10이다. 하나의 EXE로 신규 설치, 업데이트, 동일 버전 복구를 제공한다.
- 모바일 카메라 HLS 영상의 타임아웃과 종료를 해당 요청 안에서 처리한다. 첫 영상 바이트 전에는 502를 반환하며 영상 전송 중에는 해당 응답만 종료한다. 오류 시각, 카메라 ID, 영상 항목, 예외 유형을 기록한다.
- 설치 마법사의 데이터 저장 폴더 다음 단계에서 설치 환경 점검 중 로딩 표시를 추가한다. 백업 EOF/EPIPE 회귀 검사를 빌드 필수 단계로 연결하고 2.0.0.6 격리 업데이트 재현을 시험 도구에 포함한다.
- 설치형의 계정, 공정 이력, 장비, 설정과 데이터 폴더를 보존하는 업데이트다. 개발용 Vite/Tailscale과 세션 쿠키 설정은 이 버전에 포함하지 않는다. 웹 API 영상 전송과 마법사 표시 외 장비 제어·DB 스키마 변경은 해당 없음이다.
- 실제 EXE 추출·회귀·격리 시험 및 남은 Windows 마법사와 실제 장비 검증은 검증결과.json과 STARTUP.md에 기록한다. 복구는 정식 업데이트가 남긴 프로그램·DB·파일 백업을 사용한다.
<!-- /release-notes -->

<!-- release-notes:2.0.0.10 -->
## 2.0.0.10 변경 내역
- 기준 2.0.0.9의 통합 EXE를 보존하고 새 버전으로 배포한다. 모바일 Monitoring 개선을 포함한다.
- 현장 2.0.0.6에서 기존 서버 종료 후 DB 덤프는 생성됐지만 pg_restore --list가 입력 전체를 읽기 전에 종료해 Docker stdin의 write EOF/EPIPE가 발생했다. 설치 앞단의 UPDATE_INSPECTION_FAILED로 파일 교체가 중단됐다. 같은 덤프로 기존 검사 3회 실패, 전체 아카이브 디코딩 성공을 확인했다. 기존 서버를 다시 기동해 공개 Health HTTP 200으로 복구했다.
- 새 런타임은 전체 백업 아카이브를 임시 컨테이너 파일로 받은 뒤 DB 접속 없이 디코딩한다. 구형 관리자에서 동일 pipe 오류가 나면 이번 시도에서 생성한 소유권 일치 백업 하나만 같은 방법으로 검증하고 성공할 때만 완료로 표시한다. 다른 오류나 손상은 계속 차단한다.
- 이전 작업이 preparing에서 멈추고 대상 릴리스 폴더가 없으며 원본 설치 프로그램 전부의 해시가 맞을 때만 더 높은 버전으로 재시도한다. 기존 작업 기록이나 과거 백업을 수동으로 삭제하지 않는다. 기존 운영의 계정, 설정, DB 및 설비는 보존한다.
- 실제 EXE 추출·개인 인증자료 제외 및 격리 업데이트를 검증한다. 운영 재적용 여부와 시험 결과는 별도 기록을 따른다.
<!-- /release-notes -->

<!-- release-notes:2.0.0.9 -->
## 2.0.0.9 변경 내역
- 직전 릴리스 2.0.0.8 이후 변경 및 현재 직원용 2.0.0.6 이후의 누적 개선을 포함한다. 단일 EXE가 신규·업데이트·복구를 제공한다.
- 모바일 Monitoring의 NC 화면 표시와 간격을 Scheduler·Remote Panel 기준으로 맞췄다. 전용 카메라 탭을 유지한다. 개발용 Tailscale 프록시와 쿠키 변경은 포함하지 않는다.
- 빌드용 본사 인증 원본은 지정 위치에서 직접 검증한다. 설치 EXE와 Git에 인증파일 원문을 포함하지 않는다. 제품의 설치 및 본사 가입 검증값은 기존 값으로 유지한다.
- 기존 업체 계정·가입코드·설비·이력·템플릿·외부 접속·카메라 설정을 보존하는 업데이트다. 초기 업체 가입코드 변경은 신규 및 기존 미변경 초기 상태에만 적용되는 소스 정책을 따른다.
- 생성 뒤 실제 EXE의 구성·인증자료 제외와 분리 신규·2.0.0.6 업데이트, 백업 복원을 확인한다. 적용 및 미검증 결과는 STARTUP.md와 배포 검증 기록에 적는다. 문제 발생 시 업데이트 전 검증된 백업과 이전 릴리스로 복원한다.
<!-- /release-notes -->

<!-- release-notes:2.0.0.8 -->
## 2.0.0.8 변경 내역
- 직전 기준: 2.0.0.7. 신규 설치/업데이트/동일 버전 복구를 같은 단일 통합 EXE로 제공한다. 지원 이전 버전4/5/6/7의 실제 검증 범위는 검증결과.json에 기록한다.
- PMC 메시지 파일 가져오기 수정: 템플릿 JSON에 들어 있는 pmcMessages를 신규 등록과 기존 템플릿 갱신에 모두 반영한다. 이전에는 내보내기만 포함해 새 설치에서 항목이 비었다. 파일의 항목 생략은 기존 DB 보존, 명시적 빈 배열은 삭제로 구분하며 구형 파일의 신규 등록은 빈 배열을 사용한다.
- 재발 방지: 내보낸 모든 필드의 왕복 가져오기 검사·원본5개/갱신/기존 값 보존/잘못된 타입 저장 차단·실제 분리DB·설치 프로그램 재기동 검증을 추가한다. 원본 템플릿과 잘못된 값은 임의 보정/초기화하지 않는다.
- 보존: DB 구조·계정/대표 권한/가입코드·설비·파일·기존 메시지 외 템플릿 항목·카운터 수집키·Agent 수집/조작·네트워크/Tailscale/Funnel·카메라·자동 시작은 유지한다. 7의 초기 가입 복구·대표 전용 코드 관리·바로가기 오류 구분·STAR 아이콘·활성 Agent 기동 개선을 포함한다. 회사 템플릿/원문 인증정보·독립 PC점검 도구·UI 시안은 EXE에 넣지 않는다.
- 적용: 기존 설치를 제거하지 않고 같은 경로로 업데이트한다. 템플릿 JSON에 메시지가 남아 있어야 가져올 수 있다. 이미 원본 파일에서도 지워진 값은 별도 원본/백업으로 복구한다. 서버 재기동 후 편집 항목과 기존 설비 연결을 확인한다.
- 검증/제한: 소스 검사·실제 분리DB·제품 EXE 구성 및 신규/이전 버전 업데이트/백업 복원 결과는 STARTUP.md·검증결과.json 참조. 실제 고객 PC 설치 마법사/UAC·재부팅·실설비/모바일 표시/통신 검증은 현장 확인으로 구분한다. 기존7과 업데이트 전 프로그램/DB/템플릿 백업을 보존하며 이전 EXE만으로 반영한 데이터를 되돌렸다고 판단하지 않는다.
<!-- /release-notes -->

#### 2026-12-04 2.0.0.7 생성 EXE 검증 완료 — 현장 데스크톱 적용 전
- 산출물: output/releases/2.0.0.7/SmartThinkingPro-2.0.0.7.exe(226,436,161 bytes), SHA256 7511e6661efa1b69c3eea08894a52aa2ba9c4b2e8e059274dfafb982e748ad2b. 원본 소스 cbdb1ca076d1b436c018398d73d0bd108eb5e449의 깨끗한 output/release-source-2.0.0.7에서 전체 빌드했다. containsUncommittedChanges=false 및 빌드 후 tracked tree clean 확인. 기존6 EXE는 변경하지 않았다. 같은 버전 동일 EXE는 신규 설치/업데이트/복구에 사용하며 메타데이터·SHA·변경내역·구성파일·검증결과를 같은 버전 폴더에 보관한다.
- 구성/독립성: 실제 EXE 추출 파일4,530개 모두 구성파일.json과 SHA256 일치, STAR 아이콘/브라우저 helper/가입 정책 컴파일 결과 포함 확인. Inno의 공통 스트림으로 {tmp}에만 추출된 product.json·runtime/node.exe·runtime/update-policy.cjs는 같은 EXE에서 추출한 정확히 같은 SHA의 파일로 {app} 경로를 재구성하고 모두 대조했다. 이전 빌드 파일을 섞지 않았다. 빌드용 node_modules junction은 도구 실행에만 사용하고 제품 런타임17개 의존성은 별도 설치/로드 검사를 거쳤다. Node24.11.0, Inno6.7.4. 기존 번들/FOCAS nullable/의존성 deprecated 경고는 유지한다.
- 실제 신규 프로그램 검사: output/exe-install-smoke/cdaea3a3-9ff1-474a-b8a8-e392dc91ec7e. 빈 데이터·계정/설비/템플릿/이력0 확인, Health/DB/Redis/MQTT·별도 본사 인증/로그인·4개 동시 refresh·공용 초기 코드 USER 가입·본사 대표 지정·대표 전용 변경·옛 코드 거부·코드 원문 없는 감사 이력·연결 프로그램 포함/가짜 토큰 마스킹·외부 공개 없음7개 시나리오 통과.
- 지원 이전 버전 업데이트: 4→7(692c4cf3-abb8-42e4-9eff-d92c87945ac3), 5→7(d8d0eabb-6a72-43ba-8e25-6feb9118c1fe), 6→7(cb6df4a1-bf29-4eb9-83e7-ca0998d5623a) 각각10개 검사 통과. 현재 생성 EXE에서 추출한 런타임/사전 점검으로 실제 이전 버전의 기존 계정/비밀번호·설비·템플릿·생산 이력·파일·설정/포트/설치ID·로그인 토큰 보존, 구형 초기 코드 복구, 중복 변환 없는 종료/재실행, 독립 DB에 pg_restore한 백업의 원래 스키마/데이터 확인. 4/5 기준 프로그램은 원래 배포 구성4,519/4,525개 해시와 전부 일치하고6은 이전 실제 EXE 추출 파일을 사용했다. 검증용 컨테이너는 종료하고 기존 개발 서비스7개 실행 유지 확인.
- 검증 도구 오류/예방: 최초6 시험(9e45dc02-ca44-4040-8849-a3ea64c950f4)은 이전 버전을 schema.json 생성 직후 종료해 install-operation이 files-installed로 남아 UPDATE_PREVIOUS_OPERATION_INCOMPLETE가 정상 차단했다. 제품 안전장치를 해제하거나 저널을 임의 성공 처리하지 않았다. tools/verify-version-update.cjs가 이전 버전의 Health 및 존재하는 설치 저널 healthy 완료를 모두 기다린 뒤 종료하도록 보완했고 새 fixture에서6→7을 재검증했다. 원본 실패 로그는 보존한다. 같은 도구에 초기 회사 코드 변환/보존 확인도 추가했다. 이 사후 검증 도구 변경은 제품 EXE 바이트/소스 커밋을 바꾸지 않는다.
- 제한/복구: Windows 설치 마법사/UAC/레지스트리/실제 바탕화면 클릭·고객 데스크톱 적용·재부팅·새 버전의 실설비/CNC/카메라·실제 외부 경로는 아직 현장 미검증이다. 사용자 요청 PMC 메시지 파일 가져오기 누락은 분석만 했으며7에 수정하지 않았다. 독립 PC점검 EXE/템플릿/원문 인증정보/UI 시안은 제외했다. 완전한 제품 현장 배포 완료로 처리하지 않고 데스크톱에는 기존 설치를 제거하지 않은 상태로 같은 경로에 이 통합 EXE를 적용한다. 적용 전 자동 백업과 기존6 EXE를 함께 보관하고, 되돌릴 때 프로그램/DB/설정과 회사 코드·대표 권한 상태를 같은 시점으로 확인한다. 고객 데이터 초기화/볼륨 삭제는 하지 않는다.

#### 2026-12-04 템플릿 복사 후 PMC 메시지 항목 비어 있음 — 원인 분석만 / 수정 대기
- 사용자 요청에 따라 코드와 개발 원본 파일을 읽고 DB 호출을 가짜 저장소로 대체한 격리 재현만 수행했다. 두 원본 JSON(FANUC_0i-TF Plus_SB-20R2_V1, SR-20J2B_FANUC_31i-B_V1)에 pmcMessages가 각각5개 들어 있다. exportTemplateToFile은 이 필드를 저장하지만 templateSync.ts의 파일→DB upsert create/update 양쪽에는 pmcMessages 할당이 없다. 격리 재현에서 두 파일을 읽은 뒤 실제 upsert 인자에도 create/update 모두 필드가 없음을 확인했다(output/pmc-template-import-diagnosis.json). 신규 데스크톱 DB는 schema의 기본[]가 남아 편집 목록이 비어 보일 수 있다. 기존 개발 DB는 웹에서 저장된 메시지가 남기 때문에 차이가 나타난다. 단순 재복사/재시작으로 누락된 할당을 보완할 수 없다.
- 데스크톱의 실제 복사 파일·DB는 직접 조회하지 않았으므로 전달 파일의 최신 여부까지 확인했다고 표시하지 않는다. 현재 코드 경로의 누락은 확인됐으며 이번7에는 포함하지 않았다. 후속 제안: create/update에 유효한 pmcMessages를 가져오되 구형 파일의 필드 부재 시 기존 DB 값을 지우지 않고, 내보내기→가져오기 왕복/재시작/다른 필드 누락·필수 주소 검증 및 기존 내용 보존을 검사한다. 주소/PMC 출력/설비 상태는 수정하지 않는다.

#### 2026-12-04 업체 최초 가입 차단 복구·대표관리자 가입코드 정책 — 2.0.0.7 제작 중
- 사용자 승인: 초기 업체 가입코드를 고정하고 대표관리자만 이후 코드를 조회/수정한다. 기존 신규 데스크톱은 초기 임의 코드가 생성됐지만 조회 가능한 업체 계정이 없어 최초 가입이 막혔다. 본사 가입 인증과 업체 가입코드는 분리하며 일반 가입코드는 USER만 부여한다.
- 신규 초기 코드: `STP-START-2026`. packages/server/src/auth/companyRegistration.ts 한 곳에서 관리하고 설치 runtime/manage.cjs가 같은 버전의 컴파일 결과를 호출한다. 신규 코드 부재 시만 생성한다. 기존 코드가 16자리 소문자 hex·updatedBy 없음·본사 이외 계정0개인 구형 초기 상태일 때만 트랜잭션으로 고정 코드로 전환한다. 변경자 표시/업체 계정(비활성·삭제 포함)/사용자 지정 코드가 있으면 보존한다. 대표관리자가 바꾼 코드는 재실행/업데이트/복구로 초기화하지 않는다. 전환 근거와 이전 값의 SHA256만 registration.bootstrapRecovery에 남기고 원문은 기록하지 않는다. 기존 업데이트 백업/복구 절차는 유지한다. DB 모델 변경 없음.
- API/UI: 설정→사용자 관리에서 실제 대표관리자 ADMIN만 코드 조회·변경 및 초기 코드 변경 안내를 표시한다. 일반 업체관리자·USER·HQ 및 HQ의 역할 미리보기는 차단한다. 기존 계정과 대표 지정은 유지한다. 변경 이력에 코드 원문을 남기지 않는다. PC·모바일 공통 정책이며 별도 배치 변경 없음.
- 파일: companyRegistration.ts/관련 회귀2개 파일, server/routes/settings.ts, web/components/UserManagement.tsx·lib/api.ts, installer/runtime/manage.cjs, tools/verify-user-management.cjs·verify-extracted-release.cjs, 버전7 메타데이터·이 문서·BRIEFING.md. 설치에서 기존 개발 seed의 OP-0000을 사용하지 않는다. 단독 PC 점검 도구는 제품 EXE에 포함하지 않는다.
- 검증 진행: 웹/서버 빌드·전체48개 파일/478개 회귀 및 배포/아이콘 Node7개 통과. 실제 분리 Postgres 스키마+JWT/API62개 검증에서 초기 생성·구형 최초 코드 복구·사용자 지정/회사 계정 존재 시 보존·대표 전용 조회/변경·가입·본사 코드 차단·계정 관리·감사 실패 롤백 통과. 의도한 감사 실패 오류 로그는 롤백 시험의 정상 증거다. 첫 잠금 초안의 $queryRaw는 PostgreSQL void 역직렬화 위험이 있어 기존 users 경로와 같은 $executeRaw로 정정한 뒤 실제 DB를 확인했다. 최종 EXE 구성·신규 설치/6→7 업데이트 결과는 아래 버전7 기록에 후속 추가한다.
- 복구: 변경 전 소스는 agent-runtime/startup/rollback-company-signup-20261204에 보존한다. 새 코드가 DB에 적용된 후 이전 EXE만 덮어쓰면 대표 전용 제한이 해제될 수 있으므로 프로그램/설정/DB 백업을 같은 시점 기준으로 복구하고 코드 재발급 여부를 확인한다. 고객사 데이터/DB/볼륨 삭제는 하지 않는다. 현재 데스크톱에는 아직 미적용이다.

<!-- release-notes:2.0.0.7 -->
## 2.0.0.7 변경 내역
- 직전 기준: 2.0.0.6. 동일 프로그램 묶음의 단일 통합 EXE로 신규 설치·업데이트·동일 버전 복구를 처리한다. 지원 이전 버전4/5/6 중 이번 실제 업데이트 검증 대상은6이며 기타 버전의 결과를 소급 완료로 표시하지 않는다.
- 최초 업체 가입 차단: 신규 설치의 임의 업체 코드를 고정 초기 코드 STP-START-2026으로 변경한다. 구형의 미변경 초기 hex 코드이고 업체 계정이 전혀 없을 때만 전환한다. 운영 중인 업체 코드/계정은 보존한다. 대표관리자만 업체 코드 조회/변경이 가능하고 초기 코드 변경 안내를 제공한다. 본사 최초 가입코드는 기존 별도 본사 인증을 유지한다.
- 바로가기: Explorer 종료 코드로 브라우저 열기 성공을 판정하던 문제를 Windows 기본 브라우저 실행 요청으로 바꾸고 서버 준비 실패와 브라우저 실행 실패 안내를 구분한다. STAR Windows 아이콘7크기를 바탕화면·시작 메뉴·설치 EXE·제거 목록에 적용하고 빌드 누락 검사를 추가한다.
- 활성 설비 Agent: 구형 전역 cncEnabled 차단을 제거하고 활성 설비의 Agent를 자동 기동/재시도한다. 구형 설정은 백업 후 해당 필드만 제거한다. 비활성 설비 제외·중복 방지·정상 종료·수집 주기는 유지한다. 실제 CNC 연결 성공은 실행 개수와 구분한다.
- 개발 환경 서버 설정 미리보기: 관리 기능이 없는 개발 API에서도 설정 항목을 볼 수 있지만 적용/저장은 차단한다. 설치형 서버의 실제 관리 기능·권한·네트워크 적용 절차는 유지한다.
- 보존/변환: DB 스키마 변경 없음. 설치 식별·계정/설비·템플릿·작업/생산 이력·외부 접속·카메라 설정을 보존한다. 구형 초기 가입코드의 제한적 복구와 cncEnabled 설정 제거만 위 조건/백업 절차에 따라 수행한다. 본사 템플릿/평문 인증정보·독립 PC 사전 점검 도구·UI 테마 시안/연구 자료는 EXE에서 제외한다.
- 검증 상태: 소스 회귀/실제 분리 DB·웹/서버 빌드 및 아이콘/기본 브라우저 검사 근거는 STARTUP.md에 기록한다. 최종 EXE 추출 구성·빈 환경 기동/가입/대표 지정/코드 교체·6→7 이전 계정/데이터/로그인 토큰·백업 복원 검증은 생성 파일의 검증결과.json으로 확정한다. Windows 설치 마법사/UAC·실제 고객사 데스크톱 클릭/재부팅·실설비/영상의 신규 버전 확인은 별도 현장 검증이다.
- 복구 조건: 업데이트 전 완전한 프로그램·DB·설정 백업을 보존한다. 구형 EXE만으로 권한/설정 변환을 되돌렸다고 판단하지 않는다. 코드 변경 후에는 공개 초기 코드로 복구되지 않도록 복구 시점의 회사 코드와 대표 계정 상태도 확인한다. 기존2.0.0.6 EXE는 변경하지 않는다.
<!-- /release-notes -->

#### 2026-12-04 바로가기 브라우저 오류 판정·STAR Windows 아이콘 — 소스 구현 / 설치 EXE 미포함
- 증상/원인: 사용자 설치 데스크톱에서 바로가기를 누르면 웹이 열리면서 `Command failed: explorer.exe http://127.0.0.1:17300/settings`가 서버 시작 오류로 표시됐다. 원본 launcher.cjs는 Health/설치 식별/Redis·MQTT/ready 상태 확인 후 Explorer의 프로세스 종료 결과까지 성공 조건으로 삼고 브라우저 오류를 서버 기동 오류와 같은 안내로 처리했다. 개발 PC에서 당시 Explorer 오류 반환 자체를 재현하지는 않았으며 사용자 사진과 원본 분기에서 판정 취약점을 확인했다. 사용자 확인에 따르면 Tailscale 비공개 및 Funnel 공개의 기본 웹/카메라 접속은 정상이고 장시간·다중 접속·재부팅 검증과 구분한다.
- 변경: 신규 installer/runtime/shell-open.cjs가 Windows PowerShell Start-Process로 등록된 기본 브라우저에 URL 실행을 요청하고 Explorer/브라우저 종료까지 기다리지 않는다. 명령은 고정 문자열, URL은 별도 환경 변수로 전달하고 http/127.0.0.1/자격정보 없음 검사를 적용한다. 숨김 PowerShell 및15초 한도를 사용하고 실패는 무시하지 않고 BROWSER_OPEN_FAILED로 반환한다. launcher.cjs의 기존 서버 준비 검사는 유지한다. 서버 준비 이후 브라우저 실행만 실패하면 서버가 준비됐다는 안내와 수동 접속 URL을 제공한다. startup-error.vbs도 browser/startup 제목을 구분한다. 공식 동작 참고: https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.management/start-process?view=powershell-5.1
- 아이콘: 기존 packages/web/public/icons/star-512.png의 로고·색상은 변경하지 않고 tools/build-windows-icon.ps1로 installer/assets/star.ico(16/24/32/48/64/128/256px, 32bit PNG 프레임)를 생성한다. Windows PC 공통 변경으로 모바일/웹 로고는 유지한다. SmartThinkingPro.iss의 SetupIconFile·UninstallDisplayIcon 및 바탕화면/시작 메뉴 IconFilename을 지정했다. tools/build-installer.cjs가 assets를 payload에 복사하고 신규 tools/windows-icon.cjs에서 아이콘 프레임·설정 참조·원본/패키지 바이트 일치를 확인해 누락/변조 시 빌드를 차단한다. 아이콘 생성기는 PowerShell5.1에서 실행 확인했다.
- 검증: packages/server/tests/installerStartup.test.ts에 실제 브라우저 helper 경로/숨김·타임아웃·명령/URL 분리·대상 제한·실행 실패와 서버 정상 안내 분리 회귀4개 추가. `node node_modules/vitest/vitest.mjs run --dir packages/server/tests` 정상 권한 재실행에서 전체46개 파일/463개 검사 통과(output/shortcut-icon-check/server-tests.json). `node --test tools/windows-icon.test.cjs` 2개 통과. Windows 기본 브라우저에 개발 로컬 URL 전달 성공, tools/verify-windows-icon.ps1의 user32.LoadImage로 7개 크기 원생 읽기 성공, 별도 아이콘 호환성 probe의 Inno6.7.4 컴파일 성공, output 폴더의 시험 .lnk 생성/아이콘 경로 재조회 성공. System.Drawing.Icon 파일 생성자만으로는 256px 요청에128px 프레임을 선택하는 검사 도구 한계가 있어 실제 Windows 로더를 기준으로 검증했다(256px 포함 모두 일치). 원본 아이콘/로고 SHA256·검증 범위는 output/shortcut-icon-check/verification.json, 미리보기는 star-preview.png에 저장했다. probe는 제품 설치본이 아니며 실행/설치하지 않았다.
- 검사 도구 실행 문제: 최초 루트 Vitest 검색이 백업·과거 release-source의 같은 이름 시험까지 읽어 백업의 상대 경로 오류가 발생했다. 제품 테스트 기준을 바꾸거나 검사를 끄지 않고 `--dir packages/server/tests`로 현재 원본 시험만 대상으로 바로잡았다. 제한 권한 실행의 전체 검사는 loopback EACCES 및 분리된 시험 폴더 mkdir EPERM으로177개 실패했다. 정상 권한의 동일463개 시험은 모두 통과했으며 초기 실패를 제품 수정 성공으로 덮어 해석하지 않는다. 이후 같은 범위 명령으로 실행한다.
- 영향/제외: 변경은 설치 런처·오류 안내·설치 외관/바로가기·빌드 누락 검증에 한정한다. Web·서버 업무 로직·Agent·DB/스키마·템플릿/업체 설정·자동 시작 정책·카메라·Tailscale/Funnel 경로 변경은 해당 없음. 원본 로고와 기존2.0.0.6 통합 EXE/배포 검증값은 보존했다. 새 제품 통합 EXE 생성·실제 설치 데스크톱의 갱신된 바로가기 클릭·이전 버전 업데이트·재부팅은 미검증/미반영이다. 개발 PC 브라우저 실행 요청 성공을 고객사 서버 실제 준비/로그인 성공으로 확대하지 않는다.
- 배포/복구: 미커밋 소스 구현이며 차기 새 버전의 확정 커밋/깨끗한 전체 빌드에 포함한다. 이전 EXE를 같은 버전으로 덮어쓰지 않는다. 변경 전 원본은 agent-runtime/startup/rollback-shortcut-icon-20261204에 경로별 보존했다(이전 PC점검 문서 변경 포함). 필요 시 이번 변경 파일만 복원하고 새 helper/assets/검증 도구의 사용을 제거한다. 현재 설치 데이터/DB/볼륨은 변경하지 않아 데이터 복원·Docker 재설치가 필요 없다.

#### 2026-12-04 독립 PC 사전 점검 도구 0.1.0 — 개발 시험용 / 제품 설치 EXE 미포함
- 이전→이후: 고객사 설치 전 Windows/하드웨어·가상화·WSL·Docker 준비 상태를 한 번에 확인하는 독립 실행 도구가 없었다. tools/pc-check에 .NET 8 self-contained win-x64 WinForms 앱과 UI와 분리된 진단 코어·내장 rules.json을 추가했다. 기존 설치 프로그램의 판정을 교체하지 않으며 통합 설치 연동은 후속 작업이다. 모바일/웹 대상이 아닌 Windows 데스크톱 도구다.
- 파일: Core/{CommandRunner,DiagnosticEngine,HostSnapshot,Models}.cs 및 프로젝트, App/{Program,MainForm}.cs 및 프로젝트, rules.json, build.ps1, Tests·UITests 프로젝트, 폴더별 빌드 산출물 제외 .gitignore. 방향은 BRIEFING.md와 이 문서에 통합한다. 프로그램 버전/installer/product.json은 변경하지 않는다.
- 실행/빌드: `powershell -NoProfile -ExecutionPolicy Bypass -File tools/pc-check/build.ps1`. 결과 `output/pc-check/trial-0.1.0/SmartThinkingPro-PCCheck.exe` 한 개를 복사해서 실행한다. trial-info.json에 기준 Git 커밋(실제 변경이 포함된 확정 커밋 아님), 미커밋 상태, SDK, 소스별 SHA256, EXE SHA256을 기록한다. 미커밋 개발 시험용이며 정식 고객사 배포/제품 설치 검증 완료가 아니다. 메인 제품의 버전별 단일 통합 EXE 배포 규칙은 그대로 유지한다.
- 검사/보존: PowerShell CIM으로 OS/CPU/메모리/서비스·권한이 허용하는 Windows 기능을 조회한다. WSL --version/--list, Docker CLI/로컬 named-pipe 엔진 info/Compose 버전만 조회한다. Docker 원격 TCP/SSH/원격 named pipe에는 연결하지 않고 현재 컨텍스트를 변경하지 않는다. 로컬 --host 호출에서는 상속 Docker 연결 환경 변수를 제거해 다른 대상 선택을 막는다. 선택한 로컬 데이터 폴더의 installation.json은 제품 식별/포트만 추출하고 비밀 값/원문·전체 Docker 정보·명령 stderr는 보고서에 넣지 않는다. 기존 앱의 Health는 HTTP 성공 응답까지만 확인하며 제품 식별/로그인/DB·Agent 접속 정상으로 확대 해석하지 않는다. 외부 연결은 사용자가 제외할 수 있고 HTTPS 응답만 확인한다. 컨테이너 생성·이미지 다운로드·서비스 재시작·설정 변경·CNC/카메라 접속·DB 쓰기/볼륨 삭제는 수행하지 않는다.
- 판정 기준: Docker 공식 Windows 설치 안내(https://docs.docker.com/desktop/setup/install/windows-install/)의 WSL 2.1.5+/8GB 및 가상화 요구를 참고했다(2026-12-04 조회). Windows 빌드 19045/22631 기준은 기술 조건일 뿐 에디션/ESU/LTSC/서비스 수명·Docker 버전별 공식 지원을 보증하지 않는다. 이 공식 지원 항목은 필수 확인 불가로 남겨 별도 수동 확인하도록 한다. 2코어·디스크 최소20/권장50GB·메모리 권장16GB는 초기 제품 점검 정책이며 부하 검증 사양이 아니다. 시스템 예약 영역에 따른 메모리 0.5GB 차이는 허용하고 현재 여유2GB 미만은 별도 참고 경고다. 드라이브 여유 공간은 선택 데이터 드라이브 기준이며 Docker 이미지 드라이브/장기 이력 용량은 추가 확인한다.
- 결과/안전: 정상·주의·준비 필요·기준 미달·확인 불가를 구분하고 종합 결과에서도 필수 미확인을 녹색 성공으로 처리하지 않는다. 개별 명령 8~35초·외부 HTTP6초·전체3분 제한, 진행 중 취소/창 닫기 처리, 명령 stdout/stderr 동시 배출·출력 상한/pipe 읽기 제한을 적용한다. 조회용 자식 명령만 종료하고 WSL/Docker 서비스를 중지하지 않는다. 결과 저장은 사용자가 고른 JSON/텍스트 파일만 쓰며 기본 권한 상승을 요구하지 않는다. 일부 기능 확인에는 관리자 권한 재실행이 필요하다.
- 검증: `dotnet run --project tools/pc-check/Tests/PCCheck.Tests.csproj -c Release` 43개 검사(미확인/미설치·WSL 구버전/무응답/한국어/커널버전 혼동 방지·Docker 모드/원격 차단·Windows Server/구형 빌드·메모리·프로세스 취소/시간초과/양쪽 pipe·비밀 제외·원본 설치 파일 바이트 보존), UITests 12개 실제 WinForms 검사(초기/완료/취소·중복 실행·선택 안내·1120x800/840x640 경계 및 이미지 렌더링)를 통과했다. 개발 PC에서 EXE 하나만 분리한 폴더에서 --diagnose 보고서 생성/종료0·실제 WSL/Docker Linux/Compose 응답 확인. 최종 EXE 해시·실행 결과·검증 범위는 output/pc-check/verification.json과 실제 보고서에 기록한다.
- 발견 문제/재발 방지: 최초 포트 조회가 접근 제한에서 검사 전체를 종료시켜 NetworkInformationException/권한 오류를 항목별 확인 불가로 처리하도록 원본 DiagnosticEngine을 수정했다. 최초 작은 창 렌더링에서 자동 너비 열이 긴 문구로 창을 넘겨 루트 열을100%로 제한하고 두 창 크기의 경계 검사를 추가했다. UI 검증 도구 자체에 Application.Run과 동일한 WindowsFormsSynchronizationContext가 없어 발생한 교차 스레드 오류는 시험 도구에 메시지 문맥을 설치해 수정했다. self-contained 프로젝트 참조 일치도 UITests에 반영했다. 최초 build.ps1은 Windows PowerShell5.1에 없는 Path.GetRelativePath 및 BOM 없는 UTF-8 스크립트의 한글 파일명 해석 문제로 EXE 생성 후 메타데이터 작성이 실패했다. 실제 자식 파일의 상대 경로를 문자열로 추출하고 메타데이터 파일명은 ASCII trial-info.json을 사용하도록 원본 스크립트를 수정했다. powershell.exe에서 빌드·메타데이터 생성·소스 해시 일치를 재검증한다. 이후 위 검사를 계속 실행한다.
- 영향/제외: Web·업무 서버·Agent·DB/스키마·템플릿/업체 설정·자동 시작·카메라·네트워크 적용 설정 변경은 해당 없음. 기존 설치 EXE2.0.0.6은 보존한다. Windows10/신규 고객사 PC·ARM/32비트 실행·UAC 상승 후 기능 조회·BIOS 비활성·실제 Docker 미설치/WSL 장애 PC·재부팅·외부 HTTPS 실패 환경은 현장 미검증이다. 이들 오류 판정 일부는 합성 입력/조회 명령 시험으로만 검증했다. 보고서 저장 다이얼로그의 사용자 직접 저장과 링크 브라우저 실행은 현장 확인이 필요하다. TCP 조회는 소유 프로세스/UDP/실제 포트 bind를 검증하지 않는다. 폴더 쓰기 시험도 수행하지 않으므로 설치 시 권한 확인은 별도다. 자동 복구·설치 프로그램 연동은 미구현이다.
- 복구: 이 도구는 기존 프로그램/데이터를 변경하지 않아 데이터 복원이나 Docker 재설치가 필요 없다. 시험 EXE 실행을 종료하고 사용을 중단하면 된다. 정식 배포 전에는 확정 커밋에서 새 빌드하고 Windows10/11 고객사 시험 PC로 독립 실행·지원 기준/필수 항목·보고서 저장을 검증해야 한다.

#### 2026-12-03 개발 환경의 서버 설정 미리보기 — 개발 Web 적용 / EXE 미포함
- 이전: 설치 관리 기능이 없는 개발 API의 supported=false 응답을 받으면 서버 설정 전체 대신 설치형 서버 안내만 표시했다. 이후: 최초 조회 성공 시 supported=false여도 전체 폼을 표시하고 PC·모바일 공통으로 미리보기 안내를 붙인다. 네 가지 방식과 포트/Cloudflare 주소·토큰/영상 방식 입력 항목을 확인할 수 있다. 실제 적용 버튼은 비활성화하고 save 함수도 독립적으로 차단하며 복구 버튼은 표시하지 않는다. 입력은 해당 화면 메모리에만 있고 서버 설정 저장을 호출하지 않는다. 실제 관리 기능이 연결된 supported=true 서버의 기존 적용·복구·상태 확인은 유지한다.
- 표시: 미리보기에는 브라우저에서 현재 접속 중인 웹앱 주소를 보여 주고 이를 서버 PC의 로컬 주소로 오인하지 않도록 구분한다. 적용된 방식/로그인·영상/Agent 상태는 관리 기능 연결 후 확인으로 표시하고 조회하지 않은 개수는 —로 표시한다. 선택한 Cloudflare 이름으로 가짜 실제 주소·연결 완료 상태를 만들지 않는다. 최초 API 조회 실패는 별도 오류/재확인 화면으로 유지해 유효한 미리보기 상태로 처리하지 않는다. 기존 본사 전용 페이지/API 권한은 유지한다.
- 파일: Web components/InstallationSetup.tsx, server/tests/installationAccess.test.ts의 개발 환경 실제 변경 차단 회귀, 신규 tools/verify-server-settings-ui.mjs 및 BRIEFING.md·이 문서. 서버 API/설치 런타임·Agent·DB·업체 설정/템플릿·네트워크/카메라 전송 변경 해당 없음. API가 실제 INSTALLATION_ROOT/관리 모듈을 요구하는 검사는 유지하며 클라이언트 버튼을 우회해도 개발 환경에서 경로 변경은 409로 거절한다.
- 검증: Web 타입/프로덕션 빌드, 회귀 46개 파일/459개 통과. node tools/verify-server-settings-ui.mjs의 격리 DOM 11개 검사에서 미리보기 네 방식·현재 주소·Cloudflare 항목 선택, 저장/확인 요청 없음, 실제 관리 서버의 적용·복구 유지, 기능 미연결 전환 시 재차 차단, 최초 조회 실패 분리를 확인했다. 이 도구는 기존 가입자 UI 검사에 사용한 agent-runtime/startup/count-ui-check의 격리 happy-dom 의존성을 재사용하며 제품 실행 의존성을 추가하지 않는다. DOM 검사에서는 실제 서버/네트워크 요청을 보내지 않는다. 실제 개발 Vite의 변경 컴포넌트 응답 HTTP 200·미리보기 문구 제공을 확인했다. 실제 모바일/PC 화면 배치·외부 경로 변경, Windows 설치/재부팅은 이번에 수행하지 않았다. 기존 Browserslist/청크 크기 및 React Router 미래 옵션 경고는 유지한다.
- 배포/복구: 현재 개발 웹에 소스 반영됐으며 새로고침 후 서버 설정에서 확인한다. 기존 2.0.0.6 통합 EXE·검증값은 수정하지 않았고 차기 통합 설치본에 포함할 미배포 변경이다. 변경 전 Web 사본은 agent-runtime/startup/rollback-server-settings-preview-20261203/InstallationSetup.tsx에 보관했다. 해당 컴포넌트를 복원/다시 빌드하면 이전 표시로 되돌릴 수 있다. 실제 설정을 저장하지 않으므로 DB/설정 복원·Agent/네트워크 재시작은 불필요하다.

#### 2026-12-03 활성 설비 Agent 자동 기동 고정 — 개발 소스 검증 / EXE 미포함
- 이전: 서버 설정의 전역 cncEnabled가 false이면 활성 설비가 있어도 설치 런타임이 모든 Agent를 실행 대상에서 제외했다. 이후: 체크박스를 제거하고 Agent 실행 수/활성 설비 수와 오류를 표시한다. 이 수치는 프로세스 실행 상태이며 실제 CNC 연결 성공을 뜻하지 않는다. 설비의 기존 isActive 상태가 기동 기준이고 비활성/삭제된 설비는 제외한다. Windows 전체 서버 자동 시작 설정과 권한은 변경하지 않는다. UI는 PC·모바일 공통이다.
- 구현: manager의 DB 조회는 기존처럼 isActive=true로 유지하고 전역 옵션을 전달하지 않는다. Agents.reconcile도 구형 두 번째 인수/전역 false 값의 영향을 받지 않고 비활성 입력을 방어적으로 제외한다. 종료된 프로세스는 다음 조정 주기에 다시 시작하며 실제 CNC 통신 재시도는 기존 Agent 구현을 유지한다. 중복 CNC 접속 방지·정상 종료 프로토콜·수집 주기는 그대로다.
- 구형 설정: deployment.retireAgentAutostartSwitch가 initialize의 설치 소유권 확인 후 실행된다. cncEnabled true/false가 있으면 기존 installation.json 원문을 데이터 폴더 backups/agent-autostart-*에 보관한 후 해당 필드만 제거하고 기존 초기화 저장 절차를 따른다. 원본 백업 실패 시 필드를 제거하지 않는다. 초기화 전 구형 필드가 남아 있어도 새 기동 로직에서는 무시한다. 신규 설치/product 기본값·설정 조회 응답에서도 옵션을 없앴으며 API와 직접 런타임 변경 요청은 AGENT_AUTOSTART_IS_AUTOMATIC으로 거절한다. 설정 복구가 전역 차단 기능을 되살리지 않는다.
- 파일: installer/runtime/agents.cjs·manage.cjs·deployment.cjs·control.cjs, installer/product.json, server/routes/installation.ts, Web components/InstallationSetup.tsx, tests/agentAutostart.test.ts(신규)·installationAccess.test.ts·serverConnection.test.ts, tools/verify-installer.cjs 및 이 문서·BRIEFING.md. 차기 전체 설치 시험 도구는 전역 Agent 중지 대신 시험 설비의 DELETE(비활성화)로 정상 종료를 확인하도록 변경했다. 과거 Test3 수리 검증 도구의 구형 동작 검사는 해당 과거 패키지용이므로 소급 변경하지 않는다.
- 검증: 서버/Web 빌드와 런타임/검증 도구 Node 구문 검사 통과. 회귀 46개 파일/458개 통과, 새 9개 검사에서 구형 false 설정/인수에도 활성 기동, 반복 시 중복 실행 없음, 비활성 제외/전환 시 중지, 프로세스 종료 후 재기동, 구형 true/false 원문 백업·다른 필드 보존·반복 안전성·백업 실패 시 보존, 이전 API의 true/false 변경 차단 확인. Agent 실행은 격리된 가상 프로세스 검사이며 실설비/실행 중 고객 서버의 Agent를 재기동하거나 CNC 명령을 보내지 않았다. 새 EXE/이전 설치 업데이트·실제 Windows 재부팅·실제 기기 UI/연결 검증은 미수행이다. 기존 Browserslist·청크 크기 경고는 유지한다.
- 배포 영향: Web·서버 API·설치 런타임/업체 installation.json의 구형 필드 정리 변경. Agent 바이너리/FOCAS·CNC 통신·DB 모델/데이터·템플릿·카메라 전송·네트워크 접속 방식 변경은 해당 없음. 현재 다운로드용 2.0.0.6 통합 EXE는 수정하지 않았으며 아직 이 변경을 포함하지 않는다. 다음 새 버전의 동일 Web/서버/런타임 묶음으로 빌드·기존 false 설정을 둔 설치에서 업데이트 검증해야 한다. 기존 설치가 전역 꺼짐을 사용했다면 다음 적용 시 활성 설비 Agent가 자동 연결된다는 의도된 정책 변경을 안내한다.
- 복구: 소스 변경 전 사본은 agent-runtime/startup/rollback-agent-auto-20261203에 보관했다. 이번 파일 변경만 복원한 뒤 해당 Web/서버/런타임을 일치시켜 적용한다. 고객에 적용한 설정 필드 정리를 되돌릴 때는 해당 데이터 폴더의 agent-autostart-* 백업에서 cncEnabled 값만 확인해 복원하고 이후의 다른 설정을 통째로 덮지 않는다. DB 복원/초기화·Docker 볼륨 삭제는 불필요하다. 이번에는 실제 고객 설정 파일 정리나 설치 EXE 재생성을 실행하지 않았다.

#### 2026-12-05 모바일 카메라 요청 장애 격리 — 개발 소스 / EXE 미반영
- 운영 2.0.0.10에서 13:44:27, 13:45:07, 13:46:36 KST 전후 Node API가 Readable의 미처리 TimeoutError로 세 차례 종료했다. 2호기 WORK LIGHT 명령 12건은 417~806ms로 성공했다. 운영 종료 로그에 요청 식별자가 없어 특정 카메라나 URL은 확정하지 못했다.
- 이전 HLS 프록시는 영상 바이트 전 타임아웃에서 클라이언트 소켓을 닫았다. 격리 회귀로 재현했다. cameraMedia.ts는 fetch 응답을 직접 읽어 영상 전에는 502, 전송 중 오류는 해당 응답 종료로 처리하며 시각·카메라 ID·영상 요청 항목·예외 분류를 기록한다.
- 격리 카메라 회귀 10개, 서버 빌드, 전체 서버 회귀 49개 파일/496개 통과. 영상 전/중 오류, 동일 서버의 다음 요청, 열린 WebSocket 유지, 정상 영상 및 클라이언트 연결 해제를 확인했다. 격리 환경에서 운영 Node 프로세스 종료 자체는 재현하지 못했다. 휴대폰 실기기, 2호기 실설비·카메라 재생 및 운영 적용은 미검증이다.

#### DB 백업 EOF/EPIPE 재발 방지 검사

- 모든 새 통합 EXE는 tools/build-installer.cjs에서 tools/update-backup.test.cjs를 먼저 실행한다. 중단된 저널의 안전 조건과 구형 백업 복구 조건이 실패하면 페이로드·EXE 생성 전에 중단한다. 실패는 output/installer-build.log에 남긴다. 시험 복제본에서 의도적으로 회귀 검사를 실패시켜 이 차단을 확인했다.
- 실제 EXE에서 추출한 페이로드와 분리된 2.0.0.6 프로그램 기준본을 각각 STP_NEW_PAYLOAD, STP_TEST3_PAYLOAD로 지정해 node tools/verify-version-update.cjs를 실행한다. 목표가 2.0.0.10 이상이면 큰 합성 DB 데이터와 preparing 상태의 2.0.0.9 저널을 자동 구성한다. 구형 EOF/EPIPE 복구가 실제로 실행되고, 업데이트·보존·복원이 성공해야 legacyBackupPipeVerified=true로 기록한다. 운영 DB나 설치 경로를 시험 대상으로 지정하지 않는다.
- 위 조건을 만족하는 실제 추출물 시험 결과를 해당 버전 검증결과.json에 보존한다. 회귀 또는 격리 시험 실패 시 정식 배포 완료 처리와 운영 적용을 중단한다. 2.0.0.9 및 2.0.0.10의 기존 EXE 바이트는 유지한다. 새 검증 도구를 실제 2.0.0.10 EXE 추출물에 실행했고 legacyBackupPipeVerified=true 및 별도 DB 복원까지 확인했다.

#### 배포 오류 처리·재발 방지 절차

1. 실패한 버전·소스 커밋·빌드/설치 환경·실행 작업·증상·데이터 보존 상태와 비밀 값을 가린 원본 로그 위치를 해당 버전 기록에 남긴다. 실패 기록과 산출물 검증값은 삭제하거나 성공 기록으로 덮지 않는다.
2. 제품 코드/런타임 의존성/DB·설정 변환/패키징/검증 도구/현장 환경 중 실제 원인을 확인한다. 원인 미확인 상태는 추정 또는 미해결로 구분한다. 산출물 일부만 수리한 경우 원본 프로젝트 반영 전에는 재발 방지 완료로 처리하지 않는다.
3. 수정은 원본 소스·빌드 절차·검증 도구에 반영한다. 발생 조건을 검출하는 회귀 검사 또는 빌드 차단을 기존 검사에 추가한다. 자동화할 수 없으면 재현/점검 방법·합격 기준·다음 배포 시 확인 위치를 명시한다. 시간 제한 조정은 측정 결과와 이유를 남기고, 검사 범위 수정은 원래 보호 목적을 유지하는 별도 근거로 확인한다.
4. 수정한 지점과 영향을 받는 신규 설치/지원 이전 버전 업데이트/보존·복구 경로를 다시 검증한다. 코드 수정·개발 시험·실제 EXE·실기기 확인을 구분하고 검사 실패나 현장 미확인 사항을 숨기지 않는다. 본문이 바뀐 확정 배포본은 새 버전으로 만든다.
5. 해당 버전 기록에 수정 커밋·검사 이름/명령·결과/증거·다음 실행 시점을 연결한다. 다음 배포를 시작할 때 기존 오류의 예방 검사를 확인하고 실행한다. 필수 검증을 막는 미해결 오류가 있으면 배포 확정을 중단하고 영향·다음 조치를 안내한다.

- 기존 사례의 근거는 아래 관련 버전 기록에 유지한다: web-push 누락 → 실행 의존성 선언/독립 설치·로딩 검사, 런처 URL 오류 → 시작/Health 검사, 두 EXE 중복 → 단일 산출물·원본 보존 검사, 전체 프로그램 백업 시간 제한/병렬 환경 보호 오탐 → 실제 대기 범위·보호 대상 검증 도구 보완. 코드나 도구 보완만으로 현장 검증까지 완료했다고 취급하지 않는다.
- 2026-12-03 사용자 요청으로 이 절차를 AGENTS.md 필수 규칙과 BRIEFING.md 결정에 연결했다. 이번 변경은 관리 문서만 수정하며 2.0.0.6 EXE·업체 데이터·프로그램 동작은 변경하지 않는다. 문서 변경 확인을 수행하며 런타임 시험/재빌드는 해당 없음이다.

#### 2026-12-03 통합 EXE 한 개 배포로 정리 — 2.0.0.6 본문 변경 없음
- 사용자 요청에 따라 현재 6 버전의 동일한 설치/업데이트 두 파일을 `output/releases/2.0.0.6/SmartThinkingPro-2.0.0.6.exe` 한 개로 제공한다. 기존 버전 폴더 전체와 두 원본 EXE·검증 기록은 `output/release-archives/2.0.0.6-dual-layout/`에 보존한다. 4/5 과거 버전과 빌드 사본은 변경하지 않는다. EXE SHA256 b377fd52299fc2f828c7d7a2f3a458ec5c475b74f272e3032153bbf14db05d8b·크기 226431429·프로그램 소스 38c1a21은 그대로다. 재컴파일하지 않았으므로 프로그램 버전을 올리거나 새로운 기능 검증을 완료했다고 소급하지 않는다.
- 향후 빌드도 단일 파일이 나오도록 release-package.cjs를 수정하고 product.json의 installerFile·Inno 기본 제작 파일명을 SmartThinkingPro-2.0.0.6.exe로 맞췄다. 기존 6 EXE의 내부 product.json에는 과거 Setup 이름이 남아 있으며 배포정보에 embeddedInstallerFile로 구분한다. 새 빌드 시에는 두 이름이 일치한다. 현재 6을 다시 빌드하지 않으며 다음 프로그램 변경은 새 버전으로 배포한다.
- AGENTS.md 필수 규칙·STARTUP.md 절차·BRIEFING.md 결정을 통일했다. 배포 형식 테스트 5개 통과: 한 EXE/해시·문서 생성, 버전 덮어쓰기 차단, 기존 두 파일의 원본 보관/동일 본문 유지/재실행 안전성, 서로 다른 또는 손상된 파일의 이동 전 차단, 버전·변경 내역 검사. 실제 6 EXE 정리 전후 동일 해시·현재 EXE 한 개·두 구분 폴더 제거·배포정보/검증결과 경로 일치·원본 2개 보존을 확인했다.
- 영향은 배포 파일 이름/폴더·빌드 기본값·문서/배포정보에만 있다. Web·서버·Agent·DB/변환·업체 설정/템플릿·설치 런타임/자동 시작·카메라 동작 변경 해당 없음. 기존 449개 회귀·패키지 검증 범위와 미검증 항목을 유지한다. 이번 이름 정리를 이유로 Windows 마법사·재부팅/외부 기기 검증을 완료 처리하지 않는다. 복구는 보존한 원본 배포 폴더를 별도 경로에서 사용하며 DB/설정 복원은 필요 없다.

#### 2026-12-03 2.0.0.6 생성·패키지 검증 결과 — 외부/Windows 현장 확인 별도
- 아래 계정·설비별 카메라·설치 진단·서버 설정 개발 기록은 해당 작업 당시의 미배포 상태다. 이번 2.0.0.6에 포함한 범위는 버전 변경 내역과 이 결과를 따른다. source 38c1a21c7740b03adc0e5ff9812e8e08f64a39d1의 깨끗한 output/release-source-2.0.0.6-final에서 전체 빌드했고 containsUncommittedChanges=false다. 앞선 59138ff 빌드는 복구 범위 보완 때문에 EXE 생성 전에 중지했으며 결과를 섞지 않았다. 개발 node_modules 연결은 빌드 도구에만 사용하고 실행 의존성 17개는 독립 설치·로딩 검사했다.
- 현재 통합 위치: output/releases/2.0.0.6/SmartThinkingPro-2.0.0.6.exe. 최초의 설치/업데이트 두 파일은 output/release-archives/2.0.0.6-dual-layout에 보존했다. 동일한 EXE 본문, 226431429바이트, SHA256 b377fd52299fc2f828c7d7a2f3a458ec5c475b74f272e3032153bbf14db05d8b. 변경내역.md·배포정보.json·구성파일.json·검증결과.json 동봉. 이전 2.0.0.4/5 EXE·해시와 버전 폴더는 보존했다. 현재 실행 중인 별도 고객 데스크톱에 원격 설치하지 않았다.
- 포함/구성: 회귀 45개 파일/449개 통과, 서버/Web·자체 포함 Agent 전체 새 빌드. 실제 EXE를 추출해 4526개 구성 파일 SHA256 모두 일치했다. Inno가 같은 데이터 블록으로 저장한 product.json·runtime/node.exe·update-policy.cjs 3개는 같은 EXE의 {tmp} 추출본에서 해시 일치를 확인해 {app} 위치에 복원했다. 이전 빌드에서 가져오지 않았다. 새 메타데이터의 프로그램 검증 목록은 자체 product.json 제외 4525개다. 동일 버전 읽기 전용 복구 점검에서 누락/변경 0개·DB 변환 없음 확인. 설치키 정답/오답·비공개 키/12자리 가입 코드 원문·업체 템플릿 미포함 검사 통과. 기존 Browserslist/청크 크기·FOCAS nullable·npm 패키지 경고는 유지하며 대규모 의존성 교체는 하지 않았다.
- 실제 EXE 신규 기동: 빈 계정/설비/템플릿/이력, HTTP/Web·Health/설치 ID/DB/Redis/MQTT, 12자리 본사 가입·로그인, 동일 쿠키 동시 갱신 4개 보존 확인. 처음 DB/HTTP 연결 준비 중 재시도 후 정상 기동했다. 공식 Cloudflare 바이너리/라이선스 포함, 초기 비활성/실토큰 없음 확인. 가짜 토큰을 패키지 API로 저장해 응답·installation.json·작업 이력에 원문 없음 및 별도 파일 보관 확인했고 실제 터널은 공개하지 않았다.
- 실제 패키지 설정: HQ 유효 계정으로 서버 설정 조회, ADMIN/USER 권한 테스트의 서버 설정/카메라 변경 403, 비활성 가상 카메라 등록·마스킹 조회·삭제, 로컬 접속 방식 적용, 접속 설정 복구 후 이후 Agent 중지 선택 유지 확인. /admin/setup·/account/settings 경로 서빙 확인은 실제 브라우저 배치/클릭 검증이 아니다. 카메라를 실제로 접속하거나 외부 경로를 켜지 않았다.
- 실제 2.0.0.4/5→6: 각각 분리한 기존 버전 설치에 계정/비밀번호·템플릿 전체 필드·설비·생산 기록·파일을 넣고 실제 6 EXE에서 추출한 preflight/프로그램을 적용했다. DB 구조 동일로 변환 없음, 데이터·포트/설치 ID·설정 보존, 업데이트 전 지속 로그인 토큰 갱신·기존 본사 로그인, 종료/재기동, 실제 database.dump를 독립 DB로 pg_restore하여 원본 구조/전체 데이터 복원까지 각 8개 기능 검사 통과. 적용 후 Web·서버 dist·Agent 실행 파일/DLL·런타임 등 핵심 181개 파일이 EXE 해시와 각각 일치하고 install-operation=healthy를 확인했다.
- 하네스 보완/원본 기록: 첫 5→6 시험은 전체 프로그램 백업 중 검증 도구의 240초 제한으로 종료됐고 새 파일 교체 전이었다. 도구만 600초로 늘려 재시험해 8개 기능 검사를 마쳤다. 원본 4/5 시험의 마지막 전체 컨테이너 보호 assertion은 병렬로 종료된 다른 시험 컨테이너까지 포함해 실패했다. 제품 기능·자체 컨테이너 보존 검사는 앞서 통과했으며 원본 failure.json을 지우지 않았다. 다른 시험 환경의 정상 종료를 제외하도록 도구를 보완했고, 별도 Docker inspect로 시험 전부터 존재한 실제 서비스 7개 모두 이전 기동 시점 유지/실행 중임을 확인했다. 이 보완 검사를 원래 하네스 전체 성공이라고 소급하지 않는다. 상세 원본·보완 결과는 output/release-verify-2.0.0.6 및 output/update-smoke의 해당 로그, 공개 요약은 검증결과.json에 기록했다. 검증 도구 수정은 EXE 제품 코드 변경이 아니다.
- 미검증/제외: 실제 설치 마법사/UAC/레지스트리/바로가기 생성·Windows 재부팅, 별도 데스크톱에서의 업데이트, 실제 PC/iPhone/Android Tailscale 비공개/공개 권한과 카메라·동시 시청·회선 전환/지연, Cloudflare 실제 도메인/토큰/Access·외부 HTTPS/WebSocket/영상, 물리 CNC/카메라. 이 버전에는 새로운 DB 변환 SQL이 없으므로 새 구조의 실DB 변환 후 복원을 완료했다고 표시하지 않는다. 실제 EXE의 같은 버전 복구 마법사는 미검증이며 읽기 전용 복구 계획/무결성 검사만 수행했다. 자동 DB 복원 마법사도 제외다.
- 사용/복구: 기존 설치를 제거하지 말고 통합 EXE의 자동 설치/업데이트/복구로 기존 폴더를 유지한다. 전체 프로그램 백업으로 몇 분간 서비스가 중지될 수 있으므로 점검 시간을 확보한다. 업데이트만으로 기존 외부 경로를 바꾸지 않으며 HQ의 Admin → 서버 설정에서 명시 전환한다. 비공개 전환 전에 서버·접속 기기의 Tailscale과 웹 443/8443·영상 TCP 10000 접근 정책을 확인한다. 모드 복구는 네트워크 항목만 되돌리며 이전 공개 접속이 재활성화될 수 있다. 구형 4/5 런타임은 새 private-mode 설정을 이해하지 못하므로 그 설정을 둔 채 예전 EXE/런타임을 덮어쓰지 않는다. 제품 버전 복구는 이전 프로그램/DB/설정 묶음과 네트워크 정책을 함께 검증해 본사가 수행한다. 고객 DB 초기화·Docker 볼륨 삭제는 하지 않는다. 신규 설치 기본값은 로컬이며 도메인/토큰·계정 승인 정책 없이 외부 공개를 켜지 않는다.

<!-- release-notes:2.0.0.6 -->
### 2.0.0.6 — 서버 접속 방식 선택·설비별 카메라·계정 설정·통합 설치 점검
- 직전 기준 버전: 2.0.0.5. 신규 설치와 업데이트는 같은 전체 프로그램 EXE이며, 기존 설치를 제거하지 않고 기존 프로그램/데이터 폴더를 유지한다. 지원 출발 버전 후보는 2.0.0.4/2.0.0.5이며 실제 EXE 시험 결과를 검증결과.json에서 확인한다. 2.0.0.3 직접 업데이트는 차단한다.
- 서버 설정: 본사 전용 Admin → 서버 설정에서 로컬·Tailscale 비공개·Tailscale 공개(Funnel)·Cloudflare를 선택한다. 기존 개별 체크 방식에서 통합 방식/선택과 적용 상태/실패 안내/이전 정책 복구로 개선했다. 새 설치는 로컬 기본값이며 기존 업체의 접속 설정은 자동으로 전환하지 않는다. 회사 도메인·토큰을 배포하지 않는다.
- 카메라: 비공개 WebRTC에는 비공개 Tailscale TURN TCP 10000을 사용한다. 공개는 기존 Funnel TLS TURN이며 Cloudflare는 HLS 또는 사용자가 지정한 공개 Tailscale TURN을 사용한다. 사용자/기기 승인·접근 정책과 Cloudflare Access는 별도 관리 항목이다. 타 서비스 포트/홈페이지·AS 차트 설정은 변경하지 않는다. 기존 영상 공유/인코딩 설정은 보존한다.
- 화면/권한: 로그아웃 옆 톱니바퀴 → 계정 설정으로 ID 확인·이름 수정·비밀번호 변경을 분리했다. 카메라 등록·편집·삭제·활성 변경은 본사 전용 설비 관리의 설비별 카메라로 이동하고 서버에서도 제한한다. 업체관리자/일반사용자의 기존 조회·시청은 유지한다. Windows 자동 시작은 일반 설정의 기존 권한을 유지한다. PC·모바일 공통이다.
- 설치: 기존 버전/소유권/DB 기준/설치 중단/파일 검증 목록을 점검해 신규·보존 재설치·업데이트·동일 버전 복구를 안내한다. 알 수 없는 상태는 차단하고 교체 전 실제 DB 구조 확인과 데이터/설정·프로그램 백업, 핵심 Health 확인을 적용한다. DB 기준이 다른 상태의 프로그램만 되돌리기는 차단한다. 자동 DB 복원 마법사나 임의 미래 DB 변환을 포함하지 않는다.
- 보존/변환: DB 모델/SQL 구조 변경 없음. 계정·설비·본사 별도 템플릿·생산/작업 이력은 유지하고 고객 템플릿을 설치본에 포함하지 않는다. 설치키·본사 가입 코드 원문은 미포함이며 기존 별도 관리 수단을 사용한다. 접속 모드 전환에만 설정 백업·저장을 사용한다.
- 검증: 개발 서버/Web 빌드와 회귀를 통과했다. 정식 산출물의 실제 추출/신규 기동/이전 버전 업데이트/기존 데이터 보존/DB 백업 복원 결과와 소스 커밋·SHA256은 배포정보.json·검증결과.json에 별도 기록한다. 설치 마법사 컴파일/로컬 패키지 기동/모의 네트워크 시험을 실제 Windows 설치·재부팅/외부 기기 검증으로 대체하지 않는다.
- 미검증/제외: 실제 Cloudflare 계정/도메인/토큰·Access·공개/비공개 Tailscale 권한과 외부 PC/iPhone/Android 영상·실설비 CNC·회선 전환/지연·Windows 재부팅은 현장 확인 필요다. 카메라 경로 전환 후 승인된 기기와 비승인 기기 모두 확인해야 한다. 도메인/접근 정책이 확인되기 전 외부 공개를 자동으로 켜지 않는다.
- 복구: 업데이트 전 백업의 DB/설정/프로그램을 같은 시점으로 보관한다. 접속 설정만 문제면 서버 PC의 로컬 주소에서 이전 정책 복구를 사용한다. 이전 정책에 공개 경로가 있으면 재활성화될 수 있다. 제품 버전 복구는 DB 기준/하향 차단/설정 호환성을 함께 판단하며 이전 EXE를 단순 덮어쓰지 않는다. DB 초기화·Docker 볼륨 삭제는 하지 않는다.
<!-- /release-notes -->

#### 2026-12-03 서버 설정 및 2.0.0.6 제작 진행
- 확정 전 검증: 회귀 45개 파일/449개 통과, 서버/Web 빌드 통과. 새 EXE 제작·추출·신규/이전 버전 업데이트 시험은 아래 제작 결과에서 별도로 확인한다. 기존 연구/시안 자료는 이 릴리스에 포함하지 않는다.
- 사용자 승인으로 서버 설정 기능부터 미배포 계정/카메라/설치 진단 변경까지 같은 소스로 묶어 새 설치·업데이트를 만든다. 이전 EXE를 덮어쓰지 않는다. installer/product.json 및 Inno 표기는 2.0.0.6이다. 확정 커밋의 깨끗한 별도 소스에서 빌드하고 실제 EXE 추출·신규 초기 상태·2.0.0.5 업데이트와 백업 복원을 확인한다. 최종 소스 커밋/해시/결과는 후속 기록으로 연결한다.
- 서버 설정: 기존 설치·연결 화면을 Admin → 서버 설정으로 명명하고 PC·모바일 공통 적용한다. 설치형 서버에서만 실행하며 개발 소스 화면은 안내를 표시한다. HQ 변경 권한은 Web·API에 유지한다. 신규 설치는 로컬/외부 비활성으로 시작하고 기존 업체의 connection 필드 없는 external/cloudflare 구성은 legacy로 해석해 자동 전환하지 않는다. 원하는 방식을 명시 선택할 때만 pending → configured 또는 failed로 기록하고, 선택/적용 방식·진단 코드·실제 경로 검사·기기 확인 필요 상태를 구분한다. 설정 상태는 5초 보조 갱신한다. 접속 설정 복구는 네트워크 항목만 되돌리고 이후 변경한 CNC/Agent 기동 선택은 유지한다. 초기 59138ff 빌드는 이 보완을 위해 EXE 생성 전에 중지했고 새 확정 소스에서 다시 전체 빌드한다. Windows 자동 시작은 일반 설정의 기존 권한과 동작을 유지한다.
- 연결/영상: 로컬은 설치본의 기존 loopback HTTP 주소를 유지하며 LAN 전체 바인딩을 새로 열지 않는다. Tailscale 비공개는 Serve HTTPS 443/8443과 비공개 TCP 10000 TURN(`turn:100.64.0.0/10:10000`)을 이용하고 접속 기기에도 Tailscale이 필요하다. 공개는 Funnel HTTPS 및 기존 TLS TCP 10000 TURN(`turns:`)이다. Cloudflare는 등록한 주소/토큰으로 웹 연결을 확인한 다음 이전 웹 경로를 정리하고, 영상은 HLS 또는 사용자가 선택한 Tailscale 공개 TURN(WebRTC)을 사용한다. Cloudflare Access는 별도 관리자 정책이며 이 UI가 정책 생성/인증을 완료하지 않는다. Access가 Health를 차단하면 현재 자동 확인도 완료되지 않으므로 별도 설계가 필요하다. Cloudflare의 영상 이용 정책/외부 품질은 별도 검토·실측 대상으로 유지한다.
- 전환/복구: 설치본이 소유한 web·relay 클레임과 실제 proxy 대상/공개 AllowFunnel 값을 확인한다. Serve 전환 시 공개 허용을 제거하고 확인하며 다른 서비스 포트나 전체 Funnel/Serve를 reset하지 않는다. 미확인 상태를 비공개 완료로 표시하지 않는다. 요청 전 설정/기존 CF 토큰을 보호 데이터 폴더 backups/connection-*에 보관하고 본사의 명시 복구 버튼으로 이전 정책을 복원한다. 이전 정책에 공개 접속이 포함되면 다시 공개될 수 있음을 확인한다. 전환 실패 시 기존 공개 경로가 남을 수 있다는 안내와 오류를 남기며 무조건 새 정책 완료로 취급하지 않는다. 다른 프로그램/Cloudflare 계정의 공개 경로까지 차단했다고 보장하지 않는다.
- 수정 파일: Web InstallationSetup·InstallationSettings·Layout, server/routes/installation.ts·cameraMedia.ts, installer/runtime/connection.cjs(신규)·network.cjs·media.cjs·control.cjs·manage.cjs, 제품 버전·설치 소스 및 관련 검사. DB 구조/계정/설비/템플릿 변환·CNC 명령/Agent 폴링 변경 해당 없음. 카메라 공유 입력/화질 설정은 유지하고 네트워크 영상 전달 경로만 모드에 따라 변경한다. 비밀 값은 API 응답/설치 설정 JSON/작업 이력에 포함하지 않고 기존 별도 토큰 저장 정책을 유지한다.
- 개발 검증: 서버/Web 빌드, 비공개 전환 시 공개 웹/relay 제거·비공개 TURN·포트 소유권 보호·CF 미확인 시 기존 웹 유지·타 서비스 보존·이전 정책 백업·private TURN 임시 자격증명·잘못된 모드 API 차단을 격리 시험으로 확인했다. 회귀 수와 실제 EXE 검증은 최종 결과 기록을 따른다. 현재까지 실제 운영 서버/카메라 설정, 홈페이지·AS 차트 DNS, 고객 데스크톱·Tailscale/Cloudflare 계정은 변경하지 않았다.
- 남은 현장 확인: 승인된 외부 PC·iPhone·Android에서 비공개 로그인/실시간 갱신/카메라 재접속·동시 시청, 비승인 사용자 차단, Tailscale 계정/기기/443·10000 권한 정책, 공개 HTTPS/WebSocket/영상 및 CF 실제 도메인/토큰, 회선 전환·체감 지연·Windows 설치/재부팅·물리 CNC. 모의 네트워크 검사나 실제 EXE 로컬 기동을 이 검증으로 대체하지 않는다. 변경 전 소스는 agent-runtime/startup/rollback-server-settings-20261203에 보관하며 실제 설정 변경 전 해당 설치본의 설정 백업도 별도로 필요하다.

#### 2026-12-03 통합 설치 상태 진단·보존 업데이트 보강 — 소스 구현 / 새 EXE 미배포
- 이전: 설치/업데이트와 복구를 사용자가 선택했지만 실행 경로가 거의 같았고, DB 기준 파일이 없으면 대상 DB 구조로 간주했다. 백업 실패 안내도 원인 구분이 부족했다. 이후: Windows 설치 마법사의 자동 설치/업데이트/복구 → 데이터 폴더 선택 → 설치 환경 점검 화면에서 현재/대상 버전·DB 변환 필요 여부·프로그램 파일 검증 상태를 안내한다. 동일 버전 복구를 명시적으로 선택하면 다른 버전 적용을 거절한다. 선택 대상 폴더에서 설치 정보를 읽고 기록된 데이터 폴더와 다르면 중단한다. 무인 설치도 파일 교체 전에 같은 점검을 실행한다.
- 변경 파일: installer/SmartThinkingPro.iss, runtime/update-policy.cjs·manage.cjs, installer/product.json의 supportedUpgradeVersions, tools/build-installer.cjs, installerUpdate.test.ts 및 신규 unifiedInstaller.test.ts, BRIEFING.md·이 문서. 새 독립 운영 문서는 만들지 않는다. 설치 마법사는 데스크톱 Windows 대상이며 모바일 웹 레이아웃 변경은 해당 없음.
- 판별/차단: 설치 없음·같은 기준의 보존 데이터 재설치·지원 이전 버전 업데이트·같은 버전 복구·중단 후 재점검을 구분한다. 잘못된 버전 형식/하향 설치/미지원 출발 버전/소유권 불일치/누락 또는 잘못된 schema.json/기준 SQL 해시 불일치/다른 대상 버전의 미완료 작업은 교체 전에 차단한다. 보존 데이터만 있는 재설치는 소유 설치 위치 및 같은 DB 기준인 경우에만 허용하고 실제 DB 구조는 기동 시 확인한다. 기준 불명/다른 DB의 보존 재설치는 검증된 별도 복구 절차가 필요하다. 이 기능이 모든 과거·미래 DB를 추측해서 자동 수정하는 것은 아니다.
- 지원 정책: 소스의 허용 목록은 현재 2.0.0.4·2.0.0.5이며, 기존 2.0.0.3 변환 자산이 존재한다는 이유만으로 새 버전 직접 업데이트를 허용하지 않는다. 다음 버전 배포 전 실제 그 버전 EXE로 지원 경로별 신규 설치/업데이트/복원을 검증한 후 확정해야 한다. 허용 목록 자체는 다음 EXE의 검증 완료를 의미하지 않는다. 여러 단계의 임의 DB 변환 경로 자동 생성은 하지 않고 패키지에 명시된 정확한 출발 버전·DB 기준의 검증된 변환만 허용한다.
- 파일 검증: 향후 빌드의 product.json에 product.json 자체를 제외한 프로그램 파일 목록·SHA256을 포함한다. 같은 버전은 설치 패키지의 목록, 다른 버전은 기존 설치 메타데이터의 목록으로 누락/변경 수를 계산한다. 업체 데이터는 이 목록의 교체 대상에 포함하지 않는다. 예전 메타데이터에 목록이 없으면 전체 무결성 확인 불가로 표시하며 확인 완료로 취급하지 않는다. DB 기준 SQL/실행 필수 파일까지 손상돼 안전한 점검·백업을 수행할 수 없는 경우에는 자동 복구가 아니라 차단/본사 점검 대상이다.
- 교체 전: 설치 패키지의 임시 Node로 검사해 기존 실행 파일 손상과 진단기 실행을 분리한다. 설치된 Prisma 모델과 실제 DB를 읽기 전용 migrate diff로 비교하며 Docker/DB가 응답하지 않거나 구조가 다르면 중단한다. 기존 관리자의 prepare로 서비스를 정지하고 데이터 백업 완료를 확인한 후, 현재 runtime·프로그램 메타데이터·활성 release 전체를 해당 백업의 program 폴더에 보관하고 복사한 파일 해시를 program-files.json으로 검증한다. 원본 링크가 발견되면 임의 추적하지 않고 차단한다. 새 관리자의 백업에는 데이터 최상위 설정 파일도 포함한다. 백업이 커질 수 있어 충분한 디스크 공간이 필요하며 실패 시 교체를 진행하지 않는다. 중간 실패 시 기존 서버가 정지됐을 수 있으므로 원인 해결 후 기존 바로가기로 재기동 여부를 확인한다.
- 진행 기록: 데이터 폴더 install-operation.json에 preparing → prepared(백업 위치/프로그램 백업 위치) → files-installed → healthy를 기록한다. 신규/보존 재설치도 기동 확인 기록을 남긴다. healthy는 Web Health·설치 ID·DB SELECT·Redis·MQTT 확인 범위이며 실설비 CNC/카메라·외부 접속 성공을 의미하지 않는다. 이전 작업이 중단됐으면 같은 대상 버전으로 재점검하며 안전한 기존 기준이 남아 있는 경우에만 다시 진행한다. 교체/DB 변환 중단으로 기준이 모호해진 경우 무조건 재시도·자동 초기화하지 않고 차단해 본사 복구를 요구한다. 완전 자동 DB 복원 마법사는 이번 범위에 포함하지 않는다.
- 복구: 설치 버전·SQL 기준·백업 complete.json·program-files.json 및 데이터/설정 시점을 함께 확인한다. 같은 DB 구조이면 검증된 이전 프로그램으로 복귀할 수 있으나 다른 구조이면 프로그램만 되돌리는 rollback을 ROLLBACK_DATABASE_RESTORE_REQUIRED로 차단한다. DB 변환 후 복구에는 이전 프로그램/DB/설정 묶음이 필요하며 업데이트 이후 생산 기록은 별도 보존·이관 판단 후 복구한다. 재설치나 DB 초기화로 해결하지 않는다. 자동 복원·실제 변환 DB의 복구는 차기 배포 검증 과제다.
- 검증: 전체 회귀 44개 파일/436개 통과. 추가 12개 통합 설치 검사에서 판별·하향/미지원 차단·DB 기준 불명 차단·명시 변환 경로·기록 불일치·보존 재설치·파일 누락/변경·범위 밖 목록 차단·비밀 값 없는 진단·실제 CLI 실행/프로그램 백업 해시를 확인했다. 이 CLI 시험의 DB 도구와 prepare는 분리 fixture의 대역이며 실제 고객 DB 변환/pg_restore 시험이 아니다. Node 구문 검사와 Inno 설치 마법사 컴파일 통과. output/unified-installer-compile-check는 가짜 런타임을 사용한 문법 확인 전용으로 설치 금지이며 정식 배포 산출물이 아니다. 전체 결과는 output/unified-installer-tests.json에 기록했다.
- 미검증/배포: 실제 새 EXE의 빈 환경 설치·지원 이전 버전 업데이트·DB 구조 변환/백업 복원·관리자 UAC/설치 마법사 조작·Windows 재부팅·실설비/모바일/외부망은 수행하지 않았다. 기존 2.0.0.5와 이전 버전 EXE·운영 DB/컨테이너·별도 데스크톱은 변경하지 않았다. 현재 프로그램 버전도 올리지 않았으며 새 정식 EXE는 확정 커밋·새 버전·위 검증 후 생성해야 한다. 운영 중 API/Agent 재시작·DB 쓰기는 하지 않았다.
- 구성 영향: 설치/업데이트 런타임·빌드 메타데이터·시작 시 DB 구조 확인 변경. Web·서버 업무 API·Agent·CNC 통신·DB 모델/새 변환 SQL·업체 템플릿/카메라 연결/네트워크 설정 형식 변경은 해당 없음. 기존 미배포 계정 설정/설비별 카메라 변경은 보존하며 접속 방식 선택 기능은 여전히 별도 작업이다. 이번 소스 변경 전 백업은 agent-runtime/startup/rollback-unified-installer-20261203이며 해당 변경만 복원해 이전 작업을 보존할 수 있다. DB/볼륨 삭제 불필요.

#### 2026-12-03 설비별 카메라 관리·본사 전용 권한 — 소스 구현 / EXE 미포함
- 이전: 일반 설정에서 ADMIN/HQ가 카메라를 등록·수정·삭제하고 연결 설비를 별도로 선택했다. 이후: 본사 전용 설비 관리 → 각 설비의 카메라 버튼 → 해당 설비의 카메라 관리 영역에서 추가·편집·삭제/활성 변경한다. 등록 모달의 설비는 현재 선택 설비로 고정한다. 일반 설정의 카메라 목록·연동 토글·편집 폼은 제거한다. 기존 카메라 ID·설비 연결·자격증명·화질/배율 설정은 변환하지 않으며 미지정 카메라는 목록에서 선택해 현재 설비에 연결한다. Windows 자동 시작은 일반 설정의 기존 ADMIN/HQ 권한을 유지한다.
- 파일: pages/MachineAdmin.tsx·Settings.tsx, 신규 components/MachineCameras.tsx·CameraModal.tsx(기존 폼 추출), components/InstallationSetup.tsx의 안내 링크, stores/cameraStore.ts, server/routes/camera.ts 및 cameraDiscoveryApi/Client 검사. 기존 계정 설정 분리 변경은 보존했다. 비어 있는 서버 카메라 목록도 정상 반영해 마지막 삭제 후 이전 항목이 남는 현상을 수정했다. 저장/삭제는 서버 성공 후 로컬에 반영하고 최신 목록을 읽어 타 설비 항목과 서버의 비밀번호 마스크를 보존한다. 전체 목록 저장 API의 기존 동시 편집 경합 한계는 유지되므로 여러 본사 계정이 같은 설정을 동시에 편집하는 병합 처리는 이번 범위 밖이다.
- 권한: POST /api/camera/discover와 PUT /api/camera/configs는 HQ_ENGINEER만 허용한다. 조회·시청·영상 연결 API는 유지한다. 업체관리자/일반사용자의 직접 변경 요청은 403으로 거절한다. 기존 저장 데이터는 그대로 사용하고 서버 재기동 후 권한 정책이 적용된다. 이전 설치본의 ADMIN 카메라 편집은 새 API에 대해 거절되는 의도된 정책 변경이므로 차기 배포는 Web·서버를 동일 버전으로 갱신해야 한다.
- 검증: Web/서버 빌드, 회귀 43개 파일/424개 통과. 실제 라우트/JWT로 USER/ADMIN의 연결 검사·설정 저장 차단, 세 역할의 마스킹된 조회 유지, HQ 저장·비밀번호 보존·공유 원본 처리 검사. 클라이언트는 연결 설비 고정·연결 확인 폼 유지·마지막 삭제 후 빈 목록 반영 검사 통과. 기존 SSR 라우터·Browserslist·청크 크기 경고 유지. 실제 모바일/PC 배치·모달 클릭·실카메라 추가/재생/동시 접속, 별도 데스크톱 업데이트·재부팅은 미검증이다. 운영 카메라 설정에 쓰기하거나 API/Agent/미디어를 재시작하지 않았다.
- 영향: Web·서버 권한 변경. Agent·CNC·DB 구조/데이터 변환·업체 템플릿·설치/자동 시작·카메라 인코더/공유/RTSP/WebRTC/Funnel 경로 변경 해당 없음. Tailscale 비공개/공개·Cloudflare 접속 방식 통합 선택은 이번 카메라 관리 이동에 포함하지 않는다. 2.0.0.5 설치·업데이트 EXE는 보존하며 이 변경은 아직 미배포다.
- 복구: agent-runtime/startup/rollback-machine-cameras-20261203에 작업 전 파일을 보관했다. 이번 변경 파일만 복원하고 신규 두 카메라 컴포넌트 참조를 제거한 뒤 Web/서버를 다시 빌드·적용한다. 백업은 직전 계정 설정 분리 상태이므로 해당 작업을 보존할 수 있다. DB 초기화/복원이나 Docker 볼륨 삭제는 불필요하다.

#### 2026-12-03 계정 설정·본사 설치 설정 분리 — 개발 Web 적용 / EXE 미포함
- 이전: 일반 설정에 내 계정·비밀번호·설치 초기 구성이 함께 있었다. 이후: 사이드바 하단 로그아웃 옆 톱니바퀴 → 계정 설정(`/account/settings`), 본사 전용 Admin → 설치·연결 설정(`/admin/setup`)으로 분리한다. PC·모바일 공통 적용이며 기존 반응형·가로/세로 구분을 유지한다. 모바일 계정 링크는 다른 메뉴처럼 드로어를 닫는다.
- 변경 파일: Web App.tsx, components/Layout.tsx·InstallationSetup.tsx·pages/Settings.tsx, 신규 pages/AccountSettings.tsx·InstallationSettings.tsx, tests/settingsNavigationClient.test.tsx 및 이 문서·BRIEFING.md. 기존 ProfileSettings/PasswordChange 및 API를 재사용한다. 비밀번호 변경 후 재로그인·임시 비밀번호 강제 변경 게이트는 유지한다. 본사 설치 설정의 직접 URL 접근은 일반 사용자/ADMIN에 대해 일반 설정으로 이동시키며 기존 서버 HQ 권한 검사도 유지한다.
- 이동한 초기 체크리스트의 카메라·대표관리자·Windows 자동 시작 안내를 일반 설정 링크로 변경한다. 설치형 서버가 아닌 개발 환경에는 사용 가능 환경을 안내하고 초기 조회 실패 메시지·재확인 버튼을 표시한다. Cloudflare 토큰 저장·자동 기동 제어 로직 자체는 변경하지 않는다. 일반 설정의 Windows 자동 시작(ADMIN/HQ), 사용자 관리·MES 등 기존 기능/권한 유지.
- 배포 영향: Web 변경. 서버·Agent·DB 구조/데이터 변환·템플릿/업체 저장 설정·설치/자동 시작 런타임·카메라 처리 변경 해당 없음. 설정 위치만 이동하므로 기존 저장값 보존. 2.0.0.5 확정 EXE·버전 폴더는 변경하지 않았고 이 화면 구성은 아직 설치/업데이트본에 포함되지 않았다. 차기 새 버전의 동일 묶음으로 배포해야 한다.
- 검증: Web 타입 검사/프로덕션 빌드, 전체 회귀 43개 파일/418개 통과. 추가 6개 렌더 검사에서 3개 권한의 계정 진입/기존 폼, USER/ADMIN의 설치 구성 미마운트, HQ 구성 표시 확인. git diff 공백 검사 통과. SSR 라우터 경고와 기존 Browserslist/청크 크기 경고 있음. 실제 iPhone/Android·태블릿·PC의 클릭/화면 배치·가로 세로 전환, 실제 비밀번호 변경·터널 등록·Windows 재부팅, 새 EXE 설치/업데이트 검증은 이번 작업에서 수행하지 않았다. 실행 중 API/Agent와 실설비는 재시작하지 않았다.
- 복구: 변경 전 파일은 agent-runtime/startup/rollback-settings-navigation-20261203에 보관했다. 이번 Web 파일 변경만 복원하고 새 두 페이지의 라우트/메뉴 참조를 제거한 후 Web을 다시 빌드한다. DB 복원·설정 초기화·Docker 볼륨 삭제는 필요 없다. 다른 개발/연구 자료와 기존 배포본은 보존한다.

#### 2026-12-02 2.0.0.5 생성 및 검증 결과 — 현장/실터널 확인 별도
- 확정 소스 8d543890aebbe08229e0528e5fe2936ad7e85e75의 깨끗한 output/release-source-2.0.0.5 사본에서 전체 빌드했다. 기존 개발 node_modules는 컴파일 도구에만 연결했고 서버 실행 의존성은 독립 설치/로딩 감사했다. containsUncommittedChanges false. 기존 버전 산출물의 검증값이 유지됨을 확인했다.
- 위치: output/releases/2.0.0.5/설치/SmartThinkingPro-Setup-2.0.0.5.exe 및 업데이트/SmartThinkingPro-Update-2.0.0.5.exe. 두 파일은 같은 통합 EXE, 각각 226212194바이트. SHA256 d1948e58e394970f32699a293c3fdc2fa3a150f36e1cc88748cfd44a08f602e4. 변경내역.md·배포정보.json·구성파일.json·검증결과.json 동봉. 확정 파일을 같은 버전으로 덮어쓰지 않는다.
- 포함 확인: cloudflared.exe 2026.11.2/55470800바이트, CLOUDFLARE-LICENSE.txt와 고정 검증 정책·등록 화면, 자동 로그인 개선이 실제 EXE 안에 있다. 업체 템플릿·계정/설비/생산 데이터와 설치키·본사 가입 코드·터널 토큰 원문은 미포함. 초기 Cloudflare 비활성/토큰 없음으로 설치된다. 현재 데스크톱에는 사용자가 Update EXE를 별도 실행해야 하며 원격으로 설치하지 않았다.
- 검증: 회귀 42개 파일/412개 통과. 서버/Web·자체 포함 Agent 새 빌드와 실행 의존성 검사 통과. Inno 추출로 실제 EXE 구성 4525개 해시 전부 일치, 공식 Cloudflare 바이너리 해시 일치. 설치 인증키 정답/오답·비공개 원문/업체 템플릿 제외 검사 통과. 기존 2.0.0.3/2.0.0.4 해시도 일치한다. 기존 Web 큰 청크/Browserslist 및 npm 패키지 경고는 유지했고 이번에 대규모 의존성 교체는 하지 않았다.
- 실제 EXE 최초 실행: 빈 계정/설비/템플릿/이력 DB·Health/Redis/MQTT·본사 12자리 가입·로그인·설정 페이지 통과. 동일 쿠키의 동시 갱신 4개가 같은 후속 쿠키를 반환했다. HQ 토큰 저장을 실제 패키지 API로 실행해 응답·installation.json·작업 이력에 원문 없음, 별도 파일 저장, 설치 상태의 연결 프로그램 포함/초기 비활성/자격정보 없음 확인. 이 시험의 토큰은 가짜이며 실제 터널을 공개하지 않았다.
- 실제 EXE 업데이트: 별도 2.0.0.4 설치 묶음의 계정/전체 템플릿 필드/설비/생산 기록·고정 식별키·파일·설정/포트/설치 ID 보존. 업데이트 전 4 버전의 JWT 모듈로 발급·DB 저장한 지속 로그인 토큰이 5 버전에서 정상 갱신되는 것을 확인했고 기존 HQ 비밀번호 로그인도 통과했다. 4→5 스키마 해시 동일로 DB 변환 없음. 프로그램 종료/재기동 및 업데이트 전 dump의 별도 DB 실제 pg_restore로 기존 구조·전체 원본 기록 복원 통과. 개발 컨테이너 및 시험 컨테이너 ID 유지. 검증 도구는 제작 후 로그인 호환 검사/보고 문구를 보완했으며 EXE 소스 커밋을 소급 변경하지 않았다.
- 전체 생명주기: 같은 빌드에서 별도 본사 템플릿 반입/초기 상태, 루프백 Agent 기동·정상 종료, 합성 1280x720 HLS/공유 미디어 및 WebRTC 활성, DB 백업·복구 설치·보존 제거/재설치·새 시험 데이터만 초기화·새 설치 ID/빈 DB까지 확인했다. 기존 운영 DB/볼륨/실설비는 초기화·삭제·쓰기하지 않았다.
- 미검증: 관리자 Windows 설치 마법사의 실제 클릭/UAC/레지스트리/바로가기 생성, 실제 데스크톱/Windows 재부팅, 실설비 CNC, 실제 Cloudflare 도메인/계정·공개 HTTPS/WebSocket·외부 모바일 로그인/영상·실제 알림, 2.0.0.3에서의 5 직접 업데이트. 도메인/토큰 미등록으로 아직 주소 공유가 가능한 상태는 아니다. WebRTC는 기존 Tailscale TURN을 유지하고 HLS 대체 경로/CDN 조건을 검토해야 한다. 파일 생성·패키지 실행 검증과 완전한 현장 배포 완료를 구분한다.
- 사용/복구: 기존 4 설치를 제거하지 말고 Update 파일의 설치 / 업데이트를 선택하고 기존 폴더를 유지한다. 본사 계정 설정에서 Cloudflare 주소·해당 터널 토큰을 등록한 후 연결을 확인한다. 연결 오류만이면 Cloudflare를 해제하고 로컬/Funnel로 복귀 가능하다. 버전 복구는 하향 버전 차단을 고려해 관리 도구/정확한 이전 프로그램과 보존 설정·DB를 일치시켜 수행한다. 구형 EXE만 바로 실행하는 복구는 보장하지 않는다. DB/고객 데이터를 초기화하지 않는다.


#### 2026-12-02 2.0.0.5 설치·업데이트 제작 진행
- 사용자 승인으로 Cloudflare 연결 준비 기능·실행 파일과 자동 로그인 개선을 새 설치·업데이트본에 포함한다. installer/product.json 및 Inno 기본 표기를 2.0.0.5로 변경하고 기존 산출물은 보존한다. 도메인/실제 터널 토큰을 포함하거나 자동 생성하지 않는다. 정확한 생성 EXE의 최초 실행·2.0.0.4 업데이트·가입/동시 갱신·Cloudflare 설정/인증정보 마스킹·백업 복원을 분리 환경에서 확인한다. 실제 공개 연결 및 Windows 마법사/재부팅 등 남은 검증은 별도로 기록한다.


#### 2026-12-02 Cloudflare 외부 접속 1차 준비 — 소스 구현 / 실주소·EXE 미적용
- 작업 전 복구 기준: 자동 로그인 개선까지 6cf82a02d77efab309b1afc6215ef0ac6aa384cf로 커밋·origin/master 푸시했으며 원격 HEAD 일치 확인. 2.0.0.4 생성/검증 이력 e7efb3c·646ae9d도 함께 푸시됐다. 비공개 코드/설치키·연구/시안·임시파일은 제외했다. Cloudflare 신규 변경은 그 이후 미커밋 작업이며 이번 푸시에 포함됐다고 표시하지 않는다.
- 이전: 설치본 외부 접속 설정이 Tailscale/Funnel 하나뿐이고, 같은 external 설정이 웹 주소·CORS와 카메라 TURN을 함께 제어했다. 이후: installation.json의 새 cloudflare 설정으로 웹 주소를 별도 관리한다. 기존 external은 그대로 두어 Funnel 복구 주소와 현재 TURN 경로를 보존한다. Cloudflare 주소를 우선 표시하되 기존 주소도 함께 보존한다. 등록 계정·설비·템플릿·생산 기록의 DB 구조/데이터 변환은 없다.
- 파일: 새 installer/runtime/cloudflare.cjs, installer/cloudflare-runtime.json, tools/prepare-cloudflare.cjs. installer/runtime/control.cjs·manage.cjs, packages/server/src/routes/installation.ts·index.ts, packages/web/src/components/InstallationSetup.tsx, tools/build-installer.cjs 수정. 기존 media.cjs/network.cjs는 변경하지 않았다. 설정 UI는 PC·Android·iPhone 공통이며 기존 폼 스타일을 사용한다. 서버 변경은 설치본의 HQ 전용 설정 경로에 적용하고 /api 및 /health의 Cache-Control no-store를 추가했다.
- 설정/인증정보: cloudflareEnabled·cloudflareHostname·cloudflareToken을 HQ만 저장한다. URL은 https 호스트만 허용하고 인증정보가 든 URL/포트/경로/루프백을 거절한다. 토큰은 데이터 폴더 network/cloudflare-token에 별도 보관하며 기존 ProgramData 접근 권한을 상속한다. 설치 설정/상태/응답에는 원문을 넣지 않고 작업 이력에는 변경 여부만 저장한다. 원문은 터널 실행 인수 대신 --token-file로 전달한다. 본사 계정 전체 API 키는 요구하지 않는다. 설정 변경 전 설치 설정·기존 토큰을 해당 데이터 폴더 backups/cloudflare-*에 보관하고 파일 저장 실패 시 되돌린다. 이 백업은 보호된 로컬 복구 자료이며 배포에 넣지 않는다.
- 기동/복구: 기존 관리자가 cloudflared를 숨김으로 기동·감시하고 실패 시 5~60초 간격으로 재시도한다. Windows 로그인 자동 시작으로 관리자가 켜질 때 함께 실행하는 방식이며 독립 Windows 서비스 등록은 이번에 추가하지 않았다. 전역 cloudflared 서비스나 다른 설치의 프로세스는 수정/중지하지 않는다. 중지/고아 프로세스 회수 전 설치 ID·실행 파일·토큰 경로·metrics 주소를 확인하고 PID 재사용/다른 프로그램이면 차단한다. 현재 설치 전용 로컬 metrics /ready 및 외부 /health의 status·설치 ID·Redis/MQTT가 일치할 때만 외부 주소 정상으로 판단한다. 30초 이상 지난 상태는 정상으로 표시하지 않는다. 터널 오류는 degraded 상태로 구분해 로컬 웹·CNC/Agent가 계속 동작하도록 한다. Cloudflare가 꺼져 있으면 새 연결을 만들지 않는다.
- 설치/배포 준비: 공식 cloudflared 2026.11.2 Windows amd64를 고정했다. SHA256 555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113, 공식 GitHub release/tag와 LICENSE를 사용한다. 다음 전체 빌드는 이 실행 파일·검증 정책·라이선스를 포함하며 실제 터널 토큰은 포함하지 않는다. 현재 2.0.0.4 확정 EXE와 버전 폴더는 변경하지 않았다. 새 EXE 생성·신규 설치/2.0.0.4 업데이트·재부팅 검증은 아직 하지 않았다.
- 검증: cloudflare.test.ts 9개 + cloudflareApi.test.ts 3개 추가. 호스트 검증·원문 비노출/작업 이력 마스킹·HQ 권한·기존 Funnel 설정 보존·양쪽 Origin 허용·숨김/token-file 실행·설치 ID가 다른 서버 정상 오판 차단·바이너리 불일치 차단·종료 재시도·오래된 상태 거절·PID 소유권 오판 방지·비활성 시 무변경을 검사했다. 전체 42개 파일/412개 통과, 서버 TypeScript·Web 빌드 통과. 기존 큰 청크/Browserslist 경고는 유지한다. 공식 바이너리 실제 --version·옵션을 확인했고 분리된 가짜 토큰 실행이 거절되는 것을 확인했다. 실제 계정으로 인증하거나 터널/공개 주소를 만들지 않았다. output/cloudflare-regression.log·cloudflare-web-build.log·cloudflare-native-check.json에 기록했다.
- 남은 입력/실접속 차단 항목: 본사 관리 도메인·Cloudflare DNS 등록 상태·터널 준비 정보·새 데스크톱 적용 환경이 필요하다. 사용자에게 도메인 유무/등록 상태를 질문했고 아직 답변을 받지 못했다. 실제 DNS/HTTPS 경로, Origin/실제 IP/쿠키, 모바일 자동 로그인, WebSocket 재연결, 파일 전송 크기, 제어권/인터록, 네트워크 단절/재부팅 복구는 실주소에서 검증해야 한다. 설치 토큰은 채팅/공개 문서에 저장하지 않고 배포 후 설정에서 입력한다.
- 카메라 검증 범위: 1차 구현은 기존 Funnel TURN 경로를 유지한다. Cloudflare의 일반 HTTP 터널로 TURN의 TCP 중계를 대체하지 않는다. WebRTC 영상은 기존 TURN을 사용하되 Cloudflare 주소에서 실제 연결·지연·다중 시청은 미검증이다. 자동 HLS 대체 재생은 웹의 HTTP 주소를 통할 수 있으므로 Cloudflare의 영상/CDN 이용 조건과 별도 전달 경로 검토가 남아 있다. 카메라 전체를 Cloudflare로 전환 완료한 것으로 표시하지 않으며 실제 외부 영상 공유 전에 이 항목을 확인한다.
- 실제 설정 순서(후속): 본사 계정에서 도메인을 Cloudflare에 연결 → 업체별 named tunnel/공개 호스트 준비 → 서비스 대상을 해당 설치의 localUrl(http://127.0.0.1:실제포트)로 지정 → 새 프로그램의 HQ 설정에서 호스트/해당 터널 토큰 입력 → 터널/외부 설치 ID 확인 → LTE/5G 로그인·실시간/조작/영상 검증. 임시 trycloudflare 주소를 고객용 고정 주소로 취급하지 않는다.
- 복구: 사전 소스 백업 agent-runtime/startup/rollback-cloudflare-1796213839732 또는 원격 확정 기준 6cf82a0. 이번 변경만 역적용한다. 실제 도입 후에는 Cloudflare를 해제하고 유지된 Funnel/로컬 주소로 접속할 수 있도록 한다. 기존 external·카메라 설정은 덮어쓰지 않는다. DB 초기화/볼륨 삭제 불필요. 현재는 소스 준비만 했으므로 운영 API·Docker·Agent·Tailscale·Cloudflare 계정 설정을 변경하지 않았고 기존 개발 관리 상태 Agent 3대를 확인했다.


#### 2026-12-02 모바일 자동 로그인 해제 개선 — 개발 웹/API 적용 / EXE 미배포
- 이전: API 401 후 갱신의 네트워크/서버 오류까지 모두 로그아웃 처리했고, 시작 복원·토큰 없는 상태 복원·일반 API 갱신이 서로 다른 경로였다. 서버는 폐기 토큰 재요청을 이유와 무관하게 SECURITY_TOKEN_REUSE로 판단해 계정 전체의 미폐기 refresh 토큰을 취소했다. 점검 시 최근 7일 해당 사유로 폐기된 토큰 행 14개, 마지막 2026-12-02 10:15:12 KST 확인(14번의 사건/기기 수를 의미하지 않음). 기기별 원인 확정은 기록 부족으로 불가했다.
- 이후 Web(PC/Android/iPhone 공통 인증 로직, 화면 배치 변경 없음): 새 packages/web/src/lib/refreshSession.ts로 일반 갱신과 시작 복원을 합쳤다. 한 화면에서 중복 요청은 같은 진행 요청을 공유하고 10초 통신 제한을 적용한다. 통신 단절·서버 5xx·과다 요청 등 일시 오류는 로그인/자동 로그인 설정을 유지한다. App.tsx는 시작 복원을 연결 복귀·화면 복귀 및 일시 실패 후 재시도로 회복한다. restoreSession.ts는 계정 확인에도 통신 제한을 두고 일시 오류를 구분한다. api.ts는 늦게 도착한 옛 401에 대해 이미 받은 새 토큰을 사용하고, 공개 로그인 실패는 갱신/로그아웃을 유발하지 않게 한다.
- 로그아웃 보호: authStore.ts의 비저장 authEpoch로 수동 로그인/로그아웃 이후 도착한 갱신·복원 응답이 새 상태를 덮어쓰지 못한다. auth-restore-disabled 표시로 수동 로그아웃 후 쿠키만으로 재로그인되는 상황을 차단한다. 검증된 새 로그인 시 표시를 해제한다. 자동 로그인 미선택의 새 앱/탭 복원 차단, 8시간 access/30일 refresh 기본 기간과 기존 권한 정책은 유지한다.
- 서버: 새 packages/server/src/auth/refreshSession.ts와 routes/auth.ts를 수정했다. 사용자 행 잠금과 단일 DB 트랜잭션으로 교체를 직렬화하고 후속 jti를 서버 비밀 값의 HMAC으로 결정한다. 기존 createdAt/expiresAt/jti/ROTATED 기록만 사용해 새 DB 컬럼/데이터 변환이 없다. 정상 중복은 최초 교체 후 60초 동안 같은 살아 있는 후속 토큰을 돌려주며 원래 만료 시각을 연장하지 않는다. 여러 갱신이 진행된 경우 최대 32단계 내 후속 토큰으로 수렴한다. 유예 밖/폐기/만료/구형 ROTATED에 후속 연결이 없는 토큰은 거절하지만 다른 기기의 정상 세션을 일괄 폐기하지 않는다. 실패 응답에서 쿠키 삭제를 하지 않아 늦은 실패가 새 성공 쿠키를 지우지 못하게 한다. 로그아웃은 같은 잠금으로 후속 세션까지 취소한다. 비밀번호 변경 authVersion·계정 비활성/삭제·명시적 전체 로그아웃은 계속 적용한다. 이미 폐기된 토큰을 되살리지는 않는다.
- 검증: autoLogin.test.ts·autoLoginClient.test.ts 보완, sessionRefreshClient.test.ts 12개 추가. 전체 현재 소스 40개 파일/400개 통과. 서버 TypeScript 및 Web 빌드 통과(기존 청크/Browserslist 경고 유지). 처음 넓은 Vitest 필터가 output의 보관 소스/불완전 백업 시험까지 검색해 실패한 것은 탐색 문제였으며 --dir packages/server/tests로 현재 소스만 검증했다.
- 실제 DB: tools/verify-refresh-session.cjs로 일회성 별도 PostgreSQL 스키마/독립 사용자·토큰을 만들고 종료 후 해당 스키마만 정리했다. 동시 트랜잭션 8개 동일 후속 결과, Node 프로세스 3개 재요청 동일 결과, 다단계 지연 재요청 수렴, 60초 밖 거절 및 다른 기기 보존, 인증 버전/계정 차단, 구 토큰 로그아웃의 후속 취소, 로그아웃/갱신 경합 시 활성 후속 세션 없음, SQL 실패 시 새 토큰 생성·구 토큰 취소 동시 롤백의 8개 시나리오 통과. 시험 스키마의 enum/부분 인덱스 복제 문제를 분리 구성으로 해결했으며 운영 스키마/계정을 변경하지 않았다. output/auth-refresh-verification.json에 결과 보관.
- 개발 적용: 현재 개발 API만 확인 후 재시작했다. Docker/Agent를 재시작하지 않았다. output/auto-login-improvement-result.json에 Health ok·Redis/MQTT·Agent 3개·존재하지 않는 임의 사용자 세션 거절/Set-Cookie 삭제 없음·Vite 새 모듈 제공을 기록했다. 실제 운영 계정으로 로그인/쓰기하지 않았다. 모바일은 새로고침 후 자동 로그인 체크하여 한 번 다시 로그인해야 이미 폐기된 상태를 대체할 수 있다.
- 배포 영향: Web·서버 변경. DB 구조/업체 설정·템플릿·Agent·CNC·카메라·설치/자동 시작 코드 변경 해당 없음. 다음 설치/업데이트에는 Web/서버를 같은 새 버전으로 함께 빌드해야 한다. 2.0.0.4 확정 EXE·해시·버전 폴더는 그대로 보존하며 이번 개선은 소스 커밋 확정 대상이며 EXE 미배포다. 실제 모바일 앱 종료/장시간 백그라운드·통신 전환·여러 브라우저의 체감 동작, 신규 EXE/이전 버전 업데이트·Windows 재부팅은 미검증이다. 60초 정상 중복 허용과 그 이후 거절을 구분하고 서버 재시작 후에도 DB의 후속 기록으로 복원한다.
- 복구: agent-runtime/startup/rollback-auto-login-1796198142484에 변경 전 소스 보관. 이번 변경 파일만 복원/새 인증 도우미 참조를 제거하고 해당 API와 Web을 재시작한다. 기존 DB 구조와 JWT 검증은 호환되므로 DB 초기화/복원·볼륨 삭제 불필요. 이미 폐기된 세션을 강제 복원하지 않고 사용자가 다시 로그인한다. 변경 전 미수정 autoLoginClient.test.ts는 기준 커밋 646ae9d에서 복구 가능하다. 다른 진행 중 연구/시안 자료는 유지한다.


#### 2026-12-02 2.0.0.4 파일 생성 및 패키지 실행 검증 결과
- 확정 소스 e7efb3c935e31c72a82f8f3aa772bdf40e9cb03c를 깨끗한 output/release-source-2.0.0.4 사본에서 빌드했다. 개발 빌드 도구만 기존 node_modules 연결을 사용했고 서버 실행 의존성은 별도 npm 설치/선언·실제 로딩 경계 감사로 개발 환경 fallback을 차단했다. 제품/파일명에 Test 없음, channel release, containsUncommittedChanges false. 기존 2.0.0.3 산출물 해시 보존 확인.
- 산출물: output/releases/2.0.0.4/설치/SmartThinkingPro-Setup-2.0.0.4.exe, 업데이트/SmartThinkingPro-Update-2.0.0.4.exe. 각각 210095243바이트, 동일 SHA256 5bc8003e3b1ddb56032dcf7a8394386d0af3d9ed96b3741142e046b80fa137b8. 같은 통합 EXE이며 두 파일을 모두 실행할 필요 없다. 변경내역.md·배포정보.json·구성파일.json 및 검증결과.json을 동봉한다. 확정 산출물/버전 폴더를 덮어쓰지 않는다.
- 빌드/회귀: Node 24.11.0 / .NET SDK 8.0.416 / Inno Setup 6.7.4. 웹·서버·win-x64 자체 포함 Agent 새 빌드, 전체 회귀 39개 파일/388개 통과. npm의 기존 패키지 경고와 Web의 큰 청크/Browserslist 경고는 유지했고 종속성 대규모 교체는 하지 않았다.
- 실제 EXE 확인: 공개 검사 도구 innounp 2.72.0으로 생성 EXE를 분리 폴더에 풀고 4519개 구성 파일의 SHA256을 전부 대조했다. 중복 저장된 product.json/update-policy.cjs는 동일 EXE의 tmp 파일을 Inno의 app 대상 경로에도 배치해 원본 검증값을 확인했다. 비공개 파일/코드 원문 제외 검사 통과. 실제 EXE 추출 파일로 빈 DB 기동·Health·Redis·MQTT·12자리 본사 가입/로그인·페이지 제공 및 정확한 기존 Test 3에서 업데이트/전체 필드 보존/구조 변환/종료·재실행/백업의 별도 DB 실제 복원까지 다시 통과했다.
- 추가 전체 생명주기: 같은 빌드 묶음에서 본사 템플릿 반입(카운터/툴라이프 보존), 초기 설정 화면, 루프백 Agent 기동/정상 종료, 합성 1280x720 HLS/공유 미디어 및 WebRTC 활성 상태, DB dump/목록 검사, 복구 설치·제거 시 데이터 보존·재설치 연결·잘못된 초기화 확인키 차단·새 시험 데이터만 완전 초기화·재설치 새 ID/빈 DB를 검증했다. 운영 DB/볼륨/실설비에는 초기화·삭제·쓰기 하지 않았다. 기존 개발 컨테이너 ID 유지 확인.
- 미검증: 관리자 Windows 설치 마법사/권한·레지스트리·바로가기 생성의 실제 클릭 절차, 고객 데스크톱, Windows 재부팅, 실설비 CNC, 실제 모바일/외부 접속 및 실제 알림 전달. 이 환경은 관리자 Windows 세션이 아니므로 시스템 전역 설치를 수행하지 않았다. 패키지 파일 생성·실행 검증과 현장 설치 완료를 구분한다. 이 미검증이 남아 있으므로 완전한 고객사 배포 검증 완료로 표시하지 않는다.
- 검증 도구/자료: tools/verify-version-update.cjs·verify-extracted-release.cjs 추가. output/update-smoke·exe-install-smoke의 별도 fixture, output/exe-component-check-2.0.0.4.json 및 cloned output/installation-smoke 결과를 검증결과.json에 모았다. 이 도구와 결과 기록은 빌드 확정 이후 추가된 검증 자료이며 EXE 소스 커밋을 소급 변경하지 않는다.
- 적용/복구: 기존 설치는 제거 없이 Update EXE의 설치 / 업데이트를 선택하고 기존 폴더를 유지한다. 자동 백업 실패/알 수 없는 스키마는 교체 전 차단한다. DB 구조 변환 후 복구는 구형 프로그램만 덮어씌우지 않고 일치하는 database.dump·설정/파일·이전 프로그램을 함께 복원한다. 별도 DB의 pg_restore 복원은 실제 검증했고 운영 DB를 되돌리지는 않았다. 이후 코드 변경은 새 버전에서 재빌드한다.


#### 2026-12-02 2.0.0.4 배포 제작 진행
- 사용자 승인: Test 표기 없이 설치/업데이트 생성. 새 버전 2.0.0.4, 기존 2.0.0.3 보존. 정확한 기존 스키마에서만 백업 후 템플릿 식별키 변환을 허용하는 배포 절차 추가. 현재 개발 작업 폴더의 관련 앱/설치 수정은 확정 커밋 후 깨끗한 별도 소스 사본으로 빌드한다. 비관련 연구/시안 자료 및 비밀 값 제외. 실제 검증 결과는 완료 후 추가한다.


#### 2026-12-02 본사 가입 코드 12자리 연동 — 개발 적용 / 미배포
- 이전: 설치 시 HQ 가입 코드를 임의 생성해 installation.json 및 initial-registration.txt에 평문 표시하고 서버가 HQ_REGISTRATION_CODE와 직접 비교했다. 이후: 본사 비공개 docs/private/installation-key.txt의 기존 코드에서 하이픈만 제거한 연속 12자리를 공통 사용한다. 설치 인증키는 변경하지 않았다. 입력 시 대소문자/공백/하이픈을 정규화하지만 보관/안내 형식은 연속 12자리다. 서버는 고정 길이 검증값과 일정 시간 비교하며 누락/형식 오류 시 HQ 가입만 거절한다. 기존 고객 코드 등록은 USER로 유지하고 IP/계정별 기존 가입 시도 제한도 유지한다.
- 서버/Web 파일: packages/server/src/auth/registrationCode.ts 추가, routes/auth.ts에서 새 검증으로 교체. Register.tsx는 공통 PC/모바일의 가입 코드 안내만 일반화했다. 레이아웃/기기별 배치 변경 없음. packages/server/.env에 검증값을 적용하고 평문 HQ 설정 제거(비공개). API만 재시작했으며 Agent/Docker 재시작 없이 Health·Redis·MQTT 정상 확인.
- 설치/시험 파일: installer/runtime/manage.cjs는 설치 메타데이터의 검증값만 전달하고 신규 랜덤 코드 생성/안내를 중단한다. initialize는 검증값 없으면 변경 전 차단한다. 기존 설정의 hqRegistrationCode만 제거하기 전 backups/hq-registration-*에 설치 설정·기존 안내를 백업하며 사용자 추가 설정/외부 URL/포트/비밀 값 및 데이터는 보존한다. 예전 자동 생성 안내만 비밀 없는 안내로 바꾼다. 백업은 고객 PC 안의 복구 자료이며 새 원문 코드가 아니다. 빌드 전용 tools/hq-registration.cjs는 기존 비공개 12자리와 검증값 일치를 확인하고 임의 재생성/회전을 금지한다. tools/build-installer.cjs는 검증값만 payload/product.json에 포함하고 원문 연속형/하이픈형 유출을 스트림 검사해 차단한다. .gitignore에 installer/hq-registration.sha256 추가. tools/verify-installer.cjs·verify-install-key.cjs·verify-account-policy.cjs를 새 방식에 맞췄다. 해당 본사 도구/비공개 문서는 payload 복사 대상이 아니다.
- 영향: Web 가입 안내·서버 가입 인증·설치 초기 안내/코드 필드 변환에 해당. DB 구조/기존 계정/업체 가입 코드/설비·템플릿/Agent/CNC/카메라/자동 시작 동작 변경은 해당 없음. 기존 평문/설치별 코드로 새 HQ 가입은 불가하지만 이미 개설한 계정의 로그인은 그대로다. 향후 코드 회전은 별도 승인 및 검증값 배포가 필요하다.
- 검증: 서버 전체 37개 파일/385개 테스트 통과(본사/일반 가입 및 잘못된 코드·비문자 입력·검증값 누락 포함), 추가 hqInstaller.test.ts 2개 통과(신규 설정, 기존 설정/데이터 보존·원본 백업, 검증값 없는 초기화 차단, 버퍼 경계와 하이픈형 원문 누출 차단). 서버 TypeScript 및 Web 빌드 통과. release-package 3개 통과. Web의 기존 큰 청크/Browserslist 경고는 남아 있다. 첫 제한 환경의 HTTP 테스트는 EACCES로 실패했으며 로컬 통신 허용 환경 재검사에서 통과했다.
- 개발 운영 확인: output/hq-registration-dev-check.json에 Health ok/Redis·MQTT 연결, 새 코드가 인증을 통과한 뒤 기존 ID 중복 거절(409 DUPLICATE), 계정 수 불변을 기록했다. 실제 신규 계정을 운영 DB에 만들지는 않았다. private 파일의 12자리/하이픈 없음, 기존 32자리 설치 인증키 보존 확인. 비공개 값은 출력/응답/추적 문서에 기록하지 않았다.
- 배포 상태/남은 확인: 미커밋·정식 EXE 미생성. 기존 2.0.0.3 Test 3/수리 ZIP을 변경하거나 새 코드가 자동 적용된 것으로 표시하지 않는다. 설치 초기화의 데이터 보존은 분리 폴더 시험이며 실제 생성 EXE의 신규 설치 및 Test 3에서 업데이트, 기존 HQ 로그인/모바일 가입·Windows 재부팅 검증은 미실시다. 다음 배포는 새 버전의 확정 커밋에서 웹/서버/runtime/검증값을 함께 새로 빌드하고 DB 구조 호환 게이트 및 지원 이전 버전 절차를 별도로 검증해야 한다. runtime만 구형 서버에 덮어씌우지 않는다.
- 복구: 소스/개발 환경 변경 전 agent-runtime/startup/rollback-hq-registration-1796190088394에 대상 파일과 server.env 백업. private 문서는 docs/private/installation-key.txt.before-hq-link.bak에 보관. 이번 변경 부분만 역적용하고 개발 .env를 되돌린 뒤 API를 재시작한다. 개발 DB 초기화/볼륨 삭제 불필요. 향후 설치 변환을 되돌릴 때는 일치하는 구형 프로그램과 설정 백업을 함께 복구한다. 다른 변경이나 이후 업체 설정은 덮어쓰지 않는다.


#### 2026-12-02 Test 3 기동 복구·실행 의존성 검증 — 원본 수정/개발 복구 ZIP, 정식 EXE 미생성

- 원인: 신규 데스크톱에서는 Docker/DB/Redis/MQTT가 준비됐지만 Node가 pushService의 web-push를 못 찾아 종료해 17300을 열지 못했다. 원본 루트 package.json·lock에는 web-push 3.6.7이 있으나 packages/server/package.json·lock workspace 항목에는 없었다. 빌더가 서버 목록만 가져와 배포 manifest/lock/모듈에서 누락됐다. 이전 시험 경로가 개발 프로젝트 내부여서 설치본 createRequire가 `C:\Star-WebCNC\node_modules\web-push\src\index.js`로 빠져나가는 것을 확인했다. cookie도 서버가 직접 require하면서 express에 의존한 선언 누락이었다. launch.vbs는 끝에 / 없는 주소에 health/settings를 붙이는 별도 결함이었다. 기존 Test 3 검증 기록은 당시 개발 폴더에서 수행한 이력이며 독립 PC 실행 보장으로 해석하지 않는다.
- 원본 수정 파일: 루트 package.json·package-lock.json, packages/server/package.json에서 web-push와 @types/web-push를 서버 workspace로 정리하고 cookie 실행 의존성을 선언했다. installer/runtime/api-host.cjs·새 dependencies.cjs는 직접/하위 모듈이 설치 서버·runtime 경계를 벗어나지 못하게 한다. manage.cjs·새 startup-state.cjs는 실행 요청/정상 기동 분리, HTTP/설치 ID/Redis/MQTT 및 SELECT 1 확인, 실제 오류와 현재 서버 시도 로그 수집·비밀 값 마스킹·실패 상태 기록을 추가했다. NODE_PATH/NODE_OPTIONS를 비워 개발 환경 주입을 방지한다. 서버 소스/스키마 자체는 이번에 변경하지 않았다.
- 런처/오류: launch.vbs는 숨김 Node open 명령의 얇은 진입점으로 바꾸고 새 launcher.cjs가 URL 객체로 /health·/settings를 만든다. 기본 180초 범위 안에서 확인하며 실패 원인과 launcher/server/bootstrap 로그 위치를 새 startup-error.vbs로 표시하고 사용자가 로그 폴더 열기를 선택할 수 있다. 관리자 프로세스는 3회 연속 서버 종료 또는 약 5분 기동 감시 시간(각 외부 명령의 별도 제한 시간 포함) 초과 후 자동 시작 재시도를 중단한다. 실패 원인 수정 후 아이콘을 다시 열면 재시도한다. Agent/카메라만 실패한 경우 웹에 진입해 설정할 수 있도록 degraded 상태는 허용한다. installer/SmartThinkingPro.iss의 로그 폴더 바로가기는 explorer.exe에 경로를 인수로 전달한다. 기존 데스크톱의 Shell 클릭 원인은 미확정이며 기존 바로가기를 자동 교체하지는 않는다.
- 빌드/시험 도구: tools/build-installer.cjs는 source lock의 버전으로 실행 의존성을 별도 설치하고 FFmpeg도 개발 폴더에서 복사하지 않는다. 부분 --refresh-app/--compile-only를 차단하고 미커밋 빌드는 --trial을 명시해야 한다. Node registerHooks가 없는 빌더는 차단하며 검증 런타임은 Node 24.11.0이다. 새 tools/verify-runtime-dependencies.cjs가 컴파일된 JS의 직접 import 선언·workspace lock과 설치 경계·새 프로세스의 하위 의존성 실제 로딩을 검사한다. tools/verify-installer.cjs에도 검사를 선행시켜 개발 환경 fallback 성공을 방지하고 현재 카메라 원본 모델의 경로를 사용하도록 정리했다. 새 tools/verify-production-runtime.cjs는 개발 node_modules 복사 없이 실행 환경을 준비해 감사한다. 기존 종속성의 deprecation/보안 관련 npm 경고는 로그에 남겼으며 이번에는 대규모 패키지 버전 교체나 보안 감사로 범위를 넓히지 않았다.
- 데스크톱 복구 자료: `output/repairs/Test3-startup-repair-2026-12-02T00-54-26-951Z.zip` 및 .sha256. 압축을 완전히 풀어 폴더 전체를 옮기고 Repair-Test3.cmd를 관리자 권한으로 실행한다. Test 3 원본 프로그램 해시·설치 소유권이 맞고 web-push가 아직 없을 때만 적용한다. 변경 전 runtime/package 파일을 데이터 폴더 `backups/startup-repair-*`에 먼저 백업한 후 해당 관리 프로세스/API·Agent를 정상 중지한다. web-push 하위 모듈은 web-push/node_modules 안에 격리해 기존 공용 패키지를 덮어쓰지 않는다. 서버 package.json/lock 및 7개 runtime 파일만 갱신하고 새 서버 dist/Prisma/DB/설비·템플릿·자동 시작 설정은 교체하지 않는다. 적용 후 해당 서버만 재기동하고 웹/Health/설정/로그인 페이지 제공 및 DB·Redis·MQTT 준비를 확인해 백업 폴더 verification.json에 남긴다. 로그인 비밀번호·실제 CNC/알림·재부팅은 이 스크립트가 대신 확인하지 않는다. 원본 불일치/이미 복구된 설치는 덮어쓰지 않고 중단하므로 메시지와 백업을 보존한다.
- 복구 자료 관련 소스: 새 installer/runtime/repair.cjs, tools/build-startup-repair.cjs·repair-installed-test3.cjs·verify-startup-repair.cjs. 복구 ZIP은 기존 Test 3 패키지를 기준으로 한 개발용 수리 자료이며 정식 설치/업데이트 EXE가 아니다. repair-manifest.json은 154개 payload 파일 검증값과 대상 원본 해시를 포함하고 repair-package-info.json은 기준 커밋 c08057c/미커밋 상태를 기록한다. ZIP을 다시 추출해 154개 파일 검증값 일치를 확인했고 인증키 원문 미포함·시험한 runtime과 현재 소스 일치를 확인했다. 기존 버전/EXE는 덮어쓰지 않았다.
- 구성 영향: 서버 실행 의존성·설치 빌더/런처/진단 영향 있음. Web 코드/Agent 수집·명령/실제 CNC 읽기·쓰기·DB 구조/변환·템플릿/업체 설정·카메라 전송 해당 없음. 실제 데스크톱 경로는 사용자가 전달한 진단 기준 C:\ProgramData\SmartThinkingPro지만 이 작업은 개발 PC BOOK-19K3FEMIJB에서 수행했다. 신규 데스크톱에는 아직 적용하지 않았다. 기존 개발 API/Agent와 카메라를 재시작하지 않았으며 기존 실행 중 컨테이너 ID 보존을 확인했다. 실제 고객 데이터 초기화·볼륨 삭제·불필요한 재설치는 수행하지 않았다. 시험 컨테이너도 삭제하지 않고 정지해 근거 데이터를 보존했다.
- 검증 완료: packages/server/tests/installerStartup.test.ts 9개·installerRepair.test.ts 4개를 포함한 전체 회귀 36개 파일/382개 통과(output/installer-startup-regression.log), Node 배포 관리 3개 통과(output/installer-startup-release-tests.log), 서버 컴파일 성공(output/installer-startup-server-build.log). 새 검사에는 외부/전이 모듈 fallback 거절, URL/Health/서비스 준비 확인, 반복 종료/시간 초과, 진단 마스킹, 백업 선행/DB 보존/rollback/나중 수정 보호가 포함된다. 새 독립 npm 설치에서 직접 import 16개/실행 패키지 17개 확인(output/installer-production-dependencies.log 및 output/runtime-dependency-result-path.txt). VBS/복구 PowerShell은 무동작 사본·AST로 구문만 확인했으며 실제 바탕화면/시작 메뉴 클릭 시험은 아니다.
- 실제 분리 통합 시험: `output/startup-repair-check/2026-12-02T00-59-19-781Z/result.json`, output/startup-repair-integration-verified.log. 상위 개발 모듈 차단 시 원본 web-push 실패를 확인한 후, 독립 Test 3 DB에 미리 만든 계정·비밀번호를 복구 뒤 그대로 사용해 로그인했다. 17300 루트/Health/settings/login 200, DB/Redis/MQTT 준비, 기존 3개 컨테이너 ID/설치 설정 해시 보존, 시험 Agent MQTT 연결 및 자신의 명령 topic 구독, 종료/재실행 후 로그인 보존을 확인했다. 실제 CNC 대신 사용하지 않는 loopback 포트를 사용했고 CNC 연결 실패는 예상된 결과다. 알림은 web-push 실제 의존성 로딩·VAPID/구독 키 생성·암호화 요청 생성을 네트워크 발송 없이 확인했다. 설치 VAPID 미설정 상태에서는 알림 API가 NOT_CONFIGURED 503으로 응답함을 확인했으며 정상 알림 수신으로 표시하지 않는다.
- 복원 검증: 같은 정지된 시험 설치에서 변경 전 프로그램 파일을 실제 복원해 모든 원본 해시가 일치하고 새 web-push 폴더가 제거됐으며 DB 파일 전체 트리 해시가 전후 같았다(`.../rollback-result.json`). 되돌리기는 support/execute.cjs에 설치 폴더·복구 자료 폴더·--rollback·표시된 백업 폴더를 전달한다. 예: `"<설치폴더>\runtime\node.exe" "<복구자료>\support\execute.cjs" "<설치폴더>" "<복구자료>" --rollback "<백업폴더>"`. 후속 수정이 있으면 덮어쓰지 않고 중단하며, 이전 프로그램으로 돌아가면 의존성 누락 문제도 재발할 수 있다. DB/볼륨 복원은 이번 변경에 필요하지 않다.
- 시험 중 구분: 최초 복구 의존성 다운로드는 제한 환경 DNS 오류로 실패했고 허용된 네트워크에서 다시 준비했다. 초기 분리 시험의 Windows NODE_OPTIONS 경로 인용과 Agent CNC-online/heartbeat 기준은 시험 도구 문제로 보완했다. 최종 시험은 위 결과 파일 기준으로 판단한다. Agent MQTT 연결은 실제 로그와 구독 완료로 확인했으며 CNC가 없는 상황의 status 미발행/미온라인을 기동 실패와 혼동하지 않는다.
- 남은 검증/다음 설치본: 신규 데스크톱의 실제 복구 실행·사용자 로그인·로그 폴더/바탕화면 클릭·실제 CNC·실제 브라우저 알림 수신·Windows 재부팅은 미검증이다. VAPID 설정/HTTPS·구독 준비 없이 알림 수신을 보장하지 않는다. 현재 원본은 미커밋이며 새 정식 EXE는 생성하지 않았다. 다음 버전은 확정 커밋·새 버전·깨끗한 전체 빌드에서 위 도구/의존성을 함께 포함해야 한다. 실제 새 EXE로 신규 설치와 Test 3에서 업데이트를 각각 검증해야 하며, 앞선 템플릿 UUID DB 변경에 대한 검증된 변환 없이는 기존 Test 3 업데이트를 허용하지 않는다. 이번 수리 ZIP은 그 DB 변경을 포함하지 않아 이를 대신하지 않는다. 원본 변경 전 백업은 `agent-runtime/startup/rollback-installer-startup-20261202-093057`이며 기존 대시보드/모바일 등 미커밋 작업은 보존했다.

#### 2026-12-04 모바일 Monitoring NC 표시 통일 — 개발 웹 적용 / EXE 미포함
- 기존 Monitoring의 독립 글자 배율, 여백, 탭 순서와 3:2 가로 분할을 제거하고 Scheduler의 NC 모니터 배치를 적용했다. 전용 CSS는 모바일 카메라 패널 크기만 관리한다. Remote Panel·Scheduler 소스와 공통 NC 컴포넌트, 데이터·API·Agent·카메라 전송은 수정하지 않았다.
- Web 빌드 통과. 격리 Chrome에서 모의 설비로 세로 390×844, 가로 844×390, PC 1280×900을 비교했다. 세 화면의 NC 본문 글자 크기와 프로그램 높이가 모두 같았고, Monitoring의 NC 너비는 각 조건에서 Scheduler와 같았다. Remote Panel의 가로 너비는 기존 열 간격 차이로 4px 넓었다. 세로 카메라 탭 전환을 확인했다. 모바일 실기기 및 실시간 설비·카메라 재생은 미검증이다.
- 수정 소스는 Monitoring.tsx와 Monitoring.mobile.css이며 변경 전 사본은 output/dev-runtime/monitoring-layout-*에 보존했다. 필요 시 두 파일만 복원한다.

#### 2026-12-01 모바일 모니터링 가로 크기 정리 — 개발 Web 반영, EXE 미포함

- 변경 전→후: 글로벌 가로 rem 기준 11px과 모바일 고정 px 규칙이 섞여 일부만 커지던 상태→Monitoring 페이지가 열린 동안 1024px 미만 가로의 rem 기준을 세로와 같은 10px로 맞춘다. useLayoutEffect의 페이지 진입/정리로 루트 식별 클래스를 붙였다 제거하며 공통 index.css는 변경하지 않는다. 세로 화면과 PC 규칙은 유지한다. UI는 iPhone 중심 요청에 따라 모바일 공통(Android/태블릿의 같은 크기 구간 포함)으로 적용한다. 1024px 이상은 기존 PC 규칙을 유지한다.
- 가로 배치: NC 모니터:카메라를 50:50→60:40으로 조정하고 최소 열 폭은 0으로 설정한다. 카메라는 60dvh를 기준으로 200~300px 높이를 사용해 NC 내용 길이만큼 늘어나지 않게 한다. 로그는 180px 높이와 스크롤을 사용하고 기존 페이지 세로 스크롤로 잘린 내용을 확인한다. 740px 미만 가로는 설비 정보/인터록 영역과 Path1/Path2를 위아래로 배치해 좁은 열의 경광등·좌표 겹침을 피한다. 설비 선택/모델명은 폭을 제한하고 긴 모델명은 생략 표시한다. 가로 메뉴 버튼 여유 공간을 위해 왼쪽 32px 패딩을 사용한다.
- 수정 파일: packages/web/src/pages/Monitoring.tsx·Monitoring.mobile.css, BRIEFING.md·STARTUP.md. 영향은 Web 모니터링의 모바일 가로 표시와 해당 페이지의 rem 기준뿐이다. 공통 NCMonitor·카운트/툴라이프 데이터/쓰기·서버 API·Agent·DB/변환·템플릿/업체 설정·설치/자동 시작·카메라 전송은 해당 없음. 카메라 표시 컨테이너 크기만 조정했으며 스트림/화질/공유 방식은 유지했다. 서버/Agent 재시작이나 CNC 쓰기는 수행하지 않았다.
- 검증: Web 타입 검사/제품 빌드 성공(output/monitoring-landscape-web-build.log), 카운트 표시/인터록 회귀 34개 통과(output/monitoring-landscape-tests.log), 기존 큰 번들/Browserslist 경고 유지. 실제 Monitoring/NCMonitor/MachineTopBar/CountView/ToolLifeView를 사용하는 분리된 브라우저 시험에서 모의 데이터/API를 사용하고 모든 쓰기 호출은 차단했다. 320×568·390×844·568×320·844×390·1024×768의 모니터/COUNT/TOOL-LIFE 15조합에서 가로 넘침과 축명/좌표 겹침 0개였다. 모바일 프로그램 12px·좌표 숫자 13px·카운트 24px 유지, 844px 가로 rem 기준 11→10px 및 열 비율 변경을 확인했다. 390×844·768×1024 세로와 1440×900 PC에서 173개 요소의 위치/크기·폰트·패딩/여백 전후 일치를 확인했다. 근거는 output/monitoring-landscape-check/results.json, 시험 도구는 output/verify-monitoring-landscape.cjs이며 배포에는 넣지 않는다. 새 구현을 그대로 따라 하는 단위 검사는 추가하지 않았다.
- 미검증: 실제 iPhone Safari/홈 화면 앱의 회전·브라우저 주소창·노치 safe-area, iOS 글자 크기 접근성 설정, 실제 Android/태블릿, 실카메라 활성 상태와 장시간 재생, 실제 모바일 입력 조작, 신규 EXE 설치/이전 EXE 업데이트. 인증된 실설비 UI를 눌러 검증한 것은 아니다. 시험 화면의 카메라는 미설정 상태이며 카메라 연동 로직은 변경하지 않았다. 다른 페이지 복귀 시 루트 클래스 제거는 구현했으나 실제 앱의 페이지 전환은 별도 확인이 필요하다.
- 백업/복구: `C:\Star-WebCNC\agent-runtime\startup\rollback-monitoring-landscape-20261201-182314`에 변경 전 두 소스와 기존 문서를 보관했다(output/monitoring-landscape-backup-path.txt). 후속 수정 여부를 비교한 뒤 Monitoring.tsx·Monitoring.mobile.css 두 파일만 복원하고 새로고침한다. 문서는 전체 덮어쓰기 대신 복구 이력을 추가한다. 직전 대시보드 POP·제어권 안내·대기색 변경은 유지한다. DB 복원/Agent 재시작은 불필요하다. 미커밋 개발 적용이며 설치/업데이트 EXE에는 미포함이다.

#### 2026-12-01 대시보드 POP 생산 요약 시험 적용 — 개발 Web 반영, EXE 미포함

- 작업 전 복구 기준: `C:\Star-WebCNC\agent-runtime\startup\rollback-dashboard-production-20261201-180141`에 Dashboard.tsx·CardView.tsx·FactoryView.tsx·dashboardDisplay.ts·기존 문서와 당시 미커밋 binary patch/기준 Git c08057c를 보관했다. output/dashboard-production-backup-path.txt가 위치를 가리킨다. 작업 직전 대기색 #D6C777와 제어권 안내 개선은 보존한다. 현재 Git HEAD로 전체 초기화하면 이 직전 미커밋 변경도 사라지므로 복구에 사용하지 않는다.
- 이전→이후: 설비 상태/카운트 위주 대시보드→상단에 POP 당일 생산량과 시간대 막대, 현재 가동 대수/비율, 당일 누적 가동시간 합계를 추가한다. 카드에는 최근 생산 항목과 큰 오늘 생산량을 추가하고 CNC 카운트/프리셋은 현재 카운트가 앞에 오도록 명시해 일일 실적과 구분한다. 유효한 값만 진행률로 계산해 0~100% 범위로 제한하며 소수점은 버린다. 기존 가동률/사이클 타임/Path1·Path2/모드/스핀들·빠른 이동은 보존한다. 레이아웃 도형 내부 하단에 최근 생산 항목·오늘 수량을 짧게 표시하고 편집 모드에서는 숨긴다. 도형 위치/크기/회전/라벨/업체 저장 설정은 수정하지 않는다.
- 실적/명칭: 기존 productionApi.getStats('today')와 parsePopData를 사용한다. 당일은 KST 기준이며 추정·보정이 포함되고 확인 필요 수량은 제외된 기존 POP 실적을 그대로 사용한다. 추정/보정 포함 표시와 조회 시각·실패 시 마지막 집계 안내를 제공한다. 최근 제품명은 기존 서버의 코멘트 우선순위가 반영된 가장 최근 완료 실적이다. 현재 가동 프로그램과 다를 수 있어 `최근 생산 항목`으로 표시한다. 완료 실적 없을 때 현재 프로그램 코멘트/번호는 별도로 미확인을 표시하며 제품명을 새로 추측하지 않는다. 미조회는 `—`, 0 실적은 0이다. 전체 가동률 산식은 만들지 않고 POP의 기록된 누적 가동시간을 합산한다.
- 조회 관리: 대시보드 단일 조회 결과를 자식에게 전달하고 완료 후 10초 뒤 재조회한다. 요청 겹침과 언마운트 후 상태 반영을 방지하고 숨긴 화면에서는 조회를 쉬며 복귀 때 재조회한다. 실패 시 마지막 유효 결과를 보존하고 지연 표시하며 KST 날짜가 바뀌면 전날 결과는 오늘 수량에서 제외한다. 새로운 서버 API/캐시/DB 구조/Agent 수집 구현은 추가하지 않았다. 동시 사용자가 늘면 기존 POP 집계 API의 조회 부하는 사용자 수에 따라 증가하므로 대규모 실사용 부하는 이번 검증에 포함되지 않는다.
- 수정/추가 파일: packages/web/src/components/Dashboard.tsx·CardView.tsx·FactoryView.tsx, 새 components/DashboardProductionSummary.tsx·lib/dashboardProduction.ts, packages/server/tests/dashboardProduction.test.tsx, BRIEFING.md·STARTUP.md. 서버 폴더의 새 파일은 Web 표시 검사이며 서버 운영 코드는 수정하지 않았다. 영향: Web/기존 읽기 API 호출량 있음, PC/모바일(Android·iPhone)/태블릿/가로·세로 공통. Agent·CNC 읽기/쓰기 주소·제어권/인터록·생산 집계 방식·DB/변환·템플릿/업체 설정·설치/자동 시작·카메라 해당 없음. 서버/Agent 재시작, 운영 데이터 변경, EXE 생성·커밋/푸시는 실행하지 않았다.
- 검증: 새 의미/표시 검사 14개·기존 설비명 2개 통과. 전체 `vitest run packages/server/tests` 34개 파일/369개 검사 통과(output/dashboard-production-regression.log), Node 전용 배포 관리 3개 별도 통과(output/dashboard-production-release-tests.log). 최초 제한 환경의 전체 검사는 로컬 소켓 EACCES로 실패했고, 권한 허용 후 루트 전체 검색은 Node 전용 검사까지 Vitest가 읽어 suite 오류가 났다. 검사 대상을 올바르게 분리한 최종 결과가 위 통과 수치다. Web 타입 검사/제품 빌드 성공(output/dashboard-production-web-build.log), 기존 큰 번들 경고 유지.
- 화면/운영 확인: 실제 컴포넌트를 쓰는 읽기 전용 합성 화면(output/dashboard-production/preview.html)을 브라우저에서 PC·390×844 화면으로 시각 확인하고 320×568·844×390에서 가로 넘침 없음을 확인했다. SSR 화면이라 클릭·폴링 동작 검증을 대체하지 않는다. 운영 기존 POP API 200, 설비 행 3개/생산 항목 1개와 최신 Dashboard 모듈 제공을 확인했다(output/dashboard-production-live.json). 읽기 점검 중 CNC 쓰기/DB 변경 없음. 실제 인증된 대시보드 화면·iPhone/Android 실기기·장시간 갱신/자정/장애복구·복수 사용자 부하와 신규 EXE 설치/이전 EXE 업데이트는 미검증이다.
- 복구: 후속 변경 여부를 비교한 뒤 위 백업의 Dashboard.tsx·CardView.tsx·FactoryView.tsx 세 파일만 복원하고 새로고침한다. 두 신규 Web 모듈은 이전 화면에서 참조하지 않으므로 비활성화되며 해당 검사도 이번 범위로 구분한다. 문서는 전체 덮어쓰기 대신 복구 이력을 추가한다. 현재업체 데이터/설정·DB를 복원하거나 Agent를 재시작할 필요는 없다. 이번 적용은 미커밋 개발 시험이며 기존 EXE 미포함이다. 정식 설치/업데이트 반영은 확정 커밋에서 새 버전 빌드 및 양쪽 설치 검증 후 진행한다.

#### 2026-12-01 대시보드 대기 설비 색상 구분 — 개발 Web 반영, EXE 미포함

- 후속 승인 조정: 최초 yellow-200(#fef08a)의 밝은 레몬빛을 낮춰 최종 `#D6C777`로 변경했다. 기존 세 소스에서 상태색·레이아웃 범례·카드 바탕을 맞췄으며 바탕은 밝은 화면 10%/어두운 화면 5% 투명도를 쓴다. 기존 글씨 대비와 나머지 상태는 유지한다. PC/모바일/태블릿/방향 공통, Web 외 서버·Agent·DB·템플릿/설정·설치/자동 시작·카메라 영향 없음. 미커밋·EXE 미포함이며 실제 기기 색감은 미검증이다. 이번 조정만 복구할 때는 상태색/범례를 yellow-200으로, 카드 바탕을 이전 yellow-50/dark:yellow-900/10으로 되돌린다. 이전 기능 변경은 보존한다.
- 이전→이후: 대기 상태 slate-400 회색→yellow-200(#fef08a) 연한 노란색. 카드뷰 상태 바/상태 배지/상태색 진행률, 레이아웃 설비색과 범례, 대기 집계 표시를 통일했다. 대기 카드 배경은 밝은 화면 yellow-50/어두운 화면 yellow-900의 옅은 색으로 표시하고 배지 글씨는 yellow-900으로 대비를 확보한다. 공통 상태 글씨는 밝은 화면 yellow-700/어두운 화면 yellow-300을 사용한다.
- 변경 파일: packages/web/src/lib/constants.ts, components/CardView.tsx·FactoryView.tsx 및 기존 문서. 공통 상태색을 사용하는 MachineCard 상태점/문자도 동일하게 바뀐다. 가동·알람·오프라인 색상과 상태 판정은 유지한다. PC/모바일(Android/iPhone)/태블릿/가로·세로 공통 색상 변경이며 배치 변경은 없다.
- 영향: Web 표시만 해당. 서버·Agent·DB/변환·템플릿/업체 설정·설치/자동 시작·카메라 해당 없음. 개발 Vite에 반영하며 서버/Agent 재기동, CNC 조작·쓰기, 설치/업데이트 파일 생성은 하지 않는다. 별도 구현 대응 검사는 추가하지 않고 Web 타입 검사/빌드와 diff 확인으로 검증한다. 실제 PC/모바일의 색상 체감은 사용자 확인 대상으로 남긴다.
- 검증 결과: Web 타입 검사/제품 빌드 성공(output/dashboard-idle-web-build.log), 후속 색감 조정도 타입 검사/빌드 성공(output/dashboard-idle-muted-web-build.log), diff 공백 검사 통과. 기존 큰 번들 경고는 유지한다. 실제 브라우저 시각 검증은 수행하지 않았다.
- 복구: 이번 세 소스의 대기색/카드 클래스 변경만 역적용 후 새로고침한다. 직전 제어권 안내 변경을 포함한 다른 미커밋 작업은 보존한다. DB 복원·Agent 재시작은 필요 없다. 미커밋·정식 EXE 미배포 상태다.

#### 2026-12-01 조작반 제어권·인터록 안내 통합 — 개발 Web 반영, EXE 미포함

- 기준 c08057c 대비 이전→이후: 박스에는 제어권 상태, 아래에는 별도 인터록 사유가 중복 표시→기존 박스의 본인/타인 보유 안내를 우선하고 보유자 없을 때 인터록 사유 또는 획득 안내를 표시한다. 조건 불만족은 항목명 나열 없이 `인터록 조건을 확인해 주세요`; 개별 상태는 기존 우측 표시에서 확인한다. 신호 확인 불가도 항목명 없이 표시하며 신호 미수신/만료·설정 적용 대기 안내는 구분한다. 다른 사용자 보유에 기존과 동일한 타이머 글꼴로 남은 시간을 추가했다. 박스/글씨 크기·초록/빨강/노랑 색상은 유지한다.
- 변경 파일: packages/web/src/components/MachineTopBar.tsx, packages/web/src/pages/RemoteControl.tsx, packages/server/tests/controlStatusNotice.test.tsx 및 기존 문서. 타이머 관찰 범위만 타인까지 확장하고 만료 시 해제 요청은 기존 본인 보유에 한정했다. 남은 시간의 기존 클라이언트 추정 방식은 유지하므로 서로 다른 브라우저의 제어권 기간 설정에 따른 차이는 이번 범위에서 개선하지 않았다.
- 영향: Web 안내 표시만 영향 있음, PC/모바일/Android/iPhone/태블릿/가로·세로 공통. 서버 API·Agent·DB 구조/변환·템플릿/업체 설정·설치/자동 시작·카메라 해당 없음. 제어권 권한·서버/Agent 인터록 판정·정지/해제 예외·실제 CNC 읽기/쓰기는 변경하지 않았다. 서버나 Agent 재기동 없이 개발 Web에 반영한다.
- 검증: 표시 우선순위/일반 조건 문구/신호·설정 진단/타인 이름·타이머/본인 활성·연장 보존 7개와 기존 인터록 12개, 총 19개 통과(output/control-status-tests.log). Web 타입 검사와 제품 빌드 성공(output/control-status-web-build.log), 기존 큰 번들 경고 유지. SSR 기반 표시 검증이며 실제 브라우저 화면·실시간 타이머 진행·복수 계정 연장/만료 동기화와 실제 PC/모바일 화면은 미검증이다. CNC 조작은 실행하지 않았다.
- 배포/복구: 미커밋 개발 적용, 설치/업데이트 EXE 생성·포함 없음. 후속 변경 여부를 확인하고 위 Web 두 파일만 c08057c 버전으로 복원 후 웹 새로고침하면 이전 표시로 돌아간다. DB 복원/변환과 Agent 재시작은 필요하지 않다. 새 표시 검사는 복구 시 함께 제외하며 관련 없는 누적 작업은 되돌리지 않는다.

#### 2026-12-01 카메라 개선 테스트 기준 소스 보관

- 사용자 확인으로 현재 카메라 공유 방식을 테스트 기준으로 고정하고 누적 프로그램·검증·변경 문서를 함께 Git 커밋/푸시한다. 앞선 항목의 미커밋 표시는 각 작업 당시 상태이며 이 보관 이후에는 해당 커밋을 기준으로 추적한다. 새 기능 변경·EXE 생성·운영 재시작은 수행하지 않는다.
- 설치 인증키 원문과 검증 해시, 운영 DB/비밀번호/백업, 빌드 산출물, 별도 연구자료·UI 시안·임시 파일은 제외한다. 설치 검증 해시는 본사 로컬 관리 파일로 유지하므로 다른 개발 PC에서 설치 빌드할 때 별도 제공이 필요하다. 설치/업데이트 EXE에는 아직 이 누적 소스가 반영되지 않았다. 테스트 기준 소스를 되돌리더라도 DB 구조 변경은 이전 항목의 백업/변환 복구 절차를 별도로 따른다.

#### 2026-12-01 동일 카메라 원본 공유 — 개발 운영 적용, EXE 미포함

- 이전→이후: 동일 물리 카메라를 5개 ID로 등록하면 일부는 직접 RTSP를 열고 MJPEG 인코더도 ID별 중복 생성→접속 IP·포트·영상 경로·계정으로 원본을 묶어 물리 입력 하나와 출력 중계를 공유한다. 이전 로그 표본에서 `429 Stream Up To Limit` 14건을 확인했다. WebRTC/HLS 및 MJPEG 모두 공유 중계만 읽으며 중계 실패 시 직접 카메라 접속으로 우회하지 않는다. 원본/계정/경로가 다른 카메라는 별도 입력이다. 시청 수가 늘 때 서버 출력 부하는 여전히 증가하며 무제한 동시 접속을 보장하지 않는다.
- 수정/추가: 서버 lib/cameraSources.ts·cameraRelay.ts, routes/camera.ts·cameraMedia.ts, Web CameraStream.tsx·lib/api.ts·vite.config.ts, docker/mediamtx.camera-pilot.yml, installer/runtime/media.cjs·manage.cjs, tools/windows-startup.cjs·camera-transport.cjs, 관련 회귀 검사와 tools/verify-camera-sharing.cjs. MediaMTX 경로 생성은 원본별 동시 요청을 합치고 기존 정상 입력은 재사용한다. 설정 저장 후 사용하지 않는 소유 경로만 정리한다. 기존 공유 경로를 기억하는 legacySourceKey를 transport.json에 추가해 대표 등록 변경에도 연결을 유지한다. loopback 제어 API와 기존 외부 인증 범위는 유지했다. API 규격 참조: https://raw.githubusercontent.com/bluenviron/mediamtx/v1.21.3/api/openapi.yaml.
- 보존/정리: 등록 ID·이름·배율·설비 연결·현재 DB 설정은 변경하지 않았다. 빈 기존 비밀번호는 같은 원본의 유효값으로 읽고 서로 다른 비어 있지 않은 비밀번호는 충돌로 거절한다. 의도적인 비밀번호 변경은 같은 원본 등록에만 반영한다. MJPEG는 원본/해상도/fps별 인코더 공유, 소유자별 종료 요청, 15초 heartbeat와 45초 유효기간을 사용한다. 정리 타이머/3초 인코더 유예 때문에 실제 자원 회수에는 추가 시간이 들며 분리 시험에서 약 62.3초였다. Vite도 브라우저 종료 시 상류 연결을 닫는다. 기존 HLS→RTC 전환 정리 동작은 유지했다.
- 구성 영향: Web/API/카메라 중계와 설치·자동 시작 스크립트 영향 있음(PC·모바일 공통, 화면 배치 변경 없음). 설치본은 같은 서버 원본 분류기로 설정을 생성하고 인스턴스별 CAMERA_MEDIA_API_PORT를 전달한다. 이름/배율/중복 등록만 바뀌면 원본 재시작을 유발하지 않도록 구성 서명을 계산한다. Agent·CNC 통신/폴링/쓰기/인터록·DB 구조/변환·템플릿은 해당 없음. 업체 카메라 DB와 자동 시작 활성 여부도 유지했다. transport.json에 원본 식별 해시만 추가했으며 비밀 값은 보존했다.
- 검증: 32개 검사 파일/348개 회귀 통과, 서버 컴파일 및 Web 제품 빌드 통과(기존 번들 크기 경고 유지). 분리된 실제 MediaMTX/FFmpeg 합성 영상 시험에서 2개 기기 역할·5개 등록·10개 동시 MJPEG 시청이 물리 입력 1개/중계 경로 2개를 사용했다. full 6개·thumb 4개 공유, 명시 종료, 타 사용자 종료 거절, heartbeat 만료 자동 회수를 확인했고 시험 컨테이너/네트워크를 정리했다. 근거: output/camera-sharing-tests.log, camera-sharing-server-build.log, camera-sharing-web-build.log, camera-sharing-integration.log.
- 운영 적용/검증: API listener만 재기동하고 기존 coordinator/활성 Agent 3개 PID를 유지했다. Docker 중계와 TURN은 재시작하지 않았다. 외부 HTTPS에서 실제 등록 5개 재생 정보와 HLS 정상, MJPEG 5개 영상 프레임 및 자신의 연결 종료를 확인했다. 물리 입력/인코더 readyTime이 적용 전과 동일했고 1280×720·20fps, DB 카메라 설정 불변, 점검 중 신규 한도 초과 오류 0건이었다. 기존 직접 카메라 FFmpeg worker 0개도 확인했다. 캐시된 telemetry API 5회 평균 37ms는 HTTP 응답 근거이며 CNC 폴링 속도를 측정한 값은 아니다. 근거: output/camera-sharing-before.json, camera-sharing-live-result.json, camera-sharing-live.log, camera-sharing-process-check.json. CNC 조작/쓰기 명령은 보내지 않았다.
- 미검증/배포 제외: 실제 PC·iPhone 브라우저 동시 재생/화면 전환/체감 지연과 화질, 실제 전원 재인가·Windows 재부팅, 다른 제조사/다른 물리 원본, 실제 카메라 비밀번호 변경, 새 EXE 신규 설치/지원 이전 버전 업데이트는 미검증이다. 이전 RTC 협상 timeout 등 네트워크 문제 전체를 해결했다고 판단하지 않는다. 소스 미커밋 개발 운영 적용이며 기존 설치·업데이트 파일에 미포함이고 EXE 재빌드/커밋/푸시는 수행하지 않았다.
- 백업/복구: 변경 전 사본은 `C:\Star-WebCNC\agent-runtime\startup\rollback-camera-sharing-20261201-154048`에 보관한다(output/camera-sharing-backup-path.txt 참조). 카메라 설정/Docker 검사/transport 사본에는 비밀 값이 있어 접근 제한했고 배포에서 제외한다. tools/camera-transport.before.cjs는 이번 단일 변경만 제거한 복구 사본이다. 후속 수정 여부를 비교하고 이번 변경 파일만 복원한 뒤 API 재기동·웹 새로고침한다. 새 cameraSources/cameraRelay 모듈은 이전 route 복원 시 참조되지 않는다. transport.json은 이후 사용자 변경이 없다면 원본으로 복원하고 YAML도 변경 전 사본으로 복원한다. 기존 camera60 입력을 유지했으므로 통상 중계 재시작은 필요하지 않다. DB 수정/변환이 없어 DB 복원·Agent 재시작은 필요하지 않으며 카메라 설정 백업으로 후속 사용자 편집을 덮어쓰지 않는다. 복구하면 이전 중복 연결 한도 문제가 재발할 수 있다. 정식 배포는 확정 커밋 재빌드와 신규 설치/이전 버전 업데이트 검증 후 새 버전에 포함한다.

#### 2026-12-01 카메라 영상 경로 자동 확인 — 개발 운영 적용, EXE 미포함

- 이전→이후: 카메라 등록자가 RTSP 경로/포트를 알아서 입력→IP·아이디·비밀번호 입력 후 `연결 확인`으로 영상 경로를 검증해 자동 입력한다. 경로/포트는 기본 접힘 고급 설정으로 옮기고 수동 경로 지정 선택을 제공한다. 대표 후보와 동일 IP/포트 기존 경로를 순차 확인하며 실패 시 인증/연결 불가/시간 초과/경로 미확인 안내를 구분한다. ONVIF/제조사 전체 검색은 이번 범위에 포함하지 않았다.
- 수정/추가 파일: Web pages/Settings.tsx·stores/cameraStore.ts·lib/api.ts, 서버 routes/camera.ts·새 lib/cameraDiscovery.ts, cameraDiscovery/cameraDiscoveryApi/cameraDiscoveryClient 검사. ADMIN/HQ 권한과 사용자별 한 건/전체 최대 네 건 동시 확인 제한을 적용했다. RTSP DESCRIBE와 Basic/Digest(MD5/SHA-256 및 지원 sess/qop)로 SDP의 영상 존재를 검증하고 SETUP/PLAY/인코더는 생성하지 않는다. 전체 확인 제한 12초, 요청 종료 시 소켓 해제. 인증 거절 시 후보별 비밀번호 반복 시도를 중단한다. 구형 장비가 광고하지 않은 Digest algorithm 항목은 요청에 추가하지 않도록 실카메라 호환 보완했다.
- 비밀번호/저장: 서버 마스크를 그대로 유지해 새 접속 브라우저의 빈 로컬 캐시 때문에 비밀번호가 삭제되지 않도록 했다. 기존 카메라의 빈 값/마스크 전송은 서버 저장 비밀번호를 유지한다. 저장 API 성공 후 로컬 목록에 반영하고 실패 시 편집창/오류를 유지한다. 신규 등록/통신 정보 변경은 연결 확인 후 저장, 기존 통신 정보 그대로인 이름/배율 등 수정은 재확인 없이 가능하다. 카메라 비밀번호를 변경/초기화하는 작업은 수행하지 않았다.
- 구성 영향: Web/API·카메라 설정 입력/보존 절차 영향 있음. UI는 PC·모바일 공통이며 등록창에 화면 폭 제한·100dvh 높이 제한·내부 스크롤을 적용했다. Agent·DB 스키마/변환·설비/템플릿·CNC 읽기/쓰기/인터록·자동 시작 설정 해당 없음. WebRTC/HLS/MJPEG 전송 방식·공유 중계/카메라 다중 할당 구조는 유지했다. 카메라 설정은 개별 객체 경로 외 변경하지 않는 계획이었으나, 적용 직전 MC-003 경로가 이미 `/stream1`로 저장된 것을 확인해 실제 DB 쓰기는 생략했다. 설정 원문·비밀번호·다른 카메라 전후 불변을 확인했다.
- 검증 완료: 전체 회귀 340개, 서버 타입/격리 빌드, Web 타입/제품 빌드 통과. 임시 RTSP 서버의 실제 TCP Digest/Basic 인증·SHA-256 qop·경로 대소문자·비영상 SDP 거절·시간 초과/연결 해제·비밀번호 반복 시도 중단, API 권한/입력/오류 구분/읽기 전용/빈 값·마스크 보존, 클라이언트 마스크/기존 base64 호환·신규 저장 제한·고급 설정 기본 접힘·기존 연결 수정 보존을 검증했다. 카메라 192.168.0.60 실제 DESCRIBE 및 외부 HTTPS `/api/camera/discover`에서 빈 비밀번호 입력을 서버 저장 비밀번호로 해석해 `/stream1` 검출(200), 비밀번호 응답 미노출·설정 행 불변, 최신 Settings 모듈 제공을 확인했다. API listener만 재기동했고 활성 Agent 3개 PID 전후 일치·자동 기동 ready다. 기존 번들 크기/Browserslist 경고는 남는다.
- 미검증: iPhone/Android 실기기와 PC 브라우저의 실제 클릭/키보드/화면 크기별 표시, 신규 등록 후 영상 재생, 다른 제조사 장비. 실제 컴포넌트의 모의 API 미리보기는 만들었지만 자동 브라우저에서 로컬 시험 서버로 연결이 시간 초과돼 클릭/화면 검증을 완료하지 못했다. 이 결과를 UI 실기기 검증 완료로 보고하지 않는다. 카메라 미리보기/전 제조사 경로 검색/동일 카메라 다중 설비 연결 구조 개편은 제외했다.
- 적용 근거: output/camera-discovery-regression.log, camera-discovery-web-build.log, camera-discovery-apply.json, camera-discovery-live-check.json, camera-discovery-agent-pids-before.json. 시험용 미리보기 서버는 검증 후 중지했다. 비밀번호가 포함된 카메라 설정 사본은 `agent-runtime/startup/rollback-camera-discovery-20261201-113636/camera-configs-before.json`에 접근 제한 보관하고 배포에 넣지 않는다. 같은 폴더에 변경 전 4개 소스가 있다.
- 복구: 후속 수정 여부를 확인한 뒤 해당 4개 소스만 작업 전 사본으로 복원하고 API만 재기동/웹 새로고침한다. 새 cameraDiscovery.ts는 기존 route에서 참조하지 않으면 비활성이다. DB 구조/운영 설정 변경이 없으므로 DB 복원이나 Agent 재시작은 필요하지 않다. 이후 사용자가 카메라를 편집했다면 설정 전체 백업을 덮어쓰지 않는다. 아직 미커밋 개발 적용이며 기존 설치·업데이트 산출물에 미포함이다. 정식 배포는 확정 커밋에서 재빌드하고 신규 설치·지원 이전 버전 업데이트를 별도로 검증한다.

#### 2026-12-01 설비명과 대시보드 동기화 — 개발 운영 적용, EXE 미포함

- 이전→이후: 설비 관리의 이름과 레이아웃에 별도 저장된 옛 라벨이 불일치→연결된 도형은 Machine.name을 기준으로 표시. 원인 사례는 MC-001의 저장된 이름 `1호기 (SR-20R4A)`와 레이아웃 라벨 `1호기 SB-20RII`였다. 연결 설비가 없으면 기존 라벨로 대체하며 도형 위치/색상/회전과 일반 메모는 보존한다. 편집 화면의 연결된 설비 라벨은 최신 이름을 읽기 전용으로 표시한다. 카드뷰는 원래 Machine.name을 사용한다.
- 수정 파일: Web components/FactoryView.tsx·Dashboard.tsx·stores/machineStore.ts, 서버 routes/machines.ts 및 관련 검사(permissions, machineMetadataClient, machineLabel). 설비 PUT 성공 후 `machine_changed` 알림을 보내고 클라이언트는 진입/재연결/알림 시 최신 목록을 갱신한다. 메타데이터 갱신에서 기존 실시간 좌표·프로그램/제어권을 보존하고 오래된 응답을 무시한다. 비어 있는 최신 목록도 반영한다. CNC에 추가 폴링하지 않는다.
- 구성 영향: Web/API 영향 있음, PC·모바일 공통. Agent·DB 구조/데이터 변환·템플릿·업체 설정·CNC 통신·인터록·카메라·설치/자동 시작 설정은 해당 없음. 실제 업체 설정/레이아웃 JSON은 수정하지 않았다. 소스는 미커밋 개발 상태로 적용했으며 기존 설치·업데이트 파일에 미포함이다. 정식 배포는 확정 커밋에서 같은 프로그램 묶음으로 신규 설치/업데이트 검증 후 새 버전에 포함한다.
- 검증: 서버 회귀 319개, 레이아웃 렌더 2개(최신 이름/일반 메모 보존·연결 설비 부재 대체), 최종 클라이언트 관련 7개 재검사 통과. 서버 타입/격리 빌드와 Web 타입/제품 빌드 통과(기존 큰 번들/Browserslist 경고 남음). 모의 DB의 저장 성공/실패에 따른 알림, 캐시 이름 변경·실시간/제어권 보존·응답 순서 역전·재연결·변경 알림·빈 목록·실패 보존을 확인했다. 운영 데이터 이름을 임의로 다시 수정하지 않고 외부 HTTPS API에서 `1호기 (SR-20R4A)`와 모델 `SR-20R4A`, 수정 Web 모듈 3개 제공 및 인증 설비 조회 11개 정상 확인. API listener만 종료해 기존 자동 관리자로 재기동했고 활성 Agent 3개 PID 전후 일치. 실기기 모바일/여러 브라우저에서 실제 추가 이름 변경은 미검증이다.
- 근거: output/machine-name-tests.log, machine-label-render-tests.log, machine-name-ui-final.log, machine-name-web-build.log, machine-name-live-check.json, machine-name-agent-pids-before.json. 기존 도형 데이터 보존은 실제 렌더 검사에서 layout 객체 불변을 확인했으며 운영 DB/레이아웃에는 쓰기를 수행하지 않았다.
- 복구: 작업 전 4개 소스 사본은 `agent-runtime/startup/rollback-machine-name-20261201-111815`에 보관했다. 후속 수정 여부를 확인한 뒤 해당 사본으로 이번 Web/API 소스만 복구하고 API만 재기동/웹 새로고침한다. DB 복원이나 Agent 재시작은 필요하지 않으며 사용자가 저장한 새 이름을 이전 이름으로 되돌리지 않는다.

#### 2026-12-01 템플릿 ID 변경 — DB 복구/활성 연결 Agent 적용, 정식 EXE 미배포

- Agent 후속 적용(2026-12-01 11:04 KST): MC-002·003의 새 버전 기동 및 identityVersion=1/UUID·수집키·stableReference 일치를 확인했다. MC-004는 작업 중 현재 비활성 상태를 확인해 설정을 바꾸거나 실행하지 않고 전용 publish와 active 표시만 준비했다. MC-001은 이전 Agent 실행 파일을 유지한다. 각 설비의 appsettings 해시를 보존했으며 journal/outbox를 초기화하지 않았다. MC-003/004는 전용 publish에서 기존 공유 publish의 해당 설비 하위 폴더로 연결되는 directory junction을 사용해 동일한 수집 기록을 계속 사용한다. 재기동 자동 관리자는 publish/active가 있는 설비의 전용 새 버전을 선택한다.
- 운영 확인 방식 보완: 이전 `RELOAD_TEMPLATE`는 CNC 연결 후 처리되는 큐여서 Agent가 살아 있어도 CNC 미연결이면 ID 변경 검사에 응답하지 못했다. 서버 lib/templateAgentIdentity.ts에서 `GET_TEMPLATE_IDENTITY`를 사용하고 Agent TemplateLoader.IdentityResult/DataCollectorService의 메타데이터 응답 경로를 추가했다. CommandHandler의 재로드 응답은 동일 메타데이터 함수를 사용한다. 일반 재로드/CNC 읽기·쓰기 큐는 바꾸지 않는다. 서버 312개·Agent 83개 검사/서버 빌드/Agent publish와 실제 새 Agent+가상 API+로컬 MQTT+127.0.0.1 CNC 미연결 검사를 통과했다. 신규 도구 tools/verify-agent-identity.cjs를 추가했다. UI 변경은 없다.
- 실행 중 영향/주의: 최초 사전 검사에서 관리자 프로세스를 종료했을 때 그 하위 웹/API/Agent도 함께 재기동됐다. MC-001도 이때 재시작됐으므로 전체 작업에서 PID가 유지됐다고 보고하지 않는다. 이후 정상 기동을 확인했다. 관리자 저수준 일시정지 방식은 자동 승인 검토가 거절해 실행하지 않았다. 최종 전환은 관리자를 중단/일시정지하지 않고 새 파일과 원래 수집 기록 경로를 준비 → 설비별 Agent 종료 → 기존 자동 관리자가 재기동 → 읽기 전용 식별 확인 순서로 진행했다. 구버전에는 정상 종료 파이프가 없어 대상 프로세스만 종료했으며 기존 영속 파일은 보존했다. MC-002 최초 검사는 기동 직후 TEMPLATE_NOT_READY였고 초기 로딩 후 재검사로 통과했다.
- 적용 검증: 활성 설비 MC-001/002/003 ready, MC-002/003 각각 실제 GET_TEMPLATE_IDENTITY 성공, 해당 공유 템플릿의 서버 이름 변경 사전 검사 통과, 검사 전후 템플릿 행 불변. 내부/외부 인증 조회 11개 정상. MC-002 현재 CounterSource 접두사와 DB counterSourceKey 일치. 기존 journal 미전송 6건이 남아 있어 모든 생산 이벤트 재전송/실적 집계 완료를 확인했다고 보고하지 않는다. 실제 이름 변경은 사용자가 원하는 새 ID가 정해지지 않아 실행하지 않았다. MC-004의 실제 기동/실설비 응답과 모바일 편집은 미검증이다. 근거 output/template-identity/MC-002-live-identity.json, MC-003-live-identity.json, live-rename-guard.json, recovery-read-checks.json 및 offline-agent-*/result.json.
- Agent 백업/복구: MC-002 직전 실행 파일·설정·수집 기록은 `agent-runtime/startup/rollback-identity-coordinated-20261201-110214/MC-002`, MC-003/004는 `agent-runtime/startup/rollback-identity-coordinated-20261201-110320`에 보관했다. 초기 공통 원본/실행 인수 보관본은 `rollback-identity-agent-20261201-105746`이며 비밀 값 노출 방지를 위해 백업 ACL을 제한했다. ID를 아직 바꾸지 않은 현재 상태에서는 MC-002만 종료 후 직전 실행 파일/설정을 복원하고 기존 journal/outbox를 유지해 기동하는 복구를 검토할 수 있다. MC-003/004는 전용 publish/active 표시를 비활성화하면 자동 관리자가 기존 공통 publish를 사용한다. junction을 재귀 삭제하거나 수집 기록을 과거 백업으로 덮어쓰지 않는다. 실제 ID 변경 후에는 아래 수집키/ID 복구 조건을 먼저 적용한다. DB 복원은 이번 Agent 교체 복구에 필요하지 않다. 변경은 미커밋 개발 적용이며 정식 설치/업데이트 파일에는 포함하지 않았다.

- 운영 오류 복구(2026-12-01 10:37 KST): 준비 중 변경과 공용 Prisma Client가 DB 변환보다 먼저 읽혔고, 자동 기동 기록(10:06 KST) 이후 실행 코드/DB 불일치로 템플릿 목록이 500/P2022(열 누락)를 반환했다. `/health`는 200이어서 단순 생존 확인만으로 발견되지 않았다. 사용자 승인 후 최신 PostgreSQL17 전체 dump·템플릿 사본·SHA256/목록 확인을 `agent-runtime/startup/recovery-template-db-2026-12-01T01-37-51-120Z`에 남기고 검증된 migration SQL(sha256 `a76e7b043f49621442dea6b5f7bfaa0972cf058a64eae3493c3e1ff7d28398db`)만 단일 트랜잭션으로 실행했다. 기존 템플릿 2개의 모든 원래 필드/UUID가 그대로이며 수집키는 기존 template_id를 정확히 승계했다. 설비 FK 누락 0건, 파일 작업 기록은 빈 상태다. 계정/생산 이력/주소 설정/journal/outbox는 수정하지 않았다.
- 복구 검증: API 직접/개발 웹 프록시 템플릿 목록 200, 템플릿 UUID별 조회 정상. 인증된 설비 목록·일일 가동률·활성 4대의 템플릿/telemetry 및 외부 HTTPS 템플릿 목록을 포함한 읽기 13개 정상. API/Agent 재시작과 CNC 명령을 하지 않았고 Agent 4개 PID가 전후 일치한다. 근거 `output/template-identity/operational-recovery.json`, `recovery-read-checks.json`. 사전 검사에서 DB 반환 형식 문제로 한 시도는 쓰기 전 중단했고, 변환 중 검증 SELECT의 캐시된 결과 형식 문제로 한 트랜잭션은 전체 취소됐다. 검증 조회를 JSONB 고정 형식으로 바꾼 최종 트랜잭션만 커밋됐다. 실제 모바일 UI 새로고침은 사용자 확인 대상이다.
- DB 복구 직후 남았던 운영 작업은 API 구성 일치 확인/적용과 Agent 전환, 실제 ID 변경/집계 연속성 확인이었다. 이후 별도 사용자 승인으로 위 Agent 후속 적용을 진행했다. DB 구조는 변환됐으므로 아래의 'DB 변환 전 기동 금지' 조건은 해소됐다. 설치/업데이트 EXE는 여전히 미생성·미포함이며 정식 배포 완료가 아니다.

- 기준: 작업 직전 개발 상태(미커밋 변경 포함). 이번 변경은 아직 확정 Git 커밋/신규 설치 EXE/업데이트 파일에 포함되지 않는다. 기존 Test3 산출물을 덮어쓰거나 재빌드하지 않았다. 정식 버전 배포 전 변경 커밋 확정과 깨끗한 재빌드가 필요하다.
- 이전→이후: ID 저장 무시→표시 ID 저장 및 내부 UUID/설비 연결 보존. 생산 수집키에 표시 ID 사용→불변 수집키. DB 저장 후 파일 오류 누락→DB와 파일 작업 기록을 함께 저장하고 재시작/다음 쓰기에서 복구. 예전 JSON 잔존→`.retired` 보관 후 활성 파일 제거. 오래된 Agent의 잘못된 적용 성공→ID 변경 전 고정 참조 호환성 확인, 적용 응답의 UUID/수집키/수정 시각 확인. 적용 대기 중 다른 편집자가 저장한 경우 이전 버전 적용을 완료로 표시하지 않는다.
- 변경 파일: 서버 Prisma schema/migrations/20261201010000_template_identity, routes/templates.ts, lib/templateIdentityRules.ts·templatePersistence.ts·templateAgentIdentity.ts·templateSync.ts; Web stores/templateStore.ts; Agent TemplateModel/TemplateLoader/TemplateReferenceStore, DataCollectorService, CommandHandler; 관련 검사와 tools/verify-template-identity.cjs. 화면 배치 변경은 없고 PC/모바일 공통 저장 동작에 적용된다.
- 구성 영향: Web·API·Agent·DB·템플릿 파일 동기화는 영향 있음. CNC 읽기/쓰기 주소·권한·인터록·폴링·스케줄러 신호·카메라는 변경 없음. 설치/자동 시작 스크립트 자체는 변경 없음. 설치본은 새 스키마 기준 신규 설치와 이전 Test3 DB 변환을 별도 검증해야 한다. 현재 설치 런타임은 스키마 해시 변경 시 검증되지 않은 업데이트를 차단하므로 이 변경을 기존 EXE에 일부 파일만 교체해 적용하지 않는다.
- DB 변환: migration SQL이 기존 templates.counter_source_key에 기존 template_id 문자열을 그대로 기록하고 고유/필수 제약 및 template_file_operations를 추가한다. 이 SQL을 검증된 백업 후 단일 트랜잭션으로 실행한다. `prisma db push`로 빈 수집키를 임의 생성하거나 journal/outbox/생산 이력을 초기화하지 않는다. 기존 JSON을 DB 없이 가져오면 새 템플릿/새 키이므로 JSON만으로 업체 데이터 복구를 대신할 수 없다.
- 운영 적용 순서(DB 단계만 복구 적용): 최신 DB·템플릿·각 Agent 실행 파일/설정·journal/outbox를 백업 → DB 변환 → 동일 후보 버전의 API/Prisma Client 반영 및 재시작 → 각 Agent를 한 대씩 정상 종료/교체/기동 → UUID/수집키/적용 시각·미전송 재전송 확인 → 사용자 편집으로 ID 변경/일반 저장/새로고침 확인. CNC 명령은 실행하지 않는다. Agent 재시작 때 해당 설비의 수집/원격 응답이 잠시 끊길 수 있다. 다른 미변환 환경에서는 변경 소스가 다음 API 기동부터 실행되므로 **DB 변환 전 개발 API/PC 재시작을 운영 적용으로 대신하지 않는다**.
- 백업: `agent-runtime/startup/rollback-template-identity-2026-12-01T00-47-15-300Z`에 작업 전 대상 소스·템플릿 및 PostgreSQL17 전체 dump와 SHA256/목록 검증 manifest가 있다. 비밀 값과 업체 템플릿은 배포 제외 정책을 유지한다. 운영 반영 직전에는 더 최신 백업과 Agent journal/outbox 보존 사본이 필요하다.
- 복구: 분리 시험에서 변환 전 schema/행의 실제 pg_dump→pg_restore 일치를 확인했다. 운영 전체 DB 복원은 백업 이후 신규 실적/계정/설정이 유실될 수 있어 자동 실행하지 않는다. 아직 ID 변경/신규 키 사용 전이면 기존 실행 프로그램으로 되돌리고 추가 DB 열/작업 기록을 유지하는 호환 복구를 우선 검토한다. 이미 ID 변경했으면 신버전으로 원래 ID/파일을 복구하고 Agent 수집키와 일치하는지 확인한 뒤 이전 Agent로 전환한다. 신규 UUID 수집키 사용 이후나 journal이 진행된 상태에서는 이전 EXE 재실행/Git 복원만으로 생산 집계 복구가 보장되지 않는다. journal/outbox를 삭제하지 않는다.
- 검증 완료: 전체 서버 312개 검사, Agent 83개 검사(CNC DLL 로드/명령 없음), 서버 타입/격리 빌드·Web 타입/제품 빌드 통과. Prisma Client는 별도 경로로 정상 생성 검증했다(운영 프로세스가 사용 중인 엔진 DLL 교체 불가를 피함). 기존 FOCAS nullable/미사용 필드 경고, NuGet 취약점 피드 조회 불가 경고와 Web 큰 번들 경고는 남아 있으며 검사 실패는 아니다.
- 분리 DB/파일 9개 검증: 기존 수집키 정확 승계; A→B→C→A의 UUID/FK/이력 유지; 파일 재가져오기 시 이전 이름 미복원; Windows 대소문자만 변경; 대소문자 중복/기존 파일 충돌 차단; 같은 버전 동시 저장 한 건만 성공; 파일 교체 실패 주입/DB 저장 미완료 안내/별도 새 프로세스에서 복구/반복 복구; 이름 변경 후 100→101 확정 +1 및 실제 주소 변경 별도 판정/내부 키 내보내기 제외; PostgreSQL17 백업으로 변환 전 schema/행 실제 복구. 도구는 운영 테이블을 읽어 구조만 복제하고 임의 시험 행을 사용하며, 생성한 이름 검증된 별도 스키마만 삭제한다. 결과는 `output/template-integration.log`와 `output/template-identity/template_identity_verify_*/result.json`.
- 미검증/제외(후속 적용 반영): 실제 템플릿 ID 변경/실적 재전송 완료/실제 모바일 저장, 비활성 MC-004 실제 기동, MC-001 신버전 전환, 신규 EXE 빈 설치/지원 이전 버전 업데이트/재부팅. DB와 활성 연결 MC-002/003 적용·사전 검사는 완료했으나 이 항목들이 남아 있으므로 전체 실설비/정식 배포 검증 완료로 보고하지 않는다.

- 2026-12-01 모바일 모니터링 POP 기준 표시 개선을 마무리했다. 대상은 기존 모바일 경계인 폭 1024px 미만의 세로/가로 화면이다. `Monitoring.mobile.css`를 모니터링 루트에만 적용해 항목/버튼은 일반 화면 글꼴, 프로그램 코드/좌표 값은 고정폭 글꼴로 구분했다. 항목 12~13px·카운트 주요 값 24px, 구역 간격/카운트 카드/공구번호 최소 폭을 정리했다. 탭은 데이터 위로 배치하고 세로 프로그램·좌표를 계통별로 쌓아 페이지 스크롤로 확인한다. 카운트/툴라이프의 기존 고정 높이 오버레이를 모바일 모니터링에서만 자연 높이로 표시한다. 공유 NC 부품의 클래스 표시와 공구번호 CSS 변수 기본값 10% 외에 동작 변경은 없으며, PC/리모트 패널·API·Agent·DB·템플릿·CNC 읽기/쓰기·권한·인터록·갱신 주기는 변경하지 않았다.
- 검증: Web 타입 검사/빌드 및 카운트 표시·생산 보고·인터록 회귀 36개 통과. 격리된 실제 Monitoring/NCMonitor/CountView/ToolLifeView에 예시 데이터와 쓰기 차단 API를 사용해 320×568·390×844·568×320·844×390·768×1024 × 모니터/COUNT/TOOL-LIFE의 15조합에서 가로 넘침/좌표 겹침 없음과 카운트 24px을 확인했다. PC 1440px에서 변경 전후 모니터 148개·COUNT 175개·TOOL-LIFE 183개 요소의 배치/글꼴/간격 일치를 확인했다. 근거는 `output/monitoring-mobile-check/results.json`이다. 실설비 데이터 수정은 하지 않았으며 실제 iPhone/Android 터치·카메라 수신 확인은 사용자 검증 대상이다.
- 복구: 작업 직전 파일 사본/원본·변경 후 SHA256과 `Restore.ps1`을 `agent-runtime/startup/rollback-monitoring-mobile-20261129-140637`에 보관한다. `powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Star-WebCNC\agent-runtime\startup\rollback-monitoring-mobile-20261129-140637\Restore.ps1"` 실행 후 화면을 새로고침하면 이번 UI 변경을 복구한다. 먼저 `-CheckOnly`로 검사할 수 있다. 후속 수정이 발견되면 덮어쓰지 않고 중단한다. 2026-12-01 별도 workspace 사본에서 실제 복원·새 CSS 삭제와 원본 해시 일치를 검증했으며 운영 파일에는 복구를 실행하지 않았다. 외부 개발 웹앱에 모바일 스타일 제공(HTTP 200)을 확인했으며 기존 설치 Test3 EXE/업데이트 파일에는 아직 포함하지 않았다.

- 2026-11-29 두 번째 라이트 UI 시안: 이전 시안의 시스템 글꼴·작고 흐린 보조 글자·동일 카드 반복을 개선하는 비교용 `tools/ui-theme-preview-v2.html`을 추가했다. Microsoft Fluent/IBM Carbon/Google Material/Atlassian 공식 타이포그래피 기준을 참고해 한글 Pretendard 웹폰트(공식 배포처, SIL OFL 라이선스 포함), 본문 14px·수치 28–42px 위계, 숫자 폭/정렬·4/8px 간격을 적용했다. 정밀형(표)/집중형(지표·카드)/균형형(가동 흐름·표)으로 배치도 구분한다. 외부 `/ui-preview/v2/index.html`에서 모바일/PC 공통으로 비교하며 이전 시안은 유지한다. 데이터는 예시이며 운영 UI/API/Agent/DB 변경 및 설치 EXE 재빌드는 없다. `ui-preview` 설치 배포 제외 정책을 유지한다.
- 시안 검증: 외부 HTTPS에서 HTML·웹폰트·이미지 정상 응답, 한글 폰트 실제 로딩, 320/390/768/1440px × 3안의 문서/앱 가로 넘침 없음(12조합), 알람 필터의 5호기 1대 표시와 2호기 상세 전환을 확인했다. 집중형 모바일의 두 열 잔존을 한 열로 수정한 뒤 재검증했다. 근거는 `output/ui-themes/v2/verification.json`, 비교표는 외부 `/ui-preview/v2/comparison.html`이다. 실제 iPhone/Android 단말 검증은 사용자 확인 대상이다.

- 라이트 UI 시안 모바일 확인 경로: 개발 웹앱의 `public/ui-preview/`에 예시 HTML·이미지만 제공한다. 기존 외부 HTTPS 주소 뒤 `/ui-preview/index.html`(전환형) 또는 `/ui-preview/comparison.html`(비교표)로 접근하며 실제 설비 API는 호출하지 않는다. 비교 파일은 설치 빌드의 웹 복사에서 `ui-preview` 폴더 전체를 제외한다. 운영 테마 변경과 구분하며 검토 종료 후 공개 파일을 정리한다.

- 2026-11-29 라이트 UI 비교 시안: `tools/ui-theme-preview.html`과 별도 로컬 미리보기 서버 `tools/ui-theme-preview.cjs`를 추가했다. 화이트·아이스 블루/화이트·네이비/소프트 블루 3종의 대시보드·2호기 카운트/프로그램/좌표 시안을 예시 데이터로 제공한다. `node tools/ui-theme-preview.cjs` 실행 후 `http://127.0.0.1:18184`에서 비교한다. 390/768/1440px 3테마 가로 넘침 없음과 화면 전환을 확인했다. iPhone/Android 실기기 검증 및 운영 테마 적용은 수행하지 않았으며 기존 서비스·설치 EXE에 포함되지 않는다. 이미지와 비교용 HTML은 `output/ui-themes/`에 보관한다. 참고 근거는 Tulip 공식 Performance Visibility Dashboard와 Microsoft Fluent 2 Color 문서다.

- 2026-11-29 배포 관리 도구 개선: 단일 `output/installers` 출력에서 버전별 설치/업데이트 폴더와 변경 내역/배포정보 자동 생성으로 전환한다. 기존 Test3 프로그램 EXE는 다시 빌드하지 않고 보관 구조만 적용한다. 이번 도구·문서 수정은 기존 Test3 EXE 내부에 포함된 기능 변경이 아니다.
- 다음 프로그램 배포 시 새로운 버전과 변경 내역을 작성한다. 이전 버전 업데이트 검증, DB 변환 자동화, 프로그램 내 구성별 버전 표시는 별도 구현/검증 대상이다.
- 이번 관리 도구 검증: `node --test tools/release-package.test.cjs` 3개 통과(동일 설치/업데이트와 변경 내역·구성 검증 목록 생성, 기존 버전 보존, 변경 내역 누락/잘못된 경로 차단). 실제 Test3 보관본 두 파일의 SHA256이 원본 및 배포정보와 일치함을 확인했다. 빌드 스크립트 구문/문서 형식 검사는 통과했으며, 새 출력 경로를 사용하는 전체 EXE 재빌드는 다음 새 버전에서 검증한다. 프로그램·DB·템플릿·Agent 동작은 이번 작업에서 변경하지 않았다.

이 절차는 앞으로의 배포 기준이다. 아래 기록 양식이나 규칙이 있다는 사실만으로 자동 검사·버전 표시·DB 변환 기능이 구현된 것으로 판단하지 않는다. 현재 시험판의 검증 범위는 해당 버전 기록을 따른다.

1. **변경 추적:** 변경 전후 동작과 이유를 관련 기존 문서에 기록한다. 웹·서버·Agent·DB·템플릿/업체 설정·설치/자동 시작·카메라 구성의 영향 여부를 확인하고 관련 커밋에 연결한다. 기존 업체 설정을 수정해야 하는 경우 프로그램 배포와 별도 항목으로 남긴다.
2. **배포 범위 확정:** 버전을 지정하고 포함/제외 변경과 미검증 사항을 기록한다. 소스 변경을 커밋한 뒤 확정 커밋을 기준으로 깨끗하게 빌드한다. 기존 빌드 파일을 섞지 않는다. 신규 설치와 업데이트에는 동일 버전의 프로그램 묶음을 사용한다. 미커밋 시험 빌드는 시험용으로 표시하며 정식 배포와 구분한다.
3. **산출물 확인:** EXE 버전·소스 커밋·빌드 조건·구성 파일 목록/검증값과 최종 EXE SHA256을 보관한다. 웹·서버·Agent 및 설치 지원 파일의 변경이 실제 산출물에 포함됐는지 대조한다. 운영 비밀 값·개발 데이터·본사 별도 관리 템플릿이 포함되지 않았는지 확인한다. 확정 배포본을 변경하면 새 버전을 부여한다.
4. **신규 설치 검증:** 실제 배포 파일을 분리된 빈 환경에 설치해 초기 데이터 정책, 본사 가입, 별도 템플릿 등록, 설정 및 변경 기능을 검사한다. 필요한 Windows 설치/제거·자동 시작·재부팅과 실설비/카메라·외부 PC/모바일 검증은 실제 수행 여부를 구분한다.
5. **업데이트 검증:** 지원하는 이전 버전의 시험 데이터를 준비하고 같은 배포 파일로 업데이트한다. 계정·권한·설비·템플릿·사용자 설정·생산/작업 이력 보존, 필요한 설정 변환 및 변경 기능을 확인한다. 웹·서버·Agent에 적용된 버전/구성이 일치하는지 확인한다. 같은 버전 복구·재설치 검사는 이전 버전 업데이트 검사를 대신하지 않는다.
6. **복구 검증:** 적용 전 백업과 복구 대상 버전을 확보한다. DB 구조 변경 시 데이터 변환·백업 복원·이전 프로그램과의 호환성을 검증한다. 프로그램만 이전 버전으로 돌릴 수 있는지, DB/설정 복원이 함께 필요한지 명시한다. 검증하지 않은 변환·복구 경로는 지원 완료로 표시하지 않는다.
7. **배포 확정 및 보고:** 포함된 변경과 검증 근거를 대조하고 누락/불일치를 해소한다. 구현 완료·개발 환경 검증 완료·배포 검증 완료를 구분해 보고한다. 미검증 항목이 있는 시험 배포는 그 범위와 다음 확인 방법을 명시한다. 실패하거나 수행할 수 없는 검사는 사유와 영향을 기록한다.

### 버전별 기록 항목

새 배포 시 이 문서에 버전별로 다음 항목을 기록한다. 상세 검증 로그는 기존 `output` 경로 등을 참조하고 비밀 값은 기록하지 않는다.

| 항목 | 기록 내용 |
|---|---|
| 식별 | 제품 버전, 배포 상태(시험/확정), 소스 커밋, 미커밋 변경 여부, 제작일 |
| 변경 | 변경 전후 동작, 포함/제외 변경, 관련 작업/커밋과 영향받는 구성 |
| 산출물 | EXE 경로, SHA256, 빌드 조건, 구성 파일 목록/검증값 기록 위치 |
| 적용 조건 | 지원 이전 버전, 설치 전제 조건, DB/설정/템플릿 변환과 데이터 보존 정책 |
| 신규 설치 | 실제 배포 파일·시험 환경, 수행한 검사와 결과/근거 |
| 업데이트 | 실제 이전 버전 → 대상 버전, 데이터 보존·변환·기능 검사 결과/근거 |
| 복구 | 적용 전 백업, 복구할 버전, DB/설정 복원 필요 여부, 실제 검증 범위 |
| 한계 | 미검증/실패 항목, 실설비·PC/모바일·재부팅 확인 여부, 다음 확인 방법 |

## Smart Thinking Pro 통합 설치 시험 (V2.0 Test 3)

<!-- release-notes:2.0.0.3 -->
### Smart Thinking Pro 2.0.0 Test3 — 변경 내역

- 제품 버전: `2.0.0.3`. 기준: Test2(`2.0.0.2`). 상태: 시험용, 미커밋 소스를 포함해 제작한 기존 EXE 보관본.
- **초기 설정:** 설치 후 개별 설정을 찾아가던 방식에서 본사 전용 초기 설정 카드로 템플릿·설비·카메라·외부 접속·대표관리자·자동 시작 순서를 안내한다. PC/모바일 공통이다.
- **CNC:** 앞선 시험판의 Agent 비기동 제한을 해제하고 등록된 활성 설비별로 기동한다. 설치별 통신/저장 경로를 분리하고 같은 PC의 동일 CNC 중복 접속을 차단한다. 종료 요청은 정상 종료를 기다리며 실패 시 초기화를 중단한다.
- **카메라:** 고정 시험 카메라에 한정되던 공유 영상 구성을 새로 등록한 카메라 ID에도 적용한다. 공유 인코딩, WebRTC/HLS 재생 및 복구를 사용한다.
- **외부 접속:** 본사 설정에서 HTTPS 443/8443을 구성한다. Tailscale 설치·로그인이 필요하며 기존 다른 서비스의 경로는 덮어쓰지 않는다.
- **제거/초기화:** 기본 제거의 데이터 보존을 유지하고 별도 완전 초기화를 추가한다. 소유권 검증과 재확인 후 해당 설치 데이터/서비스를 정리하며 비밀 값을 가린 진단만 별도로 보관한다.
- **안정성:** Windows 로컬 종료 요청/응답 수신, 설정 저장 응답 후 API 재시작, 설정 작업 직렬화와 자신의 백업 소유권 인식을 보완한다.
- **보존/변환:** 계정·설비·템플릿·업체 설정·이력 보존 정책 유지. 신규 설치는 빈 데이터이며 템플릿은 본사가 별도로 제공한다. DB 구조 변경 업데이트는 검증된 변환 패키지 없이 지원하지 않는다.
- **검증:** 회귀 285개/Agent 74개, 분리 실행의 빈 DB·본사 가입·템플릿 등록·loopback Agent 정상 종료·합성 HLS·백업/복구·보존 제거/재설치·완전 초기화 후 빈 재설치 통과. 임시 HTTPS 로그인/Secure 쿠키와 기존 외부 경로 보존 확인.
- **지원 이전 버전/미검증:** Test2→Test3 실제 EXE 업데이트는 미검증이다. 같은 스키마 업데이트 기반만 구현됐으며 다른 데스크톱의 마법사/UAC·재부팅, 실설비/카메라와 외부 모바일 검증도 남아 있다. 업데이트 폴더의 파일을 검증 완료한 업체용 업데이트로 해석하지 않는다.
- **복구:** 일반 제거/재설치는 보존 데이터로 이어서 사용한다. 이전 프로그램으로 복귀하거나 DB를 복원하는 작업은 대상 버전/백업의 호환성을 별도 확인한다. 완전 초기화는 재가입·재설정이 필요한 파괴적 작업이다.
- **별도 변경:** 이번 버전별 폴더/배포 문서 관리 개선은 EXE 제작 후 도구 변경이며 기존 Test3 EXE 내부 기능에 소급 포함되지 않는다.
<!-- /release-notes -->

- 2026-11-29 검증: 서버 회귀 285개와 Agent 74개 검사 통과. 분리 설치의 빈 DB → 본사 가입/템플릿 등록 → loopback Agent 정상 종료 → 합성 영상 공유 HLS → 백업/복구 → 데이터 보존 제거/재설치 → 손상된 Compose 상태의 완전 초기화 → 빈 상태 재설치를 확인했다. 임시 HTTPS 8443 로그인/Secure 쿠키와 기존 443 보존도 확인했다. PC/390px 모바일 초기 설정 카드의 표시를 점검했다. 다른 데스크톱의 실제 설치 마법사/UAC·프로그램 제거·재부팅과 실제 CNC/카메라·외부 모바일 검증은 아직 남아 있다. 다른 PC로 CNC를 이전할 때는 기존 PC의 해당 Agent를 먼저 중지한다.

- Test 3는 신규 설치 → 본사 가입 → 초기 설정 → 템플릿/설비 등록 → 에이전트·카메라 기동 → 외부 HTTPS 설정 → 대표관리자/직원 접속 → 자동 시작 확인까지 한 설치본에서 진행한다. Test 1/2의 CNC 기동 제한은 제거했다. 처음에는 설비/카메라가 0개이므로 기동 대상이 없으며 등록한 활성 설비부터 기동한다. 템플릿 미동봉·초기 계정/이력 0건·공통 설치 인증 정책은 유지한다.
- 설치 파일은 `output/releases/2.0.0.3/설치/SmartThinkingPro-Setup-2.0.0-Test3.exe`다. 설치 종료 시 초기 설정 실행을 기본 선택하고, 설치본의 본사 계정 로그인 후 `/settings`의 초기 설정 카드로 이동한다. PC·모바일 공통 카드이며 본사 권한에서만 표시/변경한다. Windows 자동 시작은 기존대로 업체 관리자도 변경할 수 있다.
- 에이전트는 설치별 MQTT/서버 포트·클라이언트 ID와 설비별 데이터 폴더를 사용한다. 수집 기본값은 현재 확인된 운영 프로필(상태 500ms·텔레메트리 220ms·상세 750ms·알람 1000ms·제어 PMC 100ms·화면 PMC 1000ms)을 유지한다. 같은 PC의 다른 인스턴스가 같은 CNC 주소/포트를 사용 중이면 중복 기동을 차단한다. 실제 CNC 연결은 해당 업체 주소·템플릿으로 별도 확인한다.
- 설치본 에이전트에는 현재 Windows 사용자만 접근하는 로컬 종료 채널을 추가했다. 복구/제거 시 API를 먼저 정상 종료하고 에이전트가 종료될 때까지 기다린다. CNC 재시도 중에는 시간이 걸릴 수 있다. 종료하지 못하면 데이터 삭제를 진행하지 않는다. 현재 개발 Agent 배포본을 자동 교체하거나 운영 Agent를 강제 종료하지 않는다. 카운터 journal/production outbox는 Program Files가 아닌 데이터 폴더에 저장하고 복구 백업에 포함한다.
- 카메라는 신규 ID에도 공유 MediaMTX 입력/인코더와 WebRTC/HLS/MJPEG 복구를 적용한다. 카메라별 1280px·20fps·1초 키프레임 출력이며 미디어·TURN 컨테이너는 이 설치본의 Docker 프로젝트로 구분한다. 입력 자격증명은 접근 제한된 데이터 폴더에서만 사용한다. 기존 시험용 `.60` ID/호스트 고정 포트를 요구하지 않는다.
- 외부 접속은 서버 PC에 Tailscale 설치·로그인 후 초기 설정 카드에서 HTTPS를 활성화한다. HTTPS 443 또는 8443을 선택하며 기존 다른 서비스의 핸들러를 덮어쓰지 않는다. 해당 PC의 `.ts.net` 주소를 자동 확인하고 인증 완료한 경로만 표시한다. 카메라 외부 WebRTC 중계는 TLS TCP 10000을 추가로 사용하며 기존 서비스가 사용 중이면 덮어쓰지 않고 점검 상태를 표시한다. 직원 기기에는 Tailscale 설치가 필요 없는 Funnel 방식이다. 실제 직원 외부망·모바일 접속은 해당 데스크톱에서 확인한다.
- 외부 경로 생성 전에 소유권 기록을 남겨 설정 도중 중단돼도 정리할 수 있게 했다. 정상 제거/완전 초기화는 이 설치본이 만든 웹/중계 경로만 해제하며 `tailscale funnel reset`, Docker 전체 정리, 다른 프로그램의 컨테이너/DB 삭제를 실행하지 않는다. 정상 재설치 후에는 저장된 외부 접속 설정으로 복구를 시도한다. Tailscale 인증·정책이 준비되지 않으면 로컬 초기 설정은 계속 사용할 수 있다.
- 프로그램 제거에서 기본은 데이터 보존이다. **완전 초기화**를 선택하면 확인 창에 실제 데이터 경로를 표시하고 한 번 더 삭제 확인을 받는다. 설치 ID·프로그램/데이터 양쪽 소유권·실제 경로를 대조하고 junction/symlink/중첩 설치가 있으면 중단한다. 자신의 서비스·Docker 컨테이너/네트워크/저장 공간·자동 시작·설치 인증·계정/DB·템플릿·생산/작업 이력·백업을 제거한 뒤 Windows 제거 프로그램이 프로그램 파일과 등록 정보를 정리한다.
- 삭제 전 진단 자료는 데이터 폴더의 상위 `SmartThinkingPro-Diagnostics/<설치ID-시각>`에 저장한다. 버전/마지막 상태와 최대 256KiB 로그 tail을 남기며 설치 비밀 값·URL 자격증명·토큰을 가린다. DB·템플릿·가입 안내·설정 원문은 진단 자료에 복사하지 않는다. 진단 자료는 재설치 시 읽지 않으므로 초기 상태에 영향을 주지 않는다. 정상 종료·Docker 정리·소유권 확인 실패 시 초기화를 중단한다.
- 개발용 명령 `runtime/node.exe runtime/manage.cjs reset-plan`은 소유권 검증 후 삭제 예정 경로를 표시한다. `reset <표시된 설치ID>`는 명시적으로 확인된 설치본 데이터만 삭제한다. 실수로 실행하지 않으며 완전 초기화 UI에서 사용하는 내부 명령이다. 잘못된 ID로는 삭제하지 않는다. 일반 재설치는 데이터를 보존하고, 완전 초기화 후 재설치는 새 설치 ID/비밀 값/가입 코드와 빈 DB로 시작하며 설치 인증 키를 다시 입력한다.
- 설정 변경 시 응답 완료 후 API를 재시작하도록 순서를 조정했고, Windows named pipe는 개행 요청/응답을 끝까지 수신한다. 제어 채널 연결이 중간에 닫혀도 기동 관리자가 예외로 종료되지 않는다. 미디어 설정과 외부 경로 작업은 설치별 잠금으로 직렬화한다.

- Test 2부터 신규 설치는 계정·설비·템플릿·작업 이력이 없는 상태로 시작한다. 설치용 암호/가입 코드 등 실행에 필요한 보안 설정만 새로 생성한다. 템플릿 JSON은 설치 EXE에 포함하지 않고 본사가 별도로 보관·전달한다. 본사 엔지니어가 가입 후 템플릿 화면에서 불러오기/저장하고 업체별 기본 설정을 진행한다. 업데이트·복구·기존 데이터 재설치는 이미 등록한 템플릿과 이력을 보존한다.
- 공통 설치 인증 키는 본사 개발 문서 `docs/private/installation-key.txt`에만 저장한다. 32자리 무작위 영문·숫자를 4자리씩 구분하며 대소문자/구분 하이픈·공백은 정규화한다. 해당 폴더는 Git 제외 및 본인/SYSTEM/관리자 접근으로 제한한다. 키 원문을 다른 개발 문서나 로그/설치 명령행에 적지 않는다. 설치 파일과 별도로 전달한다. `tools/create-install-key.cjs`는 최초 1회만 생성하며 기존 키를 덮어쓰지 않는다.
- EXE에는 `installer/install-key.sha256`의 검증값만 포함한다. 설치 작업 선택 → 설치/업데이트·복구·제거 → 필요한 경우 인증 키 입력 순서다. 인증 상태는 데이터 폴더 `install-auth.ini`에 검증값으로 보존한다. 기존 인증이 유효하면 복구·업데이트·재설치 시 입력을 생략하고, 없거나 유효하지 않으면 다시 입력한다. 제거는 인증 키 없이 진행한다. 본사 엔지니어 가입 코드는 별개이며 설치마다 새로 생성된다. 이는 설치 파일만 입수한 사람의 일반 설치를 제한하는 공통 키 방식이며 업체별/PC별 사용권 체계가 아니다.

- 제품 표시는 `Smart Thinking Pro`, 폴더명은 `SmartThinkingPro`로 통일한다. 내부 프로젝트/FOCAS/DB 테이블 이름은 유지한다. 첫 설치 대상은 다른 Windows 데스크톱이며 현재 개발 환경의 이전은 별도 단계다.
- 설치 EXE: `output/releases/2.0.0.3/설치/SmartThinkingPro-Setup-2.0.0-Test3.exe`. 파일 옆에 SHA256을 두고 버전 폴더에 `배포정보.json`과 `변경내역.md`를 둔다. Test 1은 인증 키가 없고 템플릿이 동봉된 이전 시험판이므로 전달 대상에서 제외한다. 테스트 채널이며 일반 업체 배포 확정판이 아니다. 공식 코드 서명은 아직 적용하지 않았다.
- 설치 대상은 Windows 10 22H2(build 19045) 이상 x64이며 Docker Desktop의 Linux 컨테이너 실행이 먼저 준비되어 있어야 한다. OS 버전만으로 Docker의 WSL/가상화/에디션 조건 충족을 보장하지 않는다. 설치 전 Docker 실행을 확인한다. 첫 기동 시 지정된 PostgreSQL/Redis/Mosquitto 이미지를 받으므로 인터넷 연결이 필요하다. Docker 자체 설치와 약관 동의는 설치 EXE가 대신 처리하지 않는다.
- 설치 파일은 프로그램 폴더(기본 `C:\Program Files\SmartThinkingPro`)와 데이터 폴더(기본 `C:\ProgramData\SmartThinkingPro`)를 각각 선택한다. 루트/프로그램과 겹치는 폴더/네트워크 공유/OneDrive 폴더는 차단한다. 새 데이터 폴더는 비어 있어야 한다. 기존 설치의 업데이트/복구는 기존 두 경로를 유지한다. 데이터 폴더 변경은 데이터 이전 절차가 필요하다.
- 전용 Node.js와 자체 포함 .NET Agent를 포함하므로 대상 PC에 개발 도구/npm/.NET SDK를 설치하지 않는다. 빌드된 웹앱과 API를 같은 포트로 제공하고 개발용 Vite를 실행하지 않는다. 첫 기동은 로컬 초기 설정부터 시작하며, 본사 설정에서 등록한 활성 CNC·카메라와 외부 HTTPS를 기동한다.
- 17300부터 사용하지 않는 포트 열 개를 골라 웹·DB·Redis·MQTT·미디어 서비스에 지정하고 데이터 폴더에 보존한다. 전용 설치 ID로 Docker 프로젝트/네트워크를 구분하고 데이터는 선택한 폴더의 bind mount에 저장한다. 기존 `star-webcnc-*` 컨테이너나 3000/5173/5432 개발 환경을 사용하지 않는다. 저장된 포트를 다른 프로그램이 차지하면 해당 프로그램을 종료하지 않고 오류/대기 상태로 남긴다.
- 바탕 화면 `Smart Thinking Pro` 바로가기로 서버를 숨김 실행하고 준비 후 브라우저를 연다. 첫 실행에 이미지 다운로드/DB 초기화가 포함돼 시간이 걸릴 수 있다. 대기 시 Docker Desktop과 데이터 폴더 `logs/launcher.log`, `logs/server.log`, `status.json`을 확인한다. 최초 가입 안내는 시작 메뉴의 `초기 가입 안내` 또는 데이터 폴더 `initial-registration.txt`에서 확인한다. 해당 설치 전용 본사 가입 코드를 사용해 본인 ID/비밀번호로 가입하며 운영 계정·비밀번호·기존 생산 이력을 복사하지 않는다. 이 안내와 `installation.json`은 비공개로 관리한다.
- 데이터 폴더 ACL은 설치를 실행한 Windows 계정/SYSTEM/관리자로 제한한다. 자동 시작/실행은 같은 Windows 계정을 기준으로 한다. 다른 Windows 계정으로 서버 운영을 이전하려면 권한 이전이 필요하다. 웹앱의 자동 시작 설정은 설치본 전용 `HKCU Run` 값으로 연결하며 현재 개발 예약 작업은 변경하지 않는다. 자동 시작은 로그인 이후 동작하며 PC 전원 인가만으로 기동하는 Windows 서비스가 아니다. 설정 해제는 실행 중 서버를 종료하지 않는다.
- 같은 설치 EXE를 다시 실행하면 설치/업데이트/복구 또는 프로그램 제거를 선택한다. 복구/업데이트 전에 이 설치본 서버만 중지하고 계정·이력 DB의 `pg_dump -Fc`와 템플릿/파일/설정 백업을 남긴다. `pg_restore --list`로 백업 목록을 검사한다. 이전 버전 설치는 차단한다. 이 첫 패키지는 동일 스키마의 업데이트만 허용하며 DB 구조가 바뀌는 개선 버전은 검증된 데이터 마이그레이션 패키지를 먼저 구현해야 한다. 기존 운영 DB에 `db push`나 과거 seed를 실행하지 않는다.
- 제거 시 전용 서버와 Docker 프로젝트만 정리하고 데이터 폴더/백업은 보존한다. Docker가 동작하지 않아 정리할 수 없으면 제거를 중단하고 안내한다. Docker 자체 및 다른 소프트웨어는 제거하지 않는다. 재설치 시 보존된 데이터 경로를 선택하면 기존 계정/설정을 이어서 사용한다.
- 프로그램 업데이트/복구가 가능한 기본 구조는 버전별 `releases/<version>`와 `install.json` 활성 포인터다. `runtime/node.exe runtime/manage.cjs backup`은 설치본 백업, `prepare`는 중지 후 백업, `rollback`은 백업 후 남아 있는 이전 릴리스로 전환한다. 서로 다른 실제 두 버전의 업데이트/이전 버전 전환과 DB 백업 복원 시험은 아직 별도 검증 대상이며 복구 설치/제거/재설치와 구분한다.
- 제작: 공식 Inno Setup 6.7.4 컴파일러 경로를 `INNO_ISCC`에 지정하고 `node tools/build-installer.cjs`를 실행한다. 기본 준비 경로는 `output/installer-tools/inno/ISCC.exe`다. `output/installer-build`는 새 빌드 폴더여야 한다. API/Web 빌드, 별도 production 의존성 설치, fresh DB 기준 SQL 생성, self-contained Agent publish 후 EXE를 생성한다. 운영 `.env`/DB/`agent-runtime`은 읽거나 포함하지 않는다. 기존 산출물로 마법사/런처만 다시 생성할 때 `--compile-only`를 사용한다. 제품 버전은 `installer/product.json`과 `installer/SmartThinkingPro.iss`를 함께 갱신한다.
- 분리 실행 검증 도구는 `node tools/verify-installer.cjs`다. `output/installation-smoke/fixture`의 별도 프로그램·데이터 폴더에서 새 Docker 프로젝트/시험 계정을 만들며 CNC 명령은 보내지 않는다. 운영 DB는 읽지 않는다. 실패 결과는 `failure.json`, 진행 단계는 `progress.json`, 성공 결과는 `result.json`에 남긴다. 보존된 시험 환경을 명시적으로 재사용할 때만 `--resume`을 사용한다. 이 검증은 패키지 실행 계층의 시험이며 다른 데스크톱의 Windows 설치 마법사/UAC/재부팅 검증을 대체하지 않는다.
- Test 2의 시험 폴더는 버전별 `output/installation-smoke/fixture-2.0.0.2`다. 빈 DB의 계정·설비·템플릿·감사 이력 0건을 확인하고, 설치 패키지 밖의 본사 템플릿을 등록한 뒤 복구 후 보존되는지 검사한다. 신규 템플릿 생성 API에서 오프셋·카운터·툴라이프·추가 PMC 설정을 함께 저장하도록 보완했다. `node tools/verify-install-key.cjs`는 실제 키의 검증값 일치·오입력 거부·Git 제외와 payload 전체의 원문 키/템플릿 미포함을 검사하며 키는 출력하지 않는다.
- 2026-11-28 검증 결과: EXE 컴파일, 서버/Web 타입·Web 빌드 및 회귀 272개 통과. 공백 포함 별도 경로·독립 포트, PostgreSQL 17.6 fresh 스키마, 설치별 본사 코드 가입·로그인·HTTP 세션 갱신, 복구 전 실제 DB dump와 pg_restore 목록 확인, 복구 후 계정 ID 유지, 구버전 차단, 제거 후 데이터 유지와 동일 DB 재설치 로그인 통과. 종료 파이프의 응답 수신 누락을 보완한 뒤 실제 백업 완료 파일과 전용 Docker 컨테이너 0개를 대조했다. Windows PowerShell 5.1에서 전용 자동 시작 조회/등록/해제를 확인하고 즉시 해제했다. 기존 Agent 4개의 PID 유지·개발 API health 정상. 다른 데스크톱의 실제 EXE 설치/제거 마법사·재부팅, 데이터 폴더 ACL의 다른 계정 접근, 서로 다른 두 배포 버전의 업데이트/rollback 및 DB 복원은 미검증이다.

## Windows 로그인 시 자동 시작

- 2026-11-27 운영 DB 확인: 현재 서버 `.env`의 `localhost:5432/starwebcnc` 연결은 Windows PostgreSQL 17 서비스(`::1`)를 사용한다. 이름이 같은 Docker PostgreSQL 15 DB와 구분해야 한다. 백업·복구·스키마 변경 시 실제 연결 대상의 버전·테이블을 먼저 확인한다. 이번 이름 필드 추가 전 백업은 Windows PostgreSQL 17의 `pg_dump`로 생성하고 사용자·생산 이력 테이블 포함 여부를 `pg_restore --list`로 검증했다. Docker 기동 검사만으로 운영 DB 백업 대상을 정하지 않는다.

- 웹앱 **설정 → Windows 로그인 시 자동 시작**에서 등록한다. PC·모바일·태블릿 모두 같은 서버 PC 설정을 변경하며, `HQ_ENGINEER`와 업체 관리자 `ADMIN`이 조회·변경할 수 있다. 일반 사용자는 변경할 수 없다.
- 서버를 실행한 Windows 계정의 **로그인 시점**에 예약 작업이 실행된다. 전원을 켜기만 하고 해당 계정으로 로그인하지 않으면 시작되지 않는다. Windows 자동 로그인이나 업데이트 정책을 바꾸지는 않는다.
- 체크하면 실제 Windows 예약 작업을 등록하고 등록 결과를 다시 확인한다. 권한 부족 시 오류를 표시하며 체크된 것으로 저장하지 않는다. 최초 설치에서 권한이 필요하면 서버 PC에서 같은 Windows 계정으로 관리자 PowerShell을 열어 다음을 실행한다.

```powershell
cd C:\Star-WebCNC
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/windows-startup.ps1 -Action Enable
```

- Node.js(`process.loadEnvFile` 지원 버전), .NET 8 Runtime, Docker Desktop, 프로젝트 의존성 및 Agent 배포본이 설치되어 있어야 한다. 현재 개발 배포 구조의 API(3000)와 Vite(5173)를 사용한다. 설치형 제품용 Windows 서비스 전환은 별도 작업이다.
- Docker → DB·Redis·MQTT → API → 웹앱·설비별 Agent 순으로 준비 상태를 확인한다. 늦게 준비되는 항목은 15초마다 다시 확인하며, 이미 실행 중인 항목을 종료하거나 중복 기동하지 않는다. 기존 MC-002 전용 배포본의 `active` 표시와 수집 주기 설정을 유지한다.
- 현재 활성 `.60` 카메라 파일럿 컨테이너도 시작한다. 컨테이너가 없다면 DB에 저장된 카메라 접속 정보를 환경 변수로 전달해 생성한다. 이 기능은 다른 카메라 구성으로 확대하는 작업을 포함하지 않는다.
- 체크 해제는 다음 로그인부터 자동 시작하지 않도록 설정하고 기동 관리자를 종료한다. 이미 실행한 웹앱·API·Agent·컨테이너는 계속 실행한다. 체크만으로 즉시 기동하지는 않는다.
- 예약 작업 이름은 `Star-WebCNC-Startup-<설치 경로 해시>`이며 비밀번호를 저장하지 않는 현재 사용자·일반 권한 작업이다. 경로나 Windows 계정을 바꾸면 재등록이 필요하다.
- 로그: `agent-runtime/startup/startup.log`, `api.log`, `web.log`, `MC-xxx.log`. 마지막 확인 결과는 `status.json`에 기록된다. 로그와 실행 설정 파일은 배포 소스로 커밋하지 않는다.
- 2026-11-26 터미널 숨김 보완: 예약 작업의 PowerShell 래퍼는 Node 관리자를 `UseShellExecute=false`·`CreateNoWindow=true`로 실행하고 종료를 기다린다. 관리자가 시작하는 서비스는 `windowsHide=true`, `detached=false`, 파일 로그 리디렉션을 사용한다. Windows의 별도 콘솔/기본 터미널 생성 경로를 피하며 기존 중복 실행 방지·준비 상태 검사·로그 저장은 유지한다.
- 같은 날 적용 검증: 시작 관리자만 재기동한 뒤 기존 웹·API·Agent 프로세스 7개의 PID 유지, Agent 4개 ready, API health ok 및 예약 작업 Running을 확인했다. JS/PowerShell 구문·실행 옵션 검사와 실제 무창 자식 프로세스의 실행·파일 로그·정상 종료를 검증했다. 표시 중이던 관련 Windows Terminal은 프로세스를 종료하지 않고 창 표시만 숨겼다. 실제 PC 재부팅 검증은 별도다.
- 2026-11-26 추가 수정: 예약 작업이 PowerShell을 직접 시작하면 `-WindowStyle Hidden` 적용 전에 기본 Windows Terminal 창이 생성되는 경로를 확인했다. 이제 GUI 호스트 `wscript.exe //B //Nologo tools/windows-startup.vbs`가 PowerShell을 처음부터 숨김(0)으로 실행하고 종료를 기다린다. PowerShell→Node의 `CreateNoWindow`와 서비스 로그 리디렉션은 유지한다. 현재 사용자·설치 경로가 일치하는 기존 PowerShell 작업만 새 방식으로 이전하며, 다른 작업에 대한 충돌 검사는 유지한다. Windows Script Host 사용이 허용된 환경이 필요하다.
- 추가 수정 운영 검증: 오전 9:44 예약 작업을 새 방식으로 실제 실행해 GUI 호스트 1개·관리자 1개·표시 중인 Terminal 0개를 확인했다. 이전 관리자 종료 시 기존 예약 작업 실행 그룹의 API·Agent도 함께 종료돼 자동 재기동됐다(기존 서비스 PID 유지 검증은 이번 전환에서 실패). 오전 9:44:52에 Agent 프로세스 4개 ready 및 2호기 READ_COUNT 완료 로그로 통신 복구를 확인했다. 기존 작업 XML은 `agent-runtime/startup/rollback-startup-task-20261126-094346.xml`에 보관했다. 실제 Windows 재부팅 검증은 남아 있다.
- 2026-11-23 검증: 서버·웹 빌드, 실제 예약 작업 수동 실행, API·MQTT·Redis 준비, Agent 4개 기동, 관리자 조회/변경 권한 제한, 설정 활성화·해제, 중복 관리자 실행 방지를 확인했다. 실제 Windows 재부팅 및 모바일 화면 조작 검증은 미실시다.

## 카메라 WebRTC 및 HLS 복구 (2026-11-28)

- 현재 `.60` 파일럿 한 대는 공유 RTSP 입력/인코더를 유지하고 HLS로 먼저 표시한 뒤 첫 WebRTC 영상이 재생되면 전환한다. WebRTC가 지원되지 않거나 연결에 실패하면 HLS를 유지한다. 재생 중 중계 장애가 발생하면 HLS로 재연결한다. 다른 카메라는 기존 경로를 유지한다.
- 화질 설정은 1280px·20fps·H.264 baseline·CRF 21·최대 3Mbps로 유지한다. 시청자별 재인코딩을 추가하지 않는다. 전체 원본 화질 보존을 의미하지 않으며 실제 카메라의 세부 화질은 연결 후 확인한다.
- 외부 WebRTC 중계는 Coturn `4.6.3`과 기존 Tailscale Funnel의 별도 TLS TCP `10000` 포트를 사용한다. 기존 HTTPS `443` 웹앱 주소는 유지한다. 내부 `3478`/`8554`/MediaMTX 관리 포트는 호스트 loopback에만 연결한다. TURN은 로그인 후 발급하는 1시간 임시 자격증명과 미디어 컨테이너 주소 제한을 사용한다. Docker 네트워크 재생성으로 주소가 바뀌면 `apply`로 허용 주소를 갱신해야 한다.
- 최초 준비: `node tools/camera-transport.cjs apply`. 기존 미디어 컨테이너의 카메라 원본 주소를 이어받고 중계를 준비하며 재생은 HLS 상태로 둔다. 비밀 값은 Git 제외된 `agent-runtime/camera/transport.json`과 `turnserver.conf`에만 저장한다. 배포 패키지에 해당 파일을 포함하지 않는다.
- 적용: `node tools/camera-transport.cjs mode webrtc`. 즉시 HLS 복구: `node tools/camera-transport.cjs mode hls`. 변경 후 열려 있는 카메라 화면은 닫았다가 다시 연다. `legacy`는 기존 직접 MJPEG 입력 경로를 선택한다. HLS 복구에는 코드/DB 되돌림이나 Agent 재시작이 필요 없다.
- 화면 종료 시 peer·영상·서버 세션을 정리한다. 비정상 종료 세션은 30초 갱신/90초 유효기간과 15초 정리 타이머로 해제한다. 중계 자격증명 만료 전 45분마다 재연결하므로 장시간 시청에서 잠깐 재연결될 수 있다. 활성 계정·인증 버전 확인은 HLS/WHEP에도 적용된다.
- Windows 시작 관리자는 WebRTC 모드에서 중계 컨테이너도 시작한다. Docker의 `unless-stopped` 및 Tailscale의 `--bg` 설정을 사용한다. 실제 PC 재부팅과 iPhone/LTE 외부망 검증은 별도 확인 대상이다.
- 작업 전 복구 기준은 Git `b90f192`, 원본 파일 9개의 SHA256 검증 백업은 `agent-runtime/startup/rollback-camera-webrtc-20261128-200043`이다. Git만으로 Docker/Funnel 설정이 복원되지는 않는다. 전체 복구 시 백업 파일을 복원하고 원본 카메라 주소를 유지하여 미디어 컨테이너를 다시 만든다. 신규 TURN이 필요 없으면 해당 컨테이너만 중지하고 `tailscale funnel --tls-terminated-tcp=10000 off`로 신규 포트만 해제한다. 기존 다른 Funnel 경로를 초기화하지 않는다.
- 시험 도구 `tools/verify-camera-live.cjs`는 실제 카메라가 오프라인일 때만 사용한다. 기존 승인된 모니터링 계정을 읽어 로컬 프록시에서만 인증하며 CNC 명령은 보내지 않는다. `127.0.0.1:18181`에서 실제 CameraStream 세 개를 재생하고 시험용 타임스탬프 영상으로 지연을 계산한다. 최대 10분 후 종료하며 `/stop-test` POST로 먼저 종료할 수 있다. 시험 화면에는 합성 영상임을 표시한다. 현재 설치 PC에 Arial 폰트를 미디어 컨테이너 `/tmp/camera-test-font.ttf`로 복사한 시험 전제가 있다.

## 빠른 시작 (Quick Start)

### 1. 인프라 실행 (Docker)

```bash
cd docker
docker-compose up -d
```

PostgreSQL (5432), Redis (6379), MQTT (1883) 서비스가 시작됩니다.

### 2. 서버 실행

```bash
cd packages/server

# 의존성 설치 (최초 1회)
npm install

# Prisma 클라이언트 생성
npm run db:generate

# DB 마이그레이션
npm run db:push

# 테스트 데이터 Seed
npm run db:seed

# 서버 실행
npm run dev
```

서버가 http://localhost:3000 에서 실행됩니다.

### 3. 프론트엔드 실행

```bash
cd packages/web

# 의존성 설치 (최초 1회)
npm install

# 개발 서버 실행
npm run dev
```

브라우저에서 http://localhost:5173 접속

---

## 테스트 계정

| 역할 | 아이디 | 비밀번호 | 권한 |
|------|--------|----------|------|
| ADMIN | admin | admin123! | 전체 관리 |
| HQ_ENGINEER | as_manager | as123! | 템플릿 관리, 전체 접근 |
| USER | operator | user123! | 모니터링 전용 |

---

## Seed 데이터

| 데이터 | 수량 |
|--------|------|
| 장비 | 4대 (MC-001 ~ MC-004) |
| 알람 | 5건 (활성 3건, 해제 2건) |
| 작업지시 | 5건 |
| 스케줄러 작업 | 4건 |
| 생산 로그 | 50건 |
| 감사 로그 | 30건 |

---

## 서비스 상태 확인

```bash
# Docker 컨테이너 상태
docker ps

# 서버 Health Check
curl http://localhost:3000/health

# Redis 연결 확인
docker exec star-webcnc-redis redis-cli ping

# PostgreSQL 연결 확인
docker exec star-webcnc-db pg_isready -U starwebcnc
```

---

## 종료

```bash
# 인프라 종료
cd docker
docker-compose down

# 데이터 포함 전체 삭제
docker-compose down -v
```

---

## 문제 해결

### 포트 충돌
기본 포트가 사용 중인 경우 `.env` 파일에서 변경:
- PostgreSQL: 5432
- Redis: 6379
- MQTT: 1883
- Server: 3000
- Frontend: 5173

### DB 초기화
```bash
cd packages/server
npx prisma migrate reset
npm run db:seed
```

### 스키마 변경 후 재동기화
```bash
cd packages/server
# 개발 환경: 스키마를 DB에 직접 반영 (마이그레이션 파일 없이)
npx prisma db push

# 운영 환경: 마이그레이션 파일 생성 후 적용
npx prisma migrate dev --name <변경내용>
```

### Prisma Studio (DB 확인)
```bash
cd packages/server
npm run db:studio
```
브라우저에서 http://localhost:5555 접속

---

## WebSocket 실시간 연결

로그인 후 자동으로 `ws://localhost:5173/ws` (Vite 프록시 → `ws://localhost:3000/ws`)에 연결됩니다.

- 인증: `?token=<JWT_ACCESS_TOKEN>` 쿼리 파라미터
- 구독: 로그인 직후 모든 장비 ID에 자동 구독
- 재연결: 연결 끊김 시 5초마다 자동 재시도

개발 모드 (`dev-token`)에서는 WebSocket 연결을 시도하지 않습니다.

---

## 통합 연동 검증 절차

### 1. 시스템 진단 (웹 UI)

1. 관리자 계정으로 로그인
2. **설정(Settings)** 페이지 이동
3. 하단 **시스템 진단** 카드에서 **"점검 실행"** 클릭
4. 서비스 상태 확인:
   - 데이터베이스: 초록색 + 응답시간 표시
   - Redis: 초록색
   - MQTT 브로커: 초록색
   - WebSocket: 클라이언트 수 표시

### 2. Agent 연결 검증

1. Agent 프로세스 시작 (`packages/agent/StarWebCNC.Agent/`)
   ```bash
   dotnet run --project packages/agent/StarWebCNC.Agent
   ```
2. 설정 페이지 진단에서 장비 행의 **PING** 버튼 클릭
3. Agent가 살아있으면 **PONG** 응답 (5초 이내)

### 3. 실장비 CNC 연동 확인

Agent가 CNC에 정상 연결되면:
- 텔레메트리 컬럼에 **"N초 전"** 표시 (초록 + 깜빡임)
- 대시보드에 실시간 가동 상태, 피드율, 스핀들 RPM 표시

MQTT 토픽 구조:
```
star-webcnc/agent/{machineId}/telemetry       ← CNC 상태 (60초 TTL)
star-webcnc/agent/{machineId}/alarm           ← 알람 발생/해제
star-webcnc/agent/{machineId}/command/result  ← 명령 실행 결과
star-webcnc/server/command/{machineId}        → 명령 송신
```

### 4. 명령 흐름 E2E curl 검증

```bash
# 로그인해서 토큰 획득
TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin123!"}' \
  | jq -r '.data.accessToken')

# PING 명령 전송 (Agent 응답 5초 동기 대기)
curl -X POST "http://localhost:3000/api/commands/MC-001?wait=true&timeout=5000" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"command":"PING"}'
# 정상: {"success":true,"data":{"status":"SUCCESS","result":{"pong":true,...}}}

# CNC 프로그램 목록 조회 (FOCAS2)
curl -X POST "http://localhost:3000/api/commands/MC-001?wait=true" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"command":"LIST_PROGRAMS"}'

# 시스템 진단 API 직접 호출
curl http://localhost:3000/api/diagnostics \
  -H "Authorization: Bearer $TOKEN"
```

<!-- release-notes:2.0.0.4 -->
## Smart Thinking Pro 2.0.0.4
- 직전 기준: 2.0.0.3 (Test 3). 제품명/파일명에서 Test 표기를 제거했다. 명칭과 검증 결과는 별개다.
- 설치/업데이트: 같은 확정 소스와 동일 통합 EXE를 설치/업데이트 폴더로 제공한다. 신규 설치는 업체 데이터·템플릿 없이 시작하고 기존 설치는 계정·설비·템플릿·설정·이력을 보존한다.
- 본사 가입: 본사 보관 영문·숫자 연속 12자리 코드를 회원가입에 연결했다. 배포본에는 SHA-256 검증값만 포함한다. 기존 설치별 가입 코드는 폐기하지만 기존 본사 계정 로그인과 업체 가입 코드는 유지한다. 삭제 전 설치 설정/초기 안내를 별도 백업한다.
- 서버 기동: 누락된 web-push와 직접 실행 의존성 선언을 수정하고 개발 node_modules fallback을 차단한다. /health·/settings URL, 실제 Health 이후 정상 기동 판단, 반복 실패 제한/원인·로그 안내 및 로그 폴더 바로가기를 개선한다.
- 누적 Web 변경: 대시보드 POP 요약/설비별 생산 정보와 대기색 구분, 모바일 가로 화면 비율, 제어권/인터록 안내 우선순위 정리를 포함한다. PC·모바일의 기존 기능을 동일 소스에서 빌드한다. 연구/시안/비공개 문서·인증키 원문은 제외한다.
- DB 변환: 정확한 2.0.0.3 스키마 해시만 허용한다. 백업 후 기존 template_id를 counter_source_key에 보존하고 template_file_operations 테이블/인덱스를 추가한다. SQL 전체를 단일 트랜잭션으로 적용하고 실제 DB 구조 일치를 검증한다. 다른/수동 수정 DB는 차단한다. 스케줄러·CNC 동작 자체 변경은 없다.
- 포함 파일: installer/product.json·SmartThinkingPro.iss·runtime/update-policy.cjs·schema-update.cjs, installer/migrations/2.0.0.3, 기동/의존성/가입 변경 및 누적 Web 변경, 관련 시험/빌드 도구. 웹·서버·Agent를 새로 빌드하고 본사 별도 템플릿은 포함하지 않는다.
- 검증 상태: 빌드 전 개발 회귀 결과는 미배포 변경에 기록했다. 실제 2.0.0.4 EXE 생성 및 분리 환경의 신규 설치/2.0.0.3 업데이트/백업 복원은 현재 진행 중이다. 최종 결과는 별도 검증 결과 파일과 STARTUP.md 후속 기록을 확인한다. 실설비 CNC·모바일 실기기·Windows 재부팅은 자동으로 검증 완료 처리하지 않는다.
- 복구: 기존 EXE/데이터를 보존하고 업데이트 전 backups의 complete.json·database.dump·설정/파일 사본으로 DB와 프로그램 버전을 함께 복구한다. 스키마가 변하므로 구형 EXE만 덮어씌우지 않는다. 변환 중 오류 시 SQL 트랜잭션 롤백 또는 완전 백업 복원이 필요하다. 운영 DB 초기화/볼륨 삭제 금지.
<!-- /release-notes -->

<!-- release-notes:2.0.0.5 -->
## Smart Thinking Pro 2.0.0.5
- 직전 기준: 2.0.0.4. 같은 통합 EXE를 설치/업데이트 폴더에 제공한다. 제품/파일명에 Test 표기를 넣지 않는다. 기존 2.0.0.3/2.0.0.4 산출물은 보존한다.
- 포함: Cloudflare 외부 주소·터널 토큰 등록 화면(HQ 전용, PC/모바일 공통), 공식 cloudflared 2026.11.2 실행 파일·검증 정책·라이선스, 숨김 기동·연결 확인·실패 재시도, 자동 로그인 일시 오류 유지·동시 갱신 개선을 포함한다. 이전 2.0.0.4의 기동 오류/의존성·기존 기능 개선도 같은 소스로 유지한다.
- Cloudflare 이전→이후: Tailscale 전용 외부 설정에 Cloudflare 웹 접속 설정을 별도로 추가한다. 초기에는 비활성·터널 인증정보 없음 상태이며 본사에서 실제 도메인/터널을 준비하고 설치 후 등록해야 한다. 정상 판정은 외부 Health의 설치 ID·Redis/MQTT까지 확인한다. 기존 Funnel 접속 주소·카메라 TURN은 보존한다. 영상 전체를 Cloudflare로 전환 완료한 버전은 아니다.
- 인증정보: 터널 토큰은 고객 데이터 폴더 network/cloudflare-token에 보관하고 실행 명령줄/설치 설정 JSON/화면 응답/작업 이력에 원문을 넣지 않는다. 변경 전 보호된 설정 백업을 만든다. 본사 가입 코드·설치 인증키·터널 토큰 원문과 업체 템플릿은 EXE에서 제외한다.
- 자동 로그인 이전→이후: 일시 통신/서버 오류를 로그아웃과 구분하고 앱 시작/일반 API 갱신을 통합한다. 서버는 같은 정상 중복 요청에 60초 동안 같은 후속 세션을 반환한다. 오래된 토큰 재요청 때문에 다른 기기의 정상 로그인을 일괄 폐기하지 않는다. 명시적 로그아웃·계정 차단·비밀번호/인증 버전 변경은 유지한다. 이미 폐기된 로그인은 자동 로그인 체크 후 다시 로그인한다.
- 보존/변환: 2.0.0.4→2.0.0.5는 DB 구조 변경 없이 계정·설비·템플릿·생산/작업 이력·포트·설정을 보존한다. 기존 2.0.0.3의 정확한 스키마는 이전에 검증한 식별키 변환 경로를 유지한다. 알 수 없는 구조/다른 설치 소유권은 차단한다. Agent/CNC/PMC/스케줄러 동작·카메라 영상 엔진 변경은 해당 없음.
- 빌드 조건: 확정 커밋의 깨끗한 소스 사본에서 웹·서버·자체 포함 win-x64 Agent를 전체 빌드하고 실행 의존성/소스 선언/실제 모듈 경계를 검사한다. cloudflared는 공식 고정 릴리스와 SHA256을 검증한다. 일부 파일만 섞는 갱신이나 기존 버전 폴더 덮어쓰기를 하지 않는다.
- 검증 상태: 개발 회귀 412개·서버/Web 빌드·공식 실행 파일 확인이 선행 완료됐다. 생성 EXE의 파일 대조 및 분리 환경 신규 설치·2.0.0.4 업데이트·데이터/DB 백업 복원 검증은 제작 후 별도 검증결과.json에 기록한다. 실제 Cloudflare DNS/인증·공개 HTTPS/WebSocket·모바일/영상·Windows 설치 마법사/재부팅·실설비 CNC는 미검증이며 완료로 표시하지 않는다.
- 복구: 업데이트 전 backups의 complete.json·database.dump·설정/파일 백업과 이전 프로그램 전체를 보관한다. Cloudflare만 문제면 해당 연결을 해제하고 기존 로컬/Funnel 주소로 접속한다. 프로그램을 되돌릴 때는 동일 DB 구조인지 확인하고 일치하는 설정/데이터 시점과 프로그램을 함께 복구한다. 구형 EXE만 무조건 덮어쓰지 않는다. 운영 데이터 초기화/볼륨 삭제 금지.
<!-- /release-notes -->
