# ポータルアプリ

`pnpm run dev` / `pnpm run build` は、PR #102の画面・演出・構成を使い、既存の参加処理へ接続します。別の模擬アプリと「デモ操作」は[廃止しました](../decisions/2026-09-12-retire-portal-demo.md)。

## 画面と保存

| 画面 | URL | 実処理 |
| --- | --- | --- |
| Home | `/` | 通常ページへの入口、注目Issueの一覧(COMMUNITY PULSE)、公開Podcastの紹介、ListenBrainzの週間音楽ランキング |
| Setup | `/setup` | ウォレット接続、Polygon確認、SIWE署名による認証、任意のトークン表示追加 |
| Initiation | `/initiation` | 任意の呼び名、採用した5問の保存・再開・再編集・サーバー完走判定 |
| Community | `/community`、従来の`/checkin` | 本人の日次チェックイン、その日の一言(Signal)、履歴 |
| Passport | `/passport`、従来の`/apply` | 完走状態、Discord名の登録、申請・再申請、審査・Allowlist・配布の状態 |
| 運営 | `/admin` | 既存の管理者認可・審査・実行記録・監査イベント |

旧Homeの `/#setup` / `/#journey` / `/#community` / `/#passport` は対応する通常URLへ移動します。旧 `/demo` は `/` へ308リダイレクトし、`/demo#journey` なども同じマッピングで通常画面へ進みます。直接アクセス・再読込は、そのURLの認証済みサーバーデータを取得します。

未認証でもJourneyの背景・導入、Passportの4つのカード、Communityのサンプルを表示します。本人の記録は取得せず、保存・申請・チェックインにはサインインが必要です。Journeyの5場面は演出であり、必須項目数とは別です。

サインイン済みの人が `/initiation` を開くと、`v2-opened`（Initiationを開いた）を `{ "status": "seen" }` として1件保存します。これは完走には数えず、1問も書かずに帰った人を含めて人数を数えるための記録です（Issue #120）。

質問はデモ版の関心・好奇心・経験・活動の準備・持ち寄りたいものに統一しました。`v2-interests` / `v2-curiosity` / `v2-experience` / `v2-readiness` / `v2-contribution` の5件を、回答済みまたは明示的なスキップとしてサーバーへ保存します。個々の回答と呼び名は任意です。空欄のNEXTや「まだ言葉にしない」は、その質問をスキップした記録になります。最後まで5件を保存したことをサーバーで検証します。詳しい形式は[質問の切替決定](../decisions/2026-09-12-journey-questionnaire.md)を参照してください。

旧4項目の回答は自動変換せず保持します。旧版で完走済みの人は申請資格を保持しますが、質問画面では現行の質問を編集します。完走画面の「回答を見直す」か、Passportから `/initiation?edit=1` を開くと呼び名から見直せます。現行回答は同じIDへ上書き保存し、スキップを選び直すと以前の回答を消します。ウォレット接続だけで認証や完走にはなりません。

保存に失敗した場合は入力を残します。申請やチェックインの通信結果を確認できない場合は、状態を再取得してから再試行してください。申請の重複はDB制約、チェックインは日本時間の日付と1人1日1件のDB制約で防ぎます。ブラウザから日付や他人のmember IDを指定する契約はありません。

チェックインには任意の一言(Signal)を添えられます。書いてから押すことも、押してから書き足すこともでき、その日の一言は上書きされて最新のものが残ります。1日1件の制約は変わりません。空にして送ると一言を消せます。長さは140文字までで、一言の保存はチェックインとは別のレート制限の枠で数えます(押した直後に書き足して弾かれないようにするため)。一言は本人の履歴にだけ表示し、他のメンバーへは公開しません。

Discord名は申請の前提として `/passport` で受け取ります。問いへの回答ではないため、Initiationの質問の並びには置きません。完走後に入力欄が出て、未登録のまま申請しようとすると申請は作られません。アプリはDiscordへ問い合わせず、実在もユーザー名の一致も確認しません。承認時に運営が `/admin` の申請一覧で突き合わせます。扱いは[プライバシーポリシー](../privacy-policy.md)に従います。

アカウント切替・切断時は前のデータを画面から隠し、セッションを破棄します。サインアウトの通信に失敗した場合は再試行が必要です。ブラウザに保持する `henkaku.appearance.v1` は配色、イントロの既読は表示設定です。`henkaku.portal-demo.v1` は本番の回答・完走・申請・配布判定に使わず、自動移行もしません。

## 準備中の範囲

