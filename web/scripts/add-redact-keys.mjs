// Add the redaction settings translations to every frontend locale.
// New keys must be introduced here (not by hand-editing locale JSON) so that
// `bun run i18n:sync` keeps every locale structurally identical.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const localesDir = join(process.cwd(), 'src', 'i18n', 'locales')
const locales = ['en', 'zh', 'zh-TW', 'fr', 'ru', 'ja', 'vi']

const translations = {
  'Sensitive keyword redaction': {
    zh: '敏感关键词屏蔽',
    'zh-TW': '敏感關鍵詞屏蔽',
    fr: 'Masquage des mots-clés sensibles',
    ru: 'Маскировка конфиденциальных ключевых слов',
    ja: '機密キーワードのマスキング',
    vi: 'Che khuất từ khóa nhạy cảm',
  },
  'Enable keyword redaction': {
    zh: '启用关键词屏蔽',
    'zh-TW': '啟用關鍵詞屏蔽',
    fr: 'Activer le masquage des mots-clés',
    ru: 'Включить маскировку ключевых слов',
    ja: 'キーワードのマスキングを有効にする',
    vi: 'Bật che khuất từ khóa',
  },
  'Replace configured keywords with a mask in error messages and model names. Response content is never modified.':
    {
      zh: '在错误信息和模型名中将配置的关键词替换为屏蔽文本，正文内容不会被修改。',
      'zh-TW': '在錯誤訊息和模型名中將配置的關鍵詞替換為屏蔽文字，正文內容不會被修改。',
      fr: "Remplace les mots-clés configurés par un masque dans les messages d'erreur et les noms de modèles. Le contenu des réponses n'est jamais modifié.",
      ru: 'Заменяет заданные ключевые слова маской в сообщениях об ошибках и именах моделей. Содержимое ответов никогда не изменяется.',
      ja: 'エラーメッセージとモデル名に含まれる設定済みキーワードをマスクします。レスポンス本文は変更されません。',
      vi: 'Thay thế các từ khóa đã cấu hình bằng mặt nạ trong thông báo lỗi và tên mô hình. Nội dung phản hồi không bao giờ bị sửa đổi.',
    },
  'Keywords to redact': {
    zh: '需要屏蔽的关键词',
    'zh-TW': '需要屏蔽的關鍵詞',
    fr: 'Mots-clés à masquer',
    ru: 'Ключевые слова для маскировки',
    ja: 'マスキングするキーワード',
    vi: 'Từ khóa cần che khuất',
  },
  'One keyword per line. Prefix a line with re: to use a regular expression.': {
    zh: '每行一个关键词。行首加 re: 表示使用正则表达式。',
    'zh-TW': '每行一個關鍵詞。行首加 re: 表示使用正規表達式。',
    fr: 'Un mot-clé par ligne. Préfixez une ligne par re: pour utiliser une expression régulière.',
    ru: 'Одно ключевое слово в строке. Добавьте re: в начало строки, чтобы использовать регулярное выражение.',
    ja: '1 行に 1 つのキーワード。行頭に re: を付けると正規表現として扱われます。',
    vi: 'Mỗi dòng một từ khóa. Thêm tiền tố re: để dùng biểu thức chính quy.',
  },
  'Keywords are matched exactly. Use the re: prefix for a regular expression, for example re:upstream-[0-9]+.':
    {
      zh: '关键词按原文精确匹配。使用 re: 前缀表示正则表达式，例如 re:upstream-[0-9]+。',
      'zh-TW': '關鍵詞按原文精確匹配。使用 re: 前綴表示正規表達式，例如 re:upstream-[0-9]+。',
      fr: 'Les mots-clés sont comparés exactement. Utilisez le préfixe re: pour une expression régulière, par exemple re:upstream-[0-9]+.',
      ru: 'Ключевые слова сравниваются буквально. Используйте префикс re: для регулярного выражения, например re:upstream-[0-9]+.',
      ja: 'キーワードは完全一致で判定されます。正規表現には re: を付けてください（例: re:upstream-[0-9]+）。',
      vi: 'Từ khóa được so khớp chính xác. Dùng tiền tố re: cho biểu thức chính quy, ví dụ re:upstream-[0-9]+.',
    },
  'Replacement text': {
    zh: '替换文本',
    'zh-TW': '替換文字',
    fr: 'Texte de remplacement',
    ru: 'Текст замены',
    ja: '置換テキスト',
    vi: 'Văn bản thay thế',
  },
  'Each matched keyword is replaced with this text.': {
    zh: '每个匹配到的关键词都会被替换为此文本。',
    'zh-TW': '每個匹配到的關鍵詞都會被替換為此文。',
    fr: 'Chaque mot-clé correspondant est remplacé par ce texte.',
    ru: 'Каждое найденное ключевое слово заменяется этим текстом.',
    ja: '一致した各キーワードはこのテキストに置き換えられます。',
    vi: 'Mỗi từ khóa khớp sẽ được thay bằng văn bản này.',
  },
  'Redact error messages': {
    zh: '屏蔽错误信息',
    'zh-TW': '屏蔽錯誤訊息',
    fr: "Masquer les messages d'erreur",
    ru: 'Маскировать сообщения об ошибках',
    ja: 'エラーメッセージをマスクする',
    vi: 'Che khuất thông báo lỗi',
  },
  'Apply the keywords to error messages returned to clients and stored in usage logs.':
    {
      zh: '对返回给客户端以及记录在使用日志中的错误信息应用关键词屏蔽。',
      'zh-TW': '對回傳給用戶端以及記錄在使用日誌中的錯誤訊息套用關鍵詞屏蔽。',
      fr: "Applique les mots-clés aux messages d'erreur renvoyés aux clients et enregistrés dans les journaux d'utilisation.",
      ru: 'Применять ключевые слова к сообщениям об ошибках, возвращаемым клиентам и сохраняемым в журналах использования.',
      ja: 'クライアントに返すエラーメッセージと利用ログに記録するエラーメッセージにキーワードを適用します。',
      vi: 'Áp dụng từ khóa cho thông báo lỗi trả về cho máy khách và lưu trong nhật ký sử dụng.',
    },
  'Redact model names': {
    zh: '屏蔽模型名',
    'zh-TW': '屏蔽模型名',
    fr: 'Masquer les noms de modèles',
    ru: 'Маскировать имена моделей',
    ja: 'モデル名をマスクする',
    vi: 'Che khuất tên mô hình',
  },
  'Apply the keywords to model names in responses and in the usage logs of non-admin users.':
    {
      zh: '对响应中的模型名以及非管理员用户的使用日志模型名应用关键词屏蔽。',
      'zh-TW': '對回應中的模型名以及非管理員使用者使用日誌中的模型名套用關鍵詞屏蔽。',
      fr: "Applique les mots-clés aux noms de modèles dans les réponses et dans les journaux d'utilisation des utilisateurs non administrateurs.",
      ru: 'Применять ключевые слова к именам моделей в ответах и в журналах использования пользователей без прав администратора.',
      ja: 'レスポンスのモデル名と、管理者以外のユーザーの利用ログのモデル名にキーワードを適用します。',
      vi: 'Áp dụng từ khóa cho tên mô hình trong phản hồi và trong nhật ký sử dụng của người dùng không phải quản trị viên.',
    },
  'Also redact the channel upstream model name': {
    zh: '同时屏蔽渠道上游模型名',
    'zh-TW': '同時屏蔽渠道上游模型名',
    fr: "Masquer aussi le nom du modèle amont du canal",
    ru: 'Также маскировать имя вышестоящей модели канала',
    ja: 'チャネルの上流モデル名もマスクする',
    vi: 'Đồng thời che khuất tên mô hình thượng nguồn của kênh',
  },
  'Automatically treat the selected channel upstream model name as a keyword, so it never reaches a non-admin client.':
    {
      zh: '自动将所选渠道的上游模型名视为关键词，使其不会出现在非管理员客户端中。',
      'zh-TW': '自動將所選渠道的上游模型名視為關鍵詞，使其不會出現在非管理員用戶端中。',
      fr: "Traite automatiquement le nom du modèle amont du canal sélectionné comme un mot-clé, afin qu'il n'atteigne jamais un client non administrateur.",
      ru: 'Автоматически считать имя вышестоящей модели выбранного канала ключевым словом, чтобы оно никогда не попадало к клиенту без прав администратора.',
      ja: '選択したチャネルの上流モデル名を自動的にキーワードとして扱い、管理者以外のクライアントに渡らないようにします。',
      vi: 'Tự động coi tên mô hình thượng nguồn của kênh đã chọn là từ khóa để nó không bao giờ đến được máy khách không phải quản trị viên.',
    },
  'Keep the requested model name in responses': {
    zh: '响应中只返回请求的模型名',
    'zh-TW': '回應中只回傳請求的模型名',
    fr: 'Conserver le nom du modèle demandé dans les réponses',
    ru: 'Сохранять запрошенное имя модели в ответах',
    ja: 'レスポンスでは要求されたモデル名を返す',
    vi: 'Giữ tên mô hình đã yêu cầu trong phản hồi',
  },
  'Rewrite every model name a response declares to the model the client requested, so channel mappings and provider-specific upstream names never reach the client. This switch applies even when keyword redaction is off.':
    {
      zh: '将响应中出现的所有模型名改写为客户端请求的模型名，使渠道映射与上游特有的模型名不会到达客户端。此开关与关键词屏蔽互不影响。',
      'zh-TW': '將回應中出現的所有模型名改寫為用戶端請求的模型名，使渠道映射與上游特有的模型名不會到達用戶端。此開關與關鍵詞屏蔽互不影響。',
      fr: "Réécrit tous les noms de modèles déclarés dans une réponse par le modèle demandé par le client, afin que les correspondances de canal et les noms propres au fournisseur n'atteignent jamais le client. Ce réglage s'applique même lorsque le masquage des mots-clés est désactivé.",
      ru: 'Переписывает все имена моделей в ответе на имя, запрошенное клиентом, чтобы сопоставления каналов и собственные имена провайдера не попадали к клиенту. Параметр действует и при отключённой маскировке ключевых слов.',
      ja: 'レスポンスで宣言されるすべてのモデル名をクライアントが要求したモデル名に書き換え、チャネルのマッピングやプロバイダー固有の名前がクライアントに届かないようにします。このスイッチはキーワードのマスキングが無効でも適用されます。',
      vi: 'Ghi đè mọi tên mô hình được khai báo trong phản hồi bằng mô hình máy khách đã yêu cầu, để ánh xạ kênh và tên riêng của nhà cung cấp không bao giờ đến được máy khách. Công tắc này vẫn áp dụng khi tắt che khuất từ khóa.',
    },
  'Redaction settings saved': {
    zh: '屏蔽设置已保存',
    'zh-TW': '屏蔽設定已儲存',
    fr: "Paramètres de masquage enregistrés",
    ru: 'Настройки маскировки сохранены',
    ja: 'マスキング設定を保存しました',
    vi: 'Đã lưu cài đặt che khuất',
  },
}

for (const locale of locales) {
  const file = join(localesDir, `${locale}.json`)
  const data = JSON.parse(readFileSync(file, 'utf8'))
  const table = data.translation
  let added = 0
  for (const [key, byLocale] of Object.entries(translations)) {
    if (key in table) continue
    table[key] = locale === 'en' ? key : (byLocale[locale] ?? key)
    added += 1
  }
  if (added > 0) {
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`)
  }
  console.log(`${locale}: +${added} keys (total ${Object.keys(table).length})`)
}
