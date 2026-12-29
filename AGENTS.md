# Open Collidoscope Web

## 実装と資料

- Web 版の実装は `src/` にある。`opencollidoscope/` は移植元の C++ コード、`opencollidoscope_downloads/` は参照資料として扱う。
- [設計資料の索引](docs/README.md) から変更に関係する資料を選び、仕様を変えたら該当する正本を更新する。設計書のコード例は擬似コードなので、型や公開 API は実装で確認する。
- 筐体の配置は [layout-specs](docs/layout-specs/README.md) の各 `layout.html`、操作と MIDI・Store の対応は [ui-mapping.md](docs/ui-mapping.md) を参照する。`original` と `new` の切り替えで MIDI や Store の対応は変わらない。

## 変更時の注意

- 機能固有の UI とフックは `src/features/synth-engine/` にまとめる。Zustand のストアは `src/stores/` に閉じ、コンポーネントからはセレクター付きのフックを使う。
- 音声処理の計算は `src/domain/audio/` の純粋関数に分離し、AudioWorklet とテストで共有する。Worklet はメインスレッドと別の TypeScript 設定で検査される。
- 設定やプリセットの形式を変えるときは、保存済みデータと JSON 入出力の互換性を確認する。外部入力は `src/domain/config/` のスキーマで検証する。

## 検証

Node.js と pnpm のバージョンは [package.json](package.json) の `engines` と `packageManager` に合わせ、初回は `pnpm install --frozen-lockfile` を実行する。

- 文書のみの変更は `pnpm lint-md` で検査する。
- コード変更後は `pnpm check` で Biome、アプリ・Worklet・Vite/Vitest 設定の型、Markdown を検査する。ロジックを変更したら対象の近くに回帰テストを置き、`pnpm test` を実行する。
- [CI](.github/workflows/node.js.yml) と同じ検証は `node --test .github/scripts/dependabot-pages.test.mjs`、`pnpm check`、`pnpm test:coverage`、`pnpm build`、`pnpm test:e2e` の順に行う。E2E の初回と Playwright 更新後は `pnpm exec playwright install chromium --only-shell` でブラウザーを用意する。
- 録音・再生や配信方法を変更したら、ブラウザーで音声開始、録音、波形の範囲選択、鍵盤再生を確認する。Pages ではサブパスから両 Worklet と `coi-serviceworker.min.js` を読み込めることも確認する。

コミット、push、PR 作成やマージ、公開、リポジトリ設定の変更は、依頼された範囲で行う。
