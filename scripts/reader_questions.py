"""Build small, deduplicated question pools without shipping the quiz bank to readers."""
import re

# Each entry requires a matching field AND at least one exact topic tag. For broad
# tags, also require a cue in the stem. Unmapped lessons have no practice card.
# Multiple sections can share the same topic (including across the two curricula).
TOPICS = [
    ("society-data", "data_db society_security", "一次情報 二次情報 信憑性"),
    ("society-media information-design-communication", "design society_security",
     "情報の性質 メディア コミュニケーション マスメディア ソーシャルメディア メディアリテラシ"),
    ("society-problem-solving information-design-problem-solving", "design", "問題解決 ブレインストーミング"),
    ("society-law-safety", "society_security", "不正アクセス禁止法 アクセス権 フィルタリング 情報モラル"),
    ("society-personal-data", "society_security", "個人情報 要配慮個人情報 個人識別符号"),
    ("society-privacy", "society_security", "プライバシー権 肖像権 パブリシティ権 匿名性 位置情報"),
    ("society-industrial-property", "society_security", "産業財産権"),
    ("society-copyright", "society_security", "著作権 著作物"),
    ("society-neighbouring-rights", "society_security", "著作権 著作物", "隣接権|実演家|レコード製作者"),
    ("society-copyright-exceptions information-society-copyright-use", "society_security", "著作権 引用 著作物",
     "引用|授業|教育|私的|許諾なく|許可なく|無断|複製"),
    ("society-judgement", "society_security", "デジタルデバイド 情報モラル 信憑性 メディアリテラシ"),
    ("information-society-morals", "society_security", "情報モラル 個人情報 SNS プライバシー権 肖像権"),
    ("information-society-intellectual-property", "society_security", "著作物 著作権 産業財産権"),
    ("information-society-licensing", "society_security", "著作権 CCライセンス オープンソースソフトウェア",
     "保護期間|許諾|ライセンス|クリエイティブ|CC|オープンソース"),
    ("information-design-accessibility", "design",
     "アクセシビリティ ユーザビリティ ユニバーサルデザイン ユーザインターフェース シグニファイア"),
    ("information-design-web", "design network", "HTML CSS Webページ"),
    ("information-design-organization", "design", "構造化 可視化 情報デザイン グラフ ピクトグラム"),
    ("digital-analog", "digital", "アナログ デジタル AD変換・DA変換"),
    ("digital-bases-bits digital-information-amount", "digital", "ビット バイト 接頭語",
     r"^(?!.*(?:画素|画像|動画|音声|音楽|bps|圧縮|補数|AND|OR)).*(?:ビット|バイト|bit|Byte|通り|何種類)"),
    ("digital-conversion digital-calculation", "digital", "16進数 2進数 10進数",
     r"^(?!.*(?:小数|補数|論理|AND|OR|加算|分数))(?=.*(?:10進|16進))(?=.*(?:2進|16進)).*表"),
    ("digital-signed-float-text", "digital", "補数 浮動小数点数 文字コード"),
    ("digital-binary-arithmetic", "digital", "補数 2進数", "補数|小数|加算|足し算|和を|負の"),
    ("digital-performance digital-precision", "digital", "浮動小数点数 演算誤差"),
    ("digital-logic digital-logic-circuits", "digital", "論理演算 論理回路 真理値表"),
    ("digital-adders", "digital", "論理演算 論理回路 真理値表", "桁上がり|繰り上がり|加算器|加算回路"),
    ("digital-sound", "digital", "標本化 量子化 量子化ビット数 符号化", "音|波形|Hz|ヘルツ"),
    ("digital-image", "digital", "画像 ピクセル 解像度 RGB ラスタ形式 ベクタ形式"),
    ("digital-data", "digital", "画像 標本化 量子化 ピクセル RGB 量子化ビット数"),
    ("digital-compression", "digital", "動画 圧縮 ストリーミング"),
    ("digital-computer digital-computers", "digital", "CPU 主記憶装置 補助記憶装置 周辺機器 ハードウェア"),
    ("digital-cpu", "digital", "CPU"),
    ("digital-software", "digital", "OS ソフトウェア 基本ソフトウェア アプリケーションソフトウェア"),
    ("network-scope network-fundamentals", "network", "LAN WAN Wi-Fi Bluetooth イーサネット"),
    ("network-processing", "network", "クライアントサーバシステム クラウドコンピューティング クラウドサービス"),
    ("network-protocols", "network", "プロトコル TCP IP"),
    ("network-encapsulation", "network", "プロトコル TCP IP パケット", "カプセル|ヘッダ|階層"),
    ("network-addressing", "network", "IPアドレス IPv4 IPv6 DHCP"),
    ("network-routing", "network", "パケット パケット交換方式 ルータ 回線交換方式"),
    ("network-dns", "network", "DNS ドメイン名 URL"),
    ("network-ip-dns", "network", "DNS ドメイン名 IPアドレス IPv4 IPv6"),
    ("network-web-mail", "network", "電子メール SMTP POP IMAP メールアドレス WWW HTTP"),
    ("network-http", "network", "HTTP HTTPS Cookie Webブラウザ Webサーバ"),
    ("network-information-systems", "network data_db society_security", "情報システム POSシステム 電子商取引 IoT"),
    ("network-database network-databases", "data_db", "データベース 主キー 正規化 選択・射影・結合"),
    ("network-search", "network digital", "検索エンジン"),
    ("network-emerging", "data_db network", "IoT AI 機械学習 ビッグデータ"),
    ("network-security", "network society_security", "情報セキュリティ マルウェア 不正アクセス アクセス制御 ファイアウォール 認証"),
    ("network-safe-use", "society_security", "フィッシング なりすまし ソーシャルエンジニアリング パスワード"),
    ("network-cryptography", "society_security", "暗号化 公開鍵暗号方式 共通鍵暗号方式 認証局 電子証明書"),
    ("network-signature", "society_security", "デジタル署名 ハッシュ値 電子証明書"),
    ("network-integrity", "society_security digital", "バックアップ 完全性 可用性 パリティビット チェックディジット"),
    ("network-safety", "society_security digital algorithm", "フールプルーフ・フェイルセーフ パリティビット チェックディジット"),
    ("statistics-scales", "data_db", "尺度"),
    ("statistics-data-collection", "data_db", "外れ値・欠損値 一次情報 二次情報 標本調査"),
    ("statistics-investigation", "data_db", "データサイエンス 標本調査"),
    ("statistics-spreadsheet", "data_db algorithm digital", "関数（表計算ソフト） 絶対参照・相対参照"),
    ("statistics-summary", "data_db", "データ 箱ひげ図 外れ値・欠損値", "平均|中央値|四分位|分散|標準偏差|代表値"),
    ("statistics-graphs", "data_db", "グラフ 箱ひげ図"),
    ("statistics-correlation", "data_db", "散布図 相関係数 相関関係 因果関係"),
    ("statistics-regression", "data_db", "回帰分析"),
    ("statistics-public-data", "data_db", "オープンデータ ビッグデータ"),
    ("statistics-modeling programming-simulation", "algorithm", "モデル化 シミュレーション"),
    ("programming-algorithm", "algorithm", "アルゴリズム フローチャート プログラミング", "アルゴリズム|制御構造|フローチャート|反復処理"),
    ("programming-values programming-variables-arrays programming-types", "algorithm", "アルゴリズム プログラム", "変数(?!名)|代入|データ型"),
    ("programming-for programming-loops", "algorithm", "アルゴリズム プログラミング", "繰り返し|反復処理"),
    ("programming-while", "algorithm", "アルゴリズム プログラミング", "前判定|後判定|while"),
    ("programming-data-structures programming-arrays", "algorithm", "配列・リスト", "配列|リスト"),
    ("programming-functions", "algorithm", "プログラム プログラミング", "関数|戻り値|引数|再帰"),
    ("programming-sort-search programming-search-sort", "algorithm", "探索アルゴリズム ソートアルゴリズム"),
]


