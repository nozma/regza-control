# Dots と Muse からの操作

先に [CLI のインストールとペアリング](../README.md) を済ませます。いずれの方法でも、ペアリングした Mac のログインユーザーで実行します。ローカルで同じ権限を持つプログラムは CLI を実行できます。

## Dots

[スキル定義](../integrations/dot/regza-control/SKILL.md) を、ローカルスキルの配置先に `regza-control/SKILL.md` としてコピーします。スキルを再読み込みし、Mac 上のタスクから次のコマンドを実行できることを確認します。

```sh
"$HOME/Library/Application Support/REGZA Control/bin/regza" status
```

## Muse

同梱の [regza_api.py](../integrations/muse/regza_api.py) は、既存の Python 製 Bridge に組み込むモジュールです。認証や HTTP サーバーは含みません。

1. 既存の Bridge をバックアップし、モジュールを Bridge から読み込める場所に配置します。
2. 保護された経路で本人確認と操作の認可を済ませ、ブラウザからの要求を拒否した後に、以下の分岐を追加します。外部から直接指定できるヘッダーを本人確認の根拠にしないでください。Tailscale Serve を使う場合は信頼するローカルプロキシだけから Bridge へ接続できるようにします。
3. Bridge を再起動し、未認証の要求が拒否されることを確認します。認証済みの経路で状態を読み取り、macOS が「REGZA Control」のローカルネットワーク許可を求めたら内容を確認します。
4. Muse の接続設定で既存の認証済み Bridge と下表の経路を使います。接続先のアドレスや認証情報は共有ファイルに含めません。

```python
if self.path.startswith("/regza/"):
    from regza_api import handle
    return handle(self)
```

ハンドラーは `command`、`path`、`requestline`、`headers.get_all`、`reply(status, json_bytes)`、`error(status, code)` を使います。ホスト側で応答に `Content-Type: application/json` と `Cache-Control: no-store` を付け、操作内容や生の応答をアクセスログに残さないでください。

### リクエスト

本文とクエリは使いません。POST ごとに新しい UUIDv4 を1個、`Idempotency-Key` ヘッダーで送ります。同じプロセスでは10分間の重複を拒否します。再起動で履歴は消えます。発話者の認証はホスト側の責任です。

| 方法 | パス | 動作 |
| --- | --- | --- |
| GET | `/regza/v1/status` | 電源、音量、ミュート、入力と候補 |
| POST | `/regza/v1/power/on`、`/regza/v1/power/off` | 電源 |
| POST | `/regza/v1/volume/N` | 音量を整数で指定 |
| POST | `/regza/v1/mute/on`、`/regza/v1/mute/off` | ミュート |
| POST | `/regza/v1/input/NAME` | 状態取得の `inputs` にある入力へ切替 |
| POST | `/regza/v1/key/KEY` | リモコンキーを1回送信 |

値とキーの一覧は [CLI の仕様](../README.md#コマンド) と共通です。ペアリング、任意の引数やコマンドの受け渡しには対応しません。依頼が状態の確認だけなら GET を使います。操作は本人が明示的に求めたときだけ実行してください。

- HTTP 200 の `verified` は実機の値を確認済み、`accepted` は受理のみです。
- HTTP 202 は結果不明、409 は重複、処理中、未登録、非対応、拒否などです。503 は接続や読み取りの失敗です。タイムアウトを含め、自動で再送せず必要に応じて GET で確認します。
- 1回につき `REGZA Control.app` を起動し、処理後に終了します。Bridge 内での待機は最大28秒です。応答は一時的な名前付きパイプで渡します。追加の待受ポートは使いません。
