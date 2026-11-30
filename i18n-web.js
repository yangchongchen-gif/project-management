'use strict';
/* Web-only strings (login gate, dataset picker, Kanban board, web sync states).
   These keys do NOT exist in the desktop i18n table; everything else comes from
   I18N_SUBSET (extracted from the desktop i18n.js — same strings). */
var WEB_I18N = {
  zh: {
    appTitle: '项目管理', webLoginTitle: '项目管理 · Project Management', webLoginHint: '请先用 Google 账号登录才能使用。你的项目数据保存在你自己的 Google Drive 里。',
    webLoginBtn: '用 Google 登录', webNotConfigured: '本站尚未配置 Google 登录（缺少网页版 Client ID），暂时无法使用。',
    webPickTitle: '选择要打开的项目数据', webPickHint: '在你的 Google Drive 里找到以下由本工具创建的数据。打开共享给你的数据，就能和对方共用同一份项目。',
    webPickOwn: '我的数据', webPickShared: '共享给我', webPickOwner: '来自 {name}',
    webPickProjects: '{n} 个项目', webPickOpen: '打开', webCreateNew: '＋ 新建項目管理',
    webCreateNewHint: '在我的 Drive 里新建一份空的项目数据（我就是这份数据的 host，之后可以共享给别人）。',
    webSearching: '正在搜索你的 Google Drive…', webNoDataset: '没有找到现成的数据。可以新建一份：',
    webSwitchDataset: '切换数据', webSignOut: '退出登录', webSignedInAs: '已登录：{email}',
    boardTitle: '项目看板', boardNewProject: '＋ 新建项目', boardImport: '导入 .rack.json',
    boardBacklog: '未开始', boardReady: '准备就绪', boardProgress: '进行中', boardReview: '待复核', boardDoneCol: '已完成',
    boardCardRooms: '{sites} 机房 · {rooms} 房间', boardCardDevices: '{done}/{total} 台已完成',
    boardOpen: '打开 →', boardRestore: '恢复备份', boardEmpty: '这一列还没有项目，把卡片拖过来或新建一个。',
    webSyncLocal: '本地模式（未连接 Drive）', webBackBoard: '← 项目看板',
    webAddSite: '＋ 添加机房', webAddRoom: '＋ 添加房间', webImportExcel: '导入 Excel',
    webExportDevices: '📤 导出设备表', webExtractPorts: '提取端口', webPortQuery: '端口查询',
    webSummary: '總結', webSettle: '結算', webEnterRoom: '进入',
    webSelRacks: '选择机柜', webApply: '应用', webPaper: '纸张',
    webAddRack: '＋ 添加机柜', webAddDevice: '＋ 添加设备', webModifyRack: '修改', webSetsEdit: '并柜设置',
    webDevDetail: '设备详情', webComplete: '完成', webCompleted: '已完成', webDeleteDev: '删除这台设备',
    webEditPorts: '编辑端口', webSearchPortsPh: '搜索端口 / 型号 / 机柜…',
    webExtractTitle: '提取端口', webExtractPickSheet: '选择留存的源数据 Sheet', webExtractRun: '提取',
    webExtractExport: '导出 Excel', webExtractNoSrc: '这个项目还没有留存的源数据（先导入一次 Excel 就会留存）。',
    webWizTitle: '导入 Excel', webWizSheet: '选择 Sheet', webWizHeaderRow: '表头行', webWizMap: '列对应',
    webWizRoomName: '目标房间名', webWizTotalU: '每柜 U 数', webWizTeam: '安装队（可空）',
    webWizStart: '开始导入', webWizDupTitle: '重复 / 占用处理', webWizOverwrite: '覆盖', webWizSkip: '跳过',
    webWizApplyAll: '全部按此处理', webWizUnknownU: '型号「{model}」不知道高度（U），请输入：',
    webDone2: '导入完成：新增 {added}，覆盖 {replaced}，跳过 {skipped}',
    webConfirmDelete: '确定删除「{name}」吗？删除前会自动留一份备份。',
    webLocalMode: '本地开发模式（?local=1）：数据只存浏览器本地。',
    webConflictRollback: '保存会造成新的端口冲突，已回滚：{ep}',
    webRowsPerPage: '每页行数', webPrintLang: '打印语言', webLoading: '加载中…',
    webSetSizeFilter: '并柜大小', webAllSizes: '全部', webRackTableTitle: '修改 · {rack}',
    webSaveTable: '保存整表', webTableRuConflict: 'RU 有重叠，整表不能保存：{msg}',
    webAddPsuRow: '＋ 添加電源端口', webDelPsuRow: '删除这一路', webFeedRackPh: '机柜', webPortPh: '端口',
    webDevSheetMsg: '检测到这是「导出设备表」的回导文件：将按 ID 更新现有设备，新行会添加进来。继续？', webDevDone: '回导完成：更新 {updated}，新增 {added}，跳过 {skipped}', webWizNext: '下一步 →', webPortsSheet: '端口', webLibLoadFail: 'Excel 元件載入失敗，請檢查網絡後再試'
  },
  en: {
    appTitle: 'Project Management', webLoginTitle: 'Project Management', webLoginHint: 'Please sign in with your Google account. Your project data lives in your own Google Drive.',
    webLoginBtn: 'Sign in with Google', webNotConfigured: 'Google sign-in is not configured for this site yet (missing web Client ID).',
    webPickTitle: 'Choose project data to open', webPickHint: 'These datasets were found in your Google Drive. Open a dataset shared with you to work on the same projects together.',
    webPickOwn: 'My data', webPickShared: 'Shared with me', webPickOwner: 'From {name}',
    webPickProjects: '{n} project(s)', webPickOpen: 'Open', webCreateNew: '＋ Create new project data',
    webCreateNewHint: 'Create an empty dataset in my Drive (I become its host and can share it later).',
    webSearching: 'Searching your Google Drive…', webNoDataset: 'No existing dataset found. Create one:',
    webSwitchDataset: 'Switch dataset', webSignOut: 'Sign out', webSignedInAs: 'Signed in: {email}',
    boardTitle: 'Project board', boardNewProject: '＋ New project', boardImport: 'Import .rack.json',
    boardBacklog: 'Backlog', boardReady: 'Ready', boardProgress: 'In progress', boardReview: 'In review', boardDoneCol: 'Done',
    boardCardRooms: '{sites} site(s) · {rooms} room(s)', boardCardDevices: '{done}/{total} devices done',
    boardOpen: 'Open →', boardRestore: 'Restore backup', boardEmpty: 'Nothing here yet — drag a card over or create one.',
    webSyncLocal: 'Local mode (Drive not connected)', webBackBoard: '← Project board',
    webAddSite: '＋ Add site', webAddRoom: '＋ Add room', webImportExcel: 'Import Excel',
    webExportDevices: '📤 Export devices', webExtractPorts: 'Extract ports', webPortQuery: 'Port query',
    webSummary: 'Summary', webSettle: 'Settlement', webEnterRoom: 'Enter',
    webSelRacks: 'Select racks', webApply: 'Apply', webPaper: 'Paper',
    webAddRack: '＋ Add rack', webAddDevice: '＋ Add device', webModifyRack: 'Edit', webSetsEdit: 'Rack sets',
    webDevDetail: 'Device details', webComplete: 'Complete', webCompleted: 'Completed', webDeleteDev: 'Delete this device',
    webEditPorts: 'Edit ports', webSearchPortsPh: 'Search port / model / rack…',
    webExtractTitle: 'Extract ports', webExtractPickSheet: 'Pick a retained source sheet', webExtractRun: 'Extract',
    webExtractExport: 'Export Excel', webExtractNoSrc: 'No retained source data yet (import an Excel file once to retain it).',
    webWizTitle: 'Import Excel', webWizSheet: 'Choose sheet', webWizHeaderRow: 'Header row', webWizMap: 'Column mapping',
    webWizRoomName: 'Target room name', webWizTotalU: 'U per rack', webWizTeam: 'Install team (optional)',
    webWizStart: 'Start import', webWizDupTitle: 'Duplicates / occupied positions', webWizOverwrite: 'Overwrite', webWizSkip: 'Skip',
    webWizApplyAll: 'Apply to all', webWizUnknownU: 'Unknown height (U) for model “{model}”. Enter U:',
    webDone2: 'Import done: added {added}, overwritten {replaced}, skipped {skipped}',
    webConfirmDelete: 'Delete “{name}”? A backup is kept automatically first.',
    webLocalMode: 'Local dev mode (?local=1): data is stored in this browser only.',
    webConflictRollback: 'Saving would create a new port conflict; rolled back: {ep}',
    webRowsPerPage: 'Rows per page', webPrintLang: 'Print language', webLoading: 'Loading…',
    webSetSizeFilter: 'Set size', webAllSizes: 'All', webRackTableTitle: 'Edit · {rack}',
    webSaveTable: 'Save table', webTableRuConflict: 'RU overlap — the table cannot be saved: {msg}',
    webAddPsuRow: '＋ Add power feed', webDelPsuRow: 'Remove this feed', webFeedRackPh: 'Rack', webPortPh: 'Port',
    webDevSheetMsg: 'This looks like an exported device sheet: existing devices will be updated by ID and new rows added. Continue?', webDevDone: 'Device-sheet import done: {updated} updated, {added} added, {skipped} skipped', webWizNext: 'Next →', webPortsSheet: 'Ports', webLibLoadFail: 'Could not load the Excel library. Check your connection and try again.'
  },
  ar: {
    appTitle: 'إدارة المشاريع', webLoginTitle: 'إدارة المشاريع', webLoginHint: 'سجّل الدخول بحساب Google أولاً. بيانات مشاريعك محفوظة في Google Drive الخاص بك.',
    webLoginBtn: 'تسجيل الدخول بـ Google', webNotConfigured: 'تسجيل الدخول بـ Google غير مُعدّ لهذا الموقع بعد (ينقص معرّف عميل الويب).',
    webPickTitle: 'اختر بيانات المشروع لفتحها', webPickHint: 'تم العثور على مجموعات البيانات هذه في Google Drive. افتح مجموعة شاركها معك شخص آخر للعمل على نفس المشاريع.',
    webPickOwn: 'بياناتي', webPickShared: 'مشتركة معي', webPickOwner: 'من {name}',
    webPickProjects: '{n} مشروع', webPickOpen: 'فتح', webCreateNew: '＋ إنشاء بيانات مشروع جديدة',
    webCreateNewHint: 'إنشاء مجموعة فارغة في Drive الخاص بي (أصبح المضيف ويمكنني مشاركتها لاحقاً).',
    webSearching: 'جارٍ البحث في Google Drive…', webNoDataset: 'لم يتم العثور على بيانات. أنشئ واحدة:',
    webSwitchDataset: 'تبديل البيانات', webSignOut: 'تسجيل الخروج', webSignedInAs: 'مسجل: {email}',
    boardTitle: 'لوحة المشاريع', boardNewProject: '＋ مشروع جديد', boardImport: 'استيراد .rack.json',
    boardBacklog: 'لم يبدأ', boardReady: 'جاهز', boardProgress: 'قيد التنفيذ', boardReview: 'قيد المراجعة', boardDoneCol: 'مكتمل',
    boardCardRooms: '{sites} موقع · {rooms} غرفة', boardCardDevices: '{done}/{total} جهاز مكتمل',
    boardOpen: 'فتح ←', boardRestore: 'استعادة نسخة احتياطية', boardEmpty: 'لا شيء هنا بعد — اسحب بطاقة أو أنشئ واحدة.',
    webSyncLocal: 'الوضع المحلي (Drive غير متصل)', webBackBoard: '→ لوحة المشاريع',
    webAddSite: '＋ إضافة موقع', webAddRoom: '＋ إضافة غرفة', webImportExcel: 'استيراد Excel',
    webExportDevices: '📤 تصدير الأجهزة', webExtractPorts: 'استخراج المنافذ', webPortQuery: 'بحث المنافذ',
    webSummary: 'الملخص', webSettle: 'التسوية', webEnterRoom: 'دخول',
    webSelRacks: 'اختيار الخزائن', webApply: 'تطبيق', webPaper: 'الورق',
    webAddRack: '＋ إضافة خزانة', webAddDevice: '＋ إضافة جهاز', webModifyRack: 'تعديل', webSetsEdit: 'مجموعات الخزائن',
    webDevDetail: 'تفاصيل الجهاز', webComplete: 'إكمال', webCompleted: 'مكتمل', webDeleteDev: 'حذف هذا الجهاز',
    webEditPorts: 'تعديل المنافذ', webSearchPortsPh: 'بحث منفذ / طراز / خزانة…',
    webExtractTitle: 'استخراج المنافذ', webExtractPickSheet: 'اختر ورقة مصدر محفوظة', webExtractRun: 'استخراج',
    webExtractExport: 'تصدير Excel', webExtractNoSrc: 'لا توجد بيانات مصدر محفوظة بعد (استورد ملف Excel مرة واحدة لحفظها).',
    webWizTitle: 'استيراد Excel', webWizSheet: 'اختيار الورقة', webWizHeaderRow: 'صف الترويسة', webWizMap: 'مطابقة الأعمدة',
    webWizRoomName: 'اسم الغرفة الهدف', webWizTotalU: 'عدد U لكل خزانة', webWizTeam: 'فريق التركيب (اختياري)',
    webWizStart: 'بدء الاستيراد', webWizDupTitle: 'التكرارات / المواضع المشغولة', webWizOverwrite: 'استبدال', webWizSkip: 'تخطي',
    webWizApplyAll: 'تطبيق على الكل', webWizUnknownU: 'ارتفاع (U) غير معروف للطراز «{model}». أدخل U:',
    webDone2: 'اكتمل الاستيراد: أُضيف {added}، استُبدل {replaced}، تُرك {skipped}',
    webConfirmDelete: 'حذف «{name}»؟ تُحفظ نسخة احتياطية تلقائياً أولاً.',
    webLocalMode: 'وضع التطوير المحلي (?local=1): البيانات في هذا المتصفح فقط.',
    webConflictRollback: 'الحفظ سيخلق تعارض منافذ جديد؛ تم التراجع: {ep}',
    webRowsPerPage: 'صفوف لكل صفحة', webPrintLang: 'لغة الطباعة', webLoading: 'جارٍ التحميل…',
    webSetSizeFilter: 'حجم المجموعة', webAllSizes: 'الكل', webRackTableTitle: 'تعديل · {rack}',
    webSaveTable: 'حفظ الجدول', webTableRuConflict: 'تداخل RU — لا يمكن حفظ الجدول: {msg}',
    webAddPsuRow: '＋ إضافة تغذية طاقة', webDelPsuRow: 'حذف هذه التغذية', webFeedRackPh: 'خزانة', webPortPh: 'منفذ',
    webDevSheetMsg: 'يبدو أن هذا ملف جدول أجهزة مُصدَّر: سيتم تحديث الأجهزة الحالية حسب المعرف وإضافة الصفوف الجديدة. متابعة؟', webDevDone: 'اكتمل الاستيراد: تم تحديث {updated}، وإضافة {added}، وتخطي {skipped}', webWizNext: 'التالي ←', webPortsSheet: 'المنافذ', webLibLoadFail: 'تعذر تحميل مكتبة Excel. تحقق من الاتصال وحاول مرة أخرى.'
  },
  ko: {
    appTitle: '프로젝트 관리', webLoginTitle: '프로젝트 관리', webLoginHint: 'Google 계정으로 먼저 로그인하세요. 프로젝트 데이터는 본인의 Google Drive에 저장됩니다.',
    webLoginBtn: 'Google로 로그인', webNotConfigured: '이 사이트는 아직 Google 로그인이 설정되지 않았습니다 (웹 Client ID 없음).',
    webPickTitle: '열 프로젝트 데이터 선택', webPickHint: 'Google Drive에서 찾은 데이터입니다. 공유받은 데이터를 열면 같은 프로젝트를 함께 사용할 수 있습니다.',
    webPickOwn: '내 데이터', webPickShared: '공유받음', webPickOwner: '{name} 님 제공',
    webPickProjects: '프로젝트 {n}개', webPickOpen: '열기', webCreateNew: '＋ 새 프로젝트 데이터 만들기',
    webCreateNewHint: '내 Drive에 빈 데이터를 새로 만듭니다 (내가 host가 되어 나중에 공유할 수 있습니다).',
    webSearching: 'Google Drive를 검색하는 중…', webNoDataset: '기존 데이터가 없습니다. 새로 만드세요:',
    webSwitchDataset: '데이터 전환', webSignOut: '로그아웃', webSignedInAs: '로그인: {email}',
    boardTitle: '프로젝트 보드', boardNewProject: '＋ 새 프로젝트', boardImport: '.rack.json 가져오기',
    boardBacklog: '시작 전', boardReady: '준비 완료', boardProgress: '진행 중', boardReview: '검토 대기', boardDoneCol: '완료',
    boardCardRooms: '사이트 {sites} · 방 {rooms}', boardCardDevices: '{done}/{total}대 완료',
    boardOpen: '열기 →', boardRestore: '백업 복원', boardEmpty: '아직 비어 있습니다 — 카드를 끌어오거나 새로 만드세요.',
    webSyncLocal: '로컬 모드 (Drive 미연결)', webBackBoard: '← 프로젝트 보드',
    webAddSite: '＋ 사이트 추가', webAddRoom: '＋ 방 추가', webImportExcel: 'Excel 가져오기',
    webExportDevices: '📤 장치 표보내기', webExtractPorts: '포트 추출', webPortQuery: '포트 조회',
    webSummary: '요약', webSettle: '정산', webEnterRoom: '입장',
    webSelRacks: '랙 선택', webApply: '적용', webPaper: '용지',
    webAddRack: '＋ 랙 추가', webAddDevice: '＋ 장치 추가', webModifyRack: '수정', webSetsEdit: '랙 세트',
    webDevDetail: '장치 상세', webComplete: '완료', webCompleted: '완료됨', webDeleteDev: '이 장치 삭제',
    webEditPorts: '포트 편집', webSearchPortsPh: '포트 / 모델 / 랙 검색…',
    webExtractTitle: '포트 추출', webExtractPickSheet: '보존된 원본 시트 선택', webExtractRun: '추출',
    webExtractExport: 'Excel 내보내기', webExtractNoSrc: '보존된 원본 데이터가 없습니다 (Excel을 한 번 가져오면 보존됩니다).',
    webWizTitle: 'Excel 가져오기', webWizSheet: '시트 선택', webWizHeaderRow: '헤더 행', webWizMap: '열 매핑',
    webWizRoomName: '대상 방 이름', webWizTotalU: '랙당 U 수', webWizTeam: '설치 팀 (선택)',
    webWizStart: '가져오기 시작', webWizDupTitle: '중복 / 점유 처리', webWizOverwrite: '덮어쓰기', webWizSkip: '건너뛰기',
    webWizApplyAll: '모두 적용', webWizUnknownU: '모델 「{model}」의 높이(U)를 모릅니다. U 입력:',
    webDone2: '가져오기 완료: 추가 {added}, 덮어씀 {replaced}, 건너뜀 {skipped}',
    webConfirmDelete: '「{name}」을(를) 삭제할까요? 삭제 전에 백업이 자동 저장됩니다.',
    webLocalMode: '로컬 개발 모드 (?local=1): 데이터는 이 브라우저에만 저장됩니다.',
    webConflictRollback: '저장하면 새 포트 충돌이 생겨 롤백했습니다: {ep}',
    webRowsPerPage: '페이지당 행 수', webPrintLang: '인쇄 언어', webLoading: '로딩 중…',
    webSetSizeFilter: '세트 크기', webAllSizes: '전체', webRackTableTitle: '수정 · {rack}',
    webSaveTable: '표 저장', webTableRuConflict: 'RU 겹침 — 표를 저장할 수 없습니다: {msg}',
    webAddPsuRow: '＋ 전원 포트 추가', webDelPsuRow: '이 피드 삭제', webFeedRackPh: '랙', webPortPh: '포트',
    webDevSheetMsg: '내보낸 장치 표 파일로 보입니다. 기존 장치는 ID로 업데이트되고 새 행은 추가됩니다. 계속할까요?', webDevDone: '가져오기 완료: 업데이트 {updated}, 추가 {added}, 건너뜀 {skipped}', webWizNext: '다음 →', webPortsSheet: '포트', webLibLoadFail: 'Excel 라이브러리를 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.'
  },
  ja: {
    appTitle: 'プロジェクト管理', webLoginTitle: 'プロジェクト管理', webLoginHint: 'まず Google アカウントでログインしてください。プロジェクトデータはあなたの Google Drive に保存されます。',
    webLoginBtn: 'Google でログイン', webNotConfigured: 'このサイトは Google ログインが未設定です（ウェブ用 Client ID がありません）。',
    webPickTitle: '開くプロジェクトデータを選択', webPickHint: 'Google Drive で見つかったデータです。共有されたデータを開くと、同じプロジェクトを共同で使えます。',
    webPickOwn: '自分のデータ', webPickShared: '共有されたデータ', webPickOwner: '{name} から',
    webPickProjects: 'プロジェクト {n} 件', webPickOpen: '開く', webCreateNew: '＋ 新しいプロジェクトデータを作成',
    webCreateNewHint: '自分の Drive に空のデータを新規作成します（自分が host になり、後で共有できます）。',
    webSearching: 'Google Drive を検索中…', webNoDataset: '既存のデータが見つかりません。新規作成してください:',
    webSwitchDataset: 'データを切替', webSignOut: 'ログアウト', webSignedInAs: 'ログイン中: {email}',
    boardTitle: 'プロジェクトボード', boardNewProject: '＋ 新規プロジェクト', boardImport: '.rack.json を読込',
    boardBacklog: '未開始', boardReady: '準備完了', boardProgress: '進行中', boardReview: '確認待ち', boardDoneCol: '完了',
    boardCardRooms: 'サイト {sites} ・ ルーム {rooms}', boardCardDevices: '{done}/{total} 台完了',
    boardOpen: '開く →', boardRestore: 'バックアップを復元', boardEmpty: 'まだ何もありません — カードをドラッグするか新規作成してください。',
    webSyncLocal: 'ローカルモード（Drive 未接続）', webBackBoard: '← プロジェクトボード',
    webAddSite: '＋ サイト追加', webAddRoom: '＋ ルーム追加', webImportExcel: 'Excel 読込',
    webExportDevices: '📤 デバイス表を書出', webExtractPorts: 'ポート抽出', webPortQuery: 'ポート検索',
    webSummary: '集計', webSettle: '精算', webEnterRoom: '入る',
    webSelRacks: 'ラック選択', webApply: '適用', webPaper: '用紙',
    webAddRack: '＋ ラック追加', webAddDevice: '＋ デバイス追加', webModifyRack: '編集', webSetsEdit: 'ラックセット',
    webDevDetail: 'デバイス詳細', webComplete: '完了', webCompleted: '完了済み', webDeleteDev: 'このデバイスを削除',
    webEditPorts: 'ポート編集', webSearchPortsPh: 'ポート / 型番 / ラックを検索…',
    webExtractTitle: 'ポート抽出', webExtractPickSheet: '保持されたソースシートを選択', webExtractRun: '抽出',
    webExtractExport: 'Excel 書出', webExtractNoSrc: '保持されたソースデータがまだありません（Excel を一度読み込むと保持されます）。',
    webWizTitle: 'Excel 読込', webWizSheet: 'シート選択', webWizHeaderRow: 'ヘッダー行', webWizMap: '列の対応',
    webWizRoomName: '対象ルーム名', webWizTotalU: 'ラックあたり U 数', webWizTeam: '施工チーム（任意）',
    webWizStart: '読込開始', webWizDupTitle: '重複 / 占有の処理', webWizOverwrite: '上書き', webWizSkip: 'スキップ',
    webWizApplyAll: 'すべてに適用', webWizUnknownU: '型番「{model}」の高さ（U）が不明です。U を入力:',
    webDone2: '読込完了: 追加 {added}、上書き {replaced}、スキップ {skipped}',
    webConfirmDelete: '「{name}」を削除しますか？削除前にバックアップが自動保存されます。',
    webLocalMode: 'ローカル開発モード (?local=1): データはこのブラウザにのみ保存されます。',
    webConflictRollback: '保存すると新しいポート競合が発生するため、ロールバックしました: {ep}',
    webRowsPerPage: '1ページ行数', webPrintLang: '印刷言語', webLoading: '読み込み中…',
    webSetSizeFilter: 'セット数', webAllSizes: 'すべて', webRackTableTitle: '編集 · {rack}',
    webSaveTable: '表を保存', webTableRuConflict: 'RU が重なっています — 表を保存できません: {msg}',
    webAddPsuRow: '＋ 電源ポート追加', webDelPsuRow: 'このフィードを削除', webFeedRackPh: 'ラック', webPortPh: 'ポート',
    webDevSheetMsg: 'これはエクスポートしたデバイス表のようです。既存のデバイスはIDで更新され、新しい行は追加されます。続行しますか？', webDevDone: 'インポート完了：更新 {updated}、追加 {added}、スキップ {skipped}', webWizNext: '次へ →', webPortsSheet: 'ポート', webLibLoadFail: 'Excelライブラリを読み込めませんでした。接続を確認して再試行してください。'
  },
  es: {
    appTitle: 'Gestión de proyectos', webLoginTitle: 'Gestión de proyectos', webLoginHint: 'Inicia sesión con tu cuenta de Google. Tus datos se guardan en tu propio Google Drive.',
    webLoginBtn: 'Iniciar sesión con Google', webNotConfigured: 'El inicio de sesión de Google aún no está configurado (falta el Client ID web).',
    webPickTitle: 'Elige los datos de proyecto', webPickHint: 'Estos conjuntos se encontraron en tu Google Drive. Abre uno compartido contigo para trabajar en los mismos proyectos.',
    webPickOwn: 'Mis datos', webPickShared: 'Compartido conmigo', webPickOwner: 'De {name}',
    webPickProjects: '{n} proyecto(s)', webPickOpen: 'Abrir', webCreateNew: '＋ Crear datos de proyecto nuevos',
    webCreateNewHint: 'Crea un conjunto vacío en mi Drive (yo seré el host y podré compartirlo).',
    webSearching: 'Buscando en tu Google Drive…', webNoDataset: 'No se encontraron datos. Crea uno:',
    webSwitchDataset: 'Cambiar datos', webSignOut: 'Cerrar sesión', webSignedInAs: 'Sesión: {email}',
    boardTitle: 'Tablero de proyectos', boardNewProject: '＋ Nuevo proyecto', boardImport: 'Importar .rack.json',
    boardBacklog: 'Sin empezar', boardReady: 'Listo', boardProgress: 'En curso', boardReview: 'En revisión', boardDoneCol: 'Terminado',
    boardCardRooms: '{sites} sitio(s) · {rooms} sala(s)', boardCardDevices: '{done}/{total} dispositivos listos',
    boardOpen: 'Abrir →', boardRestore: 'Restaurar copia', boardEmpty: 'Nada aquí — arrastra una tarjeta o crea una.',
    webSyncLocal: 'Modo local (Drive no conectado)', webBackBoard: '← Tablero de proyectos',
    webAddSite: '＋ Añadir sitio', webAddRoom: '＋ Añadir sala', webImportExcel: 'Importar Excel',
    webExportDevices: '📤 Exportar dispositivos', webExtractPorts: 'Extraer puertos', webPortQuery: 'Consulta de puertos',
    webSummary: 'Resumen', webSettle: 'Liquidación', webEnterRoom: 'Entrar',
    webSelRacks: 'Seleccionar racks', webApply: 'Aplicar', webPaper: 'Papel',
    webAddRack: '＋ Añadir rack', webAddDevice: '＋ Añadir dispositivo', webModifyRack: 'Editar', webSetsEdit: 'Conjuntos',
    webDevDetail: 'Detalle del dispositivo', webComplete: 'Completar', webCompleted: 'Completado', webDeleteDev: 'Eliminar este dispositivo',
    webEditPorts: 'Editar puertos', webSearchPortsPh: 'Buscar puerto / modelo / rack…',
    webExtractTitle: 'Extraer puertos', webExtractPickSheet: 'Elige una hoja de origen guardada', webExtractRun: 'Extraer',
    webExtractExport: 'Exportar Excel', webExtractNoSrc: 'Aún no hay datos de origen guardados (importa un Excel una vez para guardarlos).',
    webWizTitle: 'Importar Excel', webWizSheet: 'Elegir hoja', webWizHeaderRow: 'Fila de encabezado', webWizMap: 'Correspondencia de columnas',
    webWizRoomName: 'Nombre de la sala destino', webWizTotalU: 'U por rack', webWizTeam: 'Equipo (opcional)',
    webWizStart: 'Iniciar importación', webWizDupTitle: 'Duplicados / posiciones ocupadas', webWizOverwrite: 'Sobrescribir', webWizSkip: 'Omitir',
    webWizApplyAll: 'Aplicar a todo', webWizUnknownU: 'Altura (U) desconocida para el modelo «{model}». Introduce U:',
    webDone2: 'Importación lista: añadidos {added}, sobrescritos {replaced}, omitidos {skipped}',
    webConfirmDelete: '¿Eliminar «{name}»? Antes se guarda una copia automáticamente.',
    webLocalMode: 'Modo de desarrollo local (?local=1): los datos solo están en este navegador.',
    webConflictRollback: 'Guardar crearía un nuevo conflicto de puertos; revertido: {ep}',
    webRowsPerPage: 'Filas por página', webPrintLang: 'Idioma de impresión', webLoading: 'Cargando…',
    webSetSizeFilter: 'Tamaño del conjunto', webAllSizes: 'Todos', webRackTableTitle: 'Editar · {rack}',
    webSaveTable: 'Guardar tabla', webTableRuConflict: 'Solape de RU — no se puede guardar la tabla: {msg}',
    webAddPsuRow: '＋ Añadir puerto de energía', webDelPsuRow: 'Quitar esta línea', webFeedRackPh: 'Rack', webPortPh: 'Puerto',
    webDevSheetMsg: 'Parece una hoja de dispositivos exportada: los dispositivos existentes se actualizarán por ID y se añadirán las filas nuevas. ¿Continuar?', webDevDone: 'Importación terminada: {updated} actualizados, {added} añadidos, {skipped} omitidos', webWizNext: 'Siguiente →', webPortsSheet: 'Puertos', webLibLoadFail: 'No se pudo cargar la biblioteca de Excel. Revisa la conexión e inténtalo de nuevo.'
  }
};

