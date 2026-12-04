# 런북: 저장소 설정 적용과 점검

DS-06 5.1~5.3절의 설정을 GitHub에 적용하고 확인한다. 명령은 저장소 관리자 계정(리더)의 `gh`로 실행한다.
설정·ruleset 변경은 R2 작업으로 기록한다(§5.6.1 규칙 8).

## 점검

```sh
node tools/verify/github/repo-settings.ts            # 차이가 없으면 rc 0
node tools/verify/github/repo-settings.ts --save /tmp/settings.json   # 스냅숏 저장
```

rc 1이면 출력된 항목이 DS-06과 다르다. 의도한 변경이 아니면 바로 리더에게 알린다(DS-06 8절).

## 적용

`R=ysjee141/flywheel`로 두고 실행한다.

1. 저장소: merge commit·rebase 병합, Wiki, Projects를 끈다.
   ```sh
   gh api -X PATCH repos/$R -F allow_merge_commit=false -F allow_rebase_merge=false -F has_wiki=false -F has_projects=false
   ```
2. Dependabot 경보와 비공개 취약점 보고를 켠다. 자동 보안 PR은 꺼 둔다(기본값).
   ```sh
   gh api -X PUT repos/$R/vulnerability-alerts
   gh api -X PUT repos/$R/private-vulnerability-reporting
   ```
3. Actions: 외부 Action을 커밋 SHA로만 쓰게 한다.
   ```sh
   gh api -X PUT repos/$R/actions/permissions -F enabled=true -f allowed_actions=all -F sha_pinning_required=true
   ```
4. `rel/**` 태그 ruleset: 생성만 허용하고 수정·삭제를 막는다.
   ```sh
   gh api -X POST repos/$R/rulesets --input - <<'EOF'
   {"name":"rel-tags","target":"tag","enforcement":"active","bypass_actors":[],
    "conditions":{"ref_name":{"include":["refs/tags/rel/**"],"exclude":[]}},
    "rules":[{"type":"update"},{"type":"deletion"}]}
   EOF
   ```
5. `main` ruleset에 필수 검사 `checks`(GitHub Actions 앱 15368)를 걸고 최신 기준을 켠다.
   `checks.yml`이 PR에서 한 번 돌아 검사 이름을 확인한 뒤에 한다. 다른 규칙은 그대로 둔다.
   ```sh
   ID=$(gh api repos/$R/rulesets --jq '.[] | select(.target=="branch") | .id')
   gh api repos/$R/rulesets/$ID | jq '{name, target, enforcement, bypass_actors, conditions,
     rules: [.rules[] | if .type=="required_status_checks" then .parameters = {
       strict_required_status_checks_policy: true, do_not_enforce_on_create: false,
       required_status_checks: [{context: "checks", integration_id: 15368}]} else . end]}' \
     | gh api -X PUT repos/$R/rulesets/$ID --input -
   ```
6. 점검을 실행해 rc 0을 확인한다.

## 되돌리기

- 필수 검사 비우기: 5번에서 `required_status_checks: []`, `strict_required_status_checks_policy: false`로 다시 PUT.
- 태그 ruleset 지우기: `gh api -X DELETE repos/$R/rulesets/<태그 ruleset ID>`.
- 병합 방식·Wiki·Projects: 1번을 `true`로.
- `main` ruleset 자체는 끄거나 지우지 않는다. 우회 주체도 넣지 않는다(DS-06 13절).