def build_reader_questions(questions, term_tags):
    # Keep the first valid ID per normalized stem *within* each pool.
    valid = []
    for q in questions:
        stem = re.sub(r"[\s\ufeff]+", "", q.get("stem") or "").replace("，", "、")
        if not stem or not q.get("id") or not q.get("answer_choice_id"):
            continue
        if not any(c.get("choice_id") == q["answer_choice_id"] for c in q.get("choices") or []):
            continue
        valid.append((q["id"], stem, set(q["tags"]), set(q["field_ids"])))

    pools = {}
    for tag in term_tags:
        distinct = {}
        for qid, stem, tags, _ in valid:
            if tag in tags:
                distinct.setdefault(stem, qid)
        if distinct:
            pools[tag] = [list(distinct.values())]

    topics = {}
    for keys, fields, tags, *cue in TOPICS:
        # Partition by topic for sampling. Cover smaller subtopics even when
        # another tag on this page has many more questions.
        groups = {tag: [] for tag in tags.split()}
        allowed = set(fields.split())
        seen = set()
        for qid, stem, labels, field_ids in valid:
            if stem in seen or not allowed.intersection(field_ids):
                continue
            if cue and not re.search(cue[0], stem):
                continue
            for tag in groups:
                if tag in labels:
                    groups[tag].append(qid)
                    seen.add(stem)
                    break
        if seen:
            for key in keys.split():
                topics[key] = [ids for ids in groups.values() if ids]
    return {"term": pools, "topics": topics}
