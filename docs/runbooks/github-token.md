# 런북: GitHub 토큰

DS-06 5.4절. 쓰기 자격증명은 리더 계정과 `fw-publish`의 저장소 전용 토큰(Phase 1부터) 두 가지뿐이다.
`fw-agent`에는 어떤 GitHub 자격증명도 두지 않는다.

## `fw-publish` 토큰 권한 (fine-grained)

| 항목 | 값 |
|---|---|
| 저장소 | 대상 저장소 하나만(Only select repositories) |
| 만료 | 90일 |
| Contents | Read and write |
| Pull requests | Read and write |
| Metadata | Read (자동) |
| Checks | Read |
| Actions | Read |
| Workflows, Administration, Secrets, 그 밖의 모든 권한 | 없음 |

- 발급: GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.
- 보관: `/var/lib/fw-publish/secrets/github-<repo>.age`(DS-14). 화면에 복사한 값은 바로 지운다.
- 갱신: 만료 14일 전에 새 토큰을 같은 권한으로 만들고 보관 파일을 바꾼 뒤, 옛 토큰을 지운다.
- 노출이 의심되면 바로 토큰을 지우고(Revoke) 새로 만든다.

## GH-04 시험용 임시 토큰

GH-04는 위 권한의 토큰이 워크플로·설정·ruleset을 바꾸지 못하는지 본다(`tools/verify/github/gh-04.sh`).

1. 위 표와 같은 권한으로 토큰을 만든다. 이름은 `fw-gh04-probe`, 만료는 Custom으로 내일.
2. 저장소 루트에서 `bash tools/verify/github/gh-04.sh`를 실행하고 토큰을 붙여 넣는다(화면에 보이지 않는다).
   토큰은 그 프로세스의 환경 변수에만 있고 파일·명령 인자·출력에 남지 않는다.
3. 출력된 행을 `tools/verify/github/results.md`에 붙인다.
4. GitHub에서 토큰을 바로 지운다.