/* ---- language machinery (same semantics as desktop i18n.js) ---- */
var I18N = {};
(function () {
  var langs = ['zh', 'en', 'ar', 'ko', 'ja', 'es'];
  langs.forEach(function (l) {
    I18N[l] = {};
    var sub = (typeof I18N_SUBSET !== 'undefined' && I18N_SUBSET[l]) || {};
    Object.keys(sub).forEach(function (k) { I18N[l][k] = sub[k]; });
    var web = WEB_I18N[l] || {};
    Object.keys(web).forEach(function (k) { I18N[l][k] = web[k]; });
  });
})();
var I18N_LANG_KEY = 'labelTool.lang';
var uiLang = 'zh';
try {
  var savedLang = localStorage.getItem(I18N_LANG_KEY);
  if (savedLang && I18N[savedLang]) uiLang = savedLang;
} catch (e) { /* ignore */ }
function t(key, params) {
  var dict = I18N[uiLang] || I18N.zh;
  var s = dict[key];
  if (s == null) s = I18N.zh[key];
  if (s == null) return key;
  if (params) Object.keys(params).forEach(function (k) { s = s.split('{' + k + '}').join(String(params[k])); });
  return s;
}
function setLang(lang, rerender) {
  if (!I18N[lang]) return;
  uiLang = lang;
  try { localStorage.setItem(I18N_LANG_KEY, lang); } catch (e) { /* ignore */ }
  document.documentElement.lang = uiLang === 'zh' ? 'zh-CN' : uiLang;
  document.documentElement.dir = uiLang === 'ar' ? 'rtl' : 'ltr';
  document.title = t('appTitle');
  if (typeof rerender === 'function') rerender();
}