- トークン残高・オンチェーンAllowlist登録は、接続中のアドレスについてPolygonのHENKAKUトークン契約から直接読みます(サインイン不要、`NEXT_PUBLIC_POLYGON_RPC_URL` で RPC を差し替え可能)。判定元と表示方針は[Issue #91](https://github.com/henkaku-center/initiation/issues/91)の決定記録(`docs/decisions/2026-09-13-wallet-status-readings.md`、PR #106)を参照してください。`/passport` では申請記録と並べて表示し、食い違いがある場合は補足文を出します。トークン表示追加の設定がなくてもネットワーク切替と認証は進められます。
- NFT発行、報酬claim、ロール付与は未実装です。NFT保有は申請条件ではありません。Allowlist追加とHENKAKU送付は既存の手動運用で、画面は運営が記録した状態を示します。
- `needs_info` は理由を表示します。本人から追加入力する処理は未実装で、運営の案内に従います。再申請できるのは既存モデルの `rejected` です。
- Communityの活動カードは元の構成を保ったサンプル表示です。架空の活動であることを明示します。Community Fieldの実データ・参加受付は未実装です。
- PODCASTは[参照Gateway](https://henkaku-ui.vercel.app/gateway-v1-claude)の4つの抽象場面と横スクロールを採用し、公式サイトへのリンクを残します。YouTube埋め込み・プレーヤー読み込み・見出し下の追加紹介文は外しています。

- Discord名、Field閲覧記録、メンバーの音楽共有は後続の仕様判断です。個人の視聴履歴は収集・公開していません。

フッターから[既存のプライバシーポリシー](../privacy-policy.md)と素材のクレジットを確認できます。通常版に必要な画像・音源は取り込み時の `public/demo-assets/` に保持しています。この素材URLは別の模擬アプリや保存経路を意味しません。

## COMMUNITY PULSE

HomeのCOMMUNITY PULSEは、本リポジトリの `community-pulse` ラベルが付いたopen Issueを、更新日時の新しい順に最大6件表示します。掲載対象の管理はラベルの付け外しで行い、アプリ側に固定の一覧は持ちません。カードにはIssue番号・タイトル・更新日時(日本時間)を出し、GitHubのIssueへ新しいタブで開くリンクにします。見出しの下に最終取得時刻を表示し、「本家GitHubで一覧を見る」からラベル付きの一覧へ移動できます。

取得は `GET /api/community-pulse` がサーバー側で行い、成功した一覧を1時間キャッシュします。経過後のアクセスがバックグラウンドの再取得を始め、その間は前回成功分に「最新情報ではない可能性」を添えて表示します。再取得に失敗しても成功分は上書きせず、前回成功分がない場合は案内とGitHubの一覧へのリンクだけを残します。GitHubのトークンは任意で、`COMMUNITY_PULSE_GITHUB_TOKEN` を設定すると未認証の回数制限を避けられます。トークンと上流の応答はブラウザへ渡しません。

仕様と選定理由は[Community Pulseの決定記録](../decisions/2026-09-14-community-pulse-live-issues.md)を参照してください。

## FREQUENCYの音楽

ListenBrainzの公開API `GET /1/stats/sitewide/recordings?range=week&count=4` をブラウザから取得します。曲名、アーティスト名、全体の再生数、集計期間と更新日（UTC）を表示します。曲のIDがある場合はMusicBrainzの楽曲情報へ、ない場合はListenBrainzのランキングへリンクします。

APIキー・ユーザー名・ウォレットアドレス・Cookieは送信しません。音源、ジャケット、YouTubeプレーヤー、個人履歴を取得せず、レコードの図はCSSの抽象表現です。データはCC0で公開されています。出典とAPI仕様は[音楽の決定事項](../decisions/2026-09-12-frequency-listenbrainz.md)を参照してください。

読み込み時に1回取得し、8秒で打ち切ります。失敗時はエラーと再試行・出典リンク、未集計や空の応答には空状態を表示します。ランキングの更新頻度や集計の遅れはListenBrainz側に依存するため、取得日のランキングとは言い換えません。ビルド中の外部取得や固定サンプルへのフォールバックはありません。

「将来的にはコミュニティメンバーが聞いている曲が共有されるかも！？」は将来の構想です。共有する情報と同意・公開範囲を決めてから別途実装します。

## 必要な設定とmigration


サーバー用に `SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`、32文字以上の `SESSION_PASSWORD`、アクセス元hostとportに合う `SIWE_ALLOWED_DOMAINS` が必要です。運営を使う場合は `ADMIN_ADDRESSES` を設定します。値の出力やコミットはしないでください。

任意のウォレット表示追加は、ビルド時の `NEXT_PUBLIC_HENKAKU_TOKEN_ADDRESS`、必要に応じて `NEXT_PUBLIC_HENKAKU_TOKEN_SYMBOL` / `NEXT_PUBLIC_HENKAKU_TOKEN_DECIMALS` / `NEXT_PUBLIC_HENKAKU_TOKEN_LOGO_URL` を使います。保有照会や送金を実装する設定ではありません。

ポータルが使うDBには、`supabase/migrations/` の次の6本が必要です。公開前に、リリース対象コミットのファイルと対象DBの適用履歴を照合します。

| migration | 用途 |
| --- | --- |
| `20260806000001_core_tables.sql` | メンバー、回答、申請、申請履歴、チェックインの基本テーブル |
| `20260809000001_transition_application.sql` | 申請の状態を更新する関数 |
| `20260810000001_rate_limits.sql` | 操作回数を制限するテーブルと関数 |
| `20260920000001_member_discord_username.sql` | 申請に必要なDiscord名を保存する `members.discord_username` |
| `20260920000002_checkin_note.sql` | チェックインのSignalを保存する `checkins.note` |
| `20261214000001_application_safe_transactions.sql` | 申請の工程に紐付けたSafeの取引と、最後に取得できた状況を保存するテーブル。紐付けを件数の条件付きで保存する関数 `link_application_safe_transaction` |
| `20261215000001_confirm_application_safe_step.sql` | 照合したSafeの取引が工程の現在の紐付けであることを確かめ、同じトランザクションで工程の完了と監査記録を書く関数 |

テーブルの構成は[アーキテクチャ](./architecture.md)、ローカルDBの準備は[開発環境のセットアップ](./setup.md)を参照してください。

## 公開切替とロールバック

1. 公開の明示的な許可を得て、対象コミットと利用する環境を確定します。現在のデプロイとBuild Commandをロールバック先として記録します。
2. 対象環境の設定・既存スキーマを確認します。開発用テストに本番・ステージングの認証情報を持ち込まないでください。
3. Node 22.12.0以上、Build Command `pnpm run build`、Next.js標準出力を使います。VercelのInstall Commandは上書きせず、`pnpm-lock.yaml`から自動判定させます。プレビューのログでpnpmのバージョンを確認し、`package.json` と同じ版に固定する場合は、VercelのCorepack設定を使います。
4. 以前の `build:demo` の上書きがある場合は `pnpm run build` へ変更し、不要になった `HENKAKU_DEMO_ONLY` を設定から除きます。このフラグはコードから削除されており、残っていても模擬モードへ切り替わりません。対象コミットを通常buildで再ビルドします。
5. 許可された環境で認証→保存→再開→完走→Discord名登録→申請→チェックインを確認します。実ウォレット署名、外部アカウント変更、Allowlist操作、送金、NFT発行はそれぞれ別途確認が必要です。
6. HTMLのrobotsとVercelの `X-Robots-Tag: noindex, nofollow` を維持します。`noindex` はアクセス制限ではなく、解除には別の公開方針の判断が必要です
7. Firewallのレート制限ルールを2本作り、`/api/auth/` 以下と `/api/community-pulse` をそれぞれIP単位で60秒あたり100リクエストに制限します（Hobbyプランならルールは1本しか作れないため、`/api/` 以下の1本にまとめます）。最初は動作を Log にして観測し、分布を見てから **Default (429)** へ切り替えます。Deny は403を返すため選びません。切替時は上限を超える回数を送って応答が429であること、サインイン画面に待機メッセージが出ることを確認します（[未認証エンドポイントのレート制限](../decisions/2026-09-20-unauthenticated-rate-limits.md)）。

DBへの到達確認には `GET /api/health/db` を使います。毎回、既存のサーバー用接続で `rate_limits` への行を返さない読み取りを1回行い、成功なら204、失敗または5秒のタイムアウトなら503を返します。本文は空で、`Cache-Control: no-store` を付け、エラーの詳細はサーバーログにだけ残します。同じインスタンスへ同時に届いたリクエストは1回の問い合わせを共有します。外部監視から叩く場合は間隔を1分程度にし、Firewallのルールが `/api/` 以下の1本でない場合はこのパスの扱いも決めます。

ロールバックは記録した以前のデプロイへ戻します。現行コードには別のデモbuildはありません。戻すデプロイが模擬版なら実認証・保存・申請は利用できなくなるため、対象の動作を確認してください。DB記録は保持し、DB削除・逆migration・デモlocalStorageの移行は行いません。

この変更は設定ファイルと手順を用意するもので、デプロイや公開環境の設定変更を実施したものではありません。

## 生成元と検証

Homeは `assets/reference/gateway/` と `scripts/gateway/build-gateway.mjs`、イントロは `scripts/gateway/build-bubble-intro.mjs` を編集します。通常用の `public/demo-assets/gateway/app-*.html` とデモ用HTMLは生成物です。HTMLだけを直接変更せず、`node scripts/gateway/build-gateway.mjs` で再生成してください。

```bash
pnpm install --frozen-lockfile
pnpm run build
pnpm exec tsc --noEmit
pnpm run lint
pnpm exec vitest run tests/unit
pnpm exec vitest run tests/integration
pnpm audit --prod --audit-level high
```

統合テストはローカルSupabase専用です。通常サーバー・デモサーバー・buildは同じ `.next` を使うため、別コピーにするか順番に停止・実行します。ブラウザの自動確認は[テストの案内](https://github.com/henkaku-center/initiation/blob/main/tests/browser/README.md)を参照してください。実ウォレットの操作確認はこの自動テストとは別です。
