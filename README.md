# regza-control

Mac から REGZA 24V35N の電源、音量、ミュート、入力を確認・操作する非公式の CLI です。テレビと同じネットワーク上で [hap-controller](https://github.com/Apollon77/hap-controller-node) を使い、HomeKit Accessory Protocol（HAP）で直接通信します。

Dots 用のローカルスキルと Muse 用の HTTP ハンドラーを同梱しています。どちらも同じ CLI と macOS のログインキーチェーンを使います。既存の Alexa 連携への設定変更や、専用サーバーの常駐は不要です。

## 準備

- macOS、Node.js 22.18 以降、npm、Python 3.10 以降、Swift コンパイラと `codesign` が必要です。
- Mac からテレビへ Bonjour とローカル通信が届くようにしてください。初回登録は HomeKit でペアリングできる REGZA 1台を対象とします。
- この CLI は登録済みの別のコントローラーから鍵を引き継げません。既存のホームへの登録を削除したり、設定を初期化したりする処理は含みません。

リポジトリのルートで実行します。

```sh
npm ci --ignore-scripts
npm test
python3 scripts/install.py
```

`npm test` はビルドと模擬データでのテストを行います。ビルドだけなら `npm run build` を使えます。インストーラーはユーザーごとのアプリケーションサポート領域に CLI、Node.js へのリンク、実行用の依存パッケージ、Muse 用の小さな起動アプリを配置します。リポジトリの移動後も使えます。既存のインストールは上書きしません。

### 初回の接続

```sh
mkdir -p "$HOME/.local/bin"
ln -s "$HOME/Library/Application Support/REGZA Control/bin/regza" "$HOME/.local/bin/regza"
export PATH="$HOME/.local/bin:$PATH"
regza discover
regza pair
regza status
```

1. テレビの HomeKit 設定を開きます。`discover` は機器名やアドレスを出さず、発見できたかと新規ペアリングの可否を返します。
2. `availableToPair` が真なら `pair` を実行し、テレビのコードを Mac の非表示入力欄に入力します。引数、環境変数、設定ファイル、チャットには書きません。
3. `paired` の後に `status` で再接続を確認します。接続鍵はキーチェーンの「REGZA Control (HomeKit)」に保存されます。コード自体は保存しません。次回から `pair` は不要です。

## コマンド

| 用途 | 例 |
| --- | --- |
| 現在の状態と入力候補 | `regza status` |
| 電源 | `regza power on`、`regza power off` |
| 音量を指定 | `regza volume 8`（0〜100の整数、テレビの許容範囲内） |
| 消音と解除 | `regza mute on`、`regza mute off` |
| 入力切替 | `regza input tv`、`regza input hdmi1` |
| リモコンキー | `regza key up`、`regza key select` |

`status` の模擬例です。

```json
{"outcome":"ok","power":true,"mute":true,"volume":8,"input":"tv","inputs":["tv","hdmi1"]}
```

- `power` と `mute` は真偽値です。取得できない項目は `null` になります。到達不能の場合はエラーを返します。
- `input` は `inputs` にある名前を指定します。標準名は `tv`、`hdmi1`〜`hdmi9`、`av`、`airplay` です。入力の端子番号や書き込み先は接続時に調べ、曖昧な候補を除きます。
- `key` は `up`、`down`、`left`、`right`、`select`、`back`、`exit`、`info`、`rewind`、`forward`、`next`、`previous`、`play-pause` に対応します。実際の反応は入力や表示中の画面によります。[HAP の特性定義](https://github.com/homebridge/HAP-NodeJS/blob/latest/src/lib/definitions/CharacteristicDefinitions.ts)を参照しています。

| 操作結果 | 意味 |
| --- | --- |
| `verified` | テレビから指定値を読み返せた |
| `accepted` | 書き込みを受理。キーの画面効果などは未確認 |
| `unknown` | 送信後の結果が不明。自動再送せず状態を再確認する |
| `error` | 引数不正、接続不能、操作拒否など。詳細は `error` フィールド |

終了コードは通常 0、エラー 1、送信後の結果不明 2 です。大音量への急な変更は避けてください。入力切替中に音が一時的に消えることがあります。

## 連携と運用

- [Dots 用スキル](integrations/dot/regza-control/SKILL.md) と [Muse 用ハンドラー](integrations/muse/regza_api.py) の導入は[連携手順](docs/integrations.md)を参照してください。各サービス本体、認証、通信経路の設定は含みません。
- [動作確認とトラブル対応](docs/verification.md)に、実機と模擬テストの範囲、更新時の注意点を記載しています。
