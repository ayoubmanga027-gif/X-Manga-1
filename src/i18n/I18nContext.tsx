import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

export type AppLanguage = 'ar' | 'en';
export type LanguagePreference = 'auto' | 'ar' | 'en';
export type ReaderTone = 'standard' | 'comfort' | 'contrast';
export type DefaultReadMode = 'vertical' | 'single';
export type LayerScale = 'small' | 'normal' | 'large';

export interface AppPreferences {
  languagePref: LanguagePreference;
  defaultReadMode: DefaultReadMode;
  readerTone: ReaderTone;
  showPageNumbers: boolean;
  compactCards: boolean;
  uiZoom: number;
  readerZoom: number;
  layerScale: LayerScale;
}

export interface IpGeoInfo {
  ip: string;
  countryCode: string;
  countryName: string;
  city: string;
  source: 'ipwho' | 'ipapi' | 'browser-fallback';
}

export interface TranslationDict {
  meta: {
    lang: AppLanguage;
    dir: 'rtl' | 'ltr';
    title: string;
  };
  nav: {
    home: string;
    library: string;
    topRated: string;
    bookmarks: string;
    terms: string;
    admin: string;
    account: string;
    signIn: string;
    signingIn: string;
    menuSettings: string;
    mobileHome: string;
    mobileLibrary: string;
    mobileTopRated: string;
    mobileAccount: string;
  };
  hero: {
    featured: string;
    views: string;
    adminPanel: string;
  };
  catalog: {
    allGenre: string;
    searchPlaceholder: string;
    noResults: string;
    chaptersShort: string;
    viewsShort: string;
    topRatedTitle: string;
    worksCount: string;
    bookmarksTitle: string;
    bookmarksSignInPrompt: string;
    signInNow: string;
    bookmarksEmpty: string;
  };
  account: {
    readerAccount: string;
    notSignedIn: string;
    signInBenefit: string;
    signInGoogle: string;
    savedBookmarks: string;
    appTerms: string;
    openAdmin: string;
    signOut: string;
  };
  actions: {
    like: string;
    love: string;
    fire: string;
    saved: string;
    copied: string;
    chooseReaction: string;
    likeTitle: string;
  };
  ratings: {
    outOfFive: string;
    ratingsCount: string;
    yourRating: string;
    noRatingsYet: string;
    signInToRate: string;
  };
  detail: {
    backToLibrary: string;
    ageGroup: string;
    allAges: string;
    author: string;
    studio: string;
    tags: string;
    chapterLabel: string;
    linkCopied: string;
    availableChapters: string;
    chapterSingle: string;
    noChapters: string;
    pageSingle: string;
    readerComments: string;
    commentSingle: string;
    commentsDisabled: string;
    commentPlaceholderSignedIn: string;
    commentPlaceholderSignedOut: string;
    publish: string;
    publishing: string;
    noComments: string;
    report: string;
    reported: string;
    reportHeader: string;
    reportOptionalNote: string;
    sendReport: string;
    sendingReport: string;
    cancel: string;
    deleteComment: string;
    reportSent: string;
  };
  reader: {
    workDetails: string;
    singlePage: string;
    verticalScroll: string;
    prev: string;
    next: string;
    noPages: string;
    prevPage: string;
    nextPage: string;
    pageLabel: string;
  };
  ads: {
    featuredLinks: string;
    enabledInSite: string;
    disabledNow: string;
  };
  footer: {
    tagline: string;
    terms: string;
  };
  drawer: {
    title: string;
    subtitle: string;
    close: string;
    ipBadgeAuto: string;
    ipBadgeManual: string;
    detectingIp: string;
    unknownLocation: string;
    conditionsTitle: string;
    condition1Title: string;
    condition1Desc: string;
    condition2Title: string;
    condition2Desc: string;
    condition3Title: string;
    condition3Desc: string;
    quickNavTitle: string;
    settingsTitle: string;
    languageSection: string;
    autoIpBtn: string;
    arabicBtn: string;
    englishBtn: string;
    recheckIpBtn: string;
    reloadLocaleBtn: string;
    downloadLocaleBtn: string;
    localeLoadedStatus: string;
    readerSection: string;
    readModeLabel: string;
    verticalModeBtn: string;
    singleModeBtn: string;
    toneLabel: string;
    toneStandard: string;
    toneComfort: string;
    toneContrast: string;
    pageNumbersLabel: string;
    cardDensityLabel: string;
    detailedCardsBtn: string;
    compactCardsBtn: string;
    zoomSectionLabel: string;
    uiZoomLabel: string;
    uiZoomDesc: string;
    readerZoomLabel: string;
    readerZoomDesc: string;
    layerScaleLabel: string;
    layerScaleDesc: string;
    layerSmall: string;
    layerNormal: string;
    layerLarge: string;
    expandDrawer: string;
    collapseDrawer: string;
    zoomInLabel: string;
    zoomOutLabel: string;
    zoomResetBtn: string;
    enabled: string;
    disabled: string;
    systemSection: string;
    resetPrefsBtn: string;
  };
  status: {
    ongoing: string;
    completed: string;
    hiatus: string;
    manga: string;
    manhwa: string;
    manhua: string;
    oneshot: string;
  };
}

const ARABIC_COUNTRIES = new Set([
  'MA', 'DZ', 'TN', 'LY', 'EG', 'SD', 'SA', 'AE', 'QA', 'KW', 'BH', 'OM', 'YE', 'JO', 'LB',
  'SY', 'IQ', 'PS', 'MR', 'SO', 'DJ', 'KM',
]);

const PREFS_STORAGE_KEY = 'xmanga_prefs_v1';
const IP_CACHE_KEY = 'xmanga_ip_geo_v1';

export const UI_ZOOM_MIN = 75;
export const UI_ZOOM_MAX = 135;
export const UI_ZOOM_STEP = 5;
export const READER_ZOOM_MIN = 60;
export const READER_ZOOM_MAX = 200;
export const READER_ZOOM_STEP = 10;

export function clampUiZoom(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 100;
  return Math.min(UI_ZOOM_MAX, Math.max(UI_ZOOM_MIN, Math.round(value / UI_ZOOM_STEP) * UI_ZOOM_STEP));
}

export function clampReaderZoom(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 100;
  return Math.min(
    READER_ZOOM_MAX,
    Math.max(READER_ZOOM_MIN, Math.round(value / READER_ZOOM_STEP) * READER_ZOOM_STEP)
  );
}

const DEFAULT_PREFERENCES: AppPreferences = {
  languagePref: 'auto',
  defaultReadMode: 'vertical',
  readerTone: 'standard',
  showPageNumbers: true,
  compactCards: false,
  uiZoom: 100,
  readerZoom: 100,
  layerScale: 'normal',
};

const FALLBACK_AR: TranslationDict = {
  meta: { lang: 'ar', dir: 'rtl', title: 'X-Manga | منصة المانغا الاحترافية' },
  nav: {
    home: 'الرئيسية',
    library: 'المكتبة',
    topRated: 'أعلى تقييم',
    bookmarks: 'المفضلة',
    terms: 'القوانين والشروط',
    admin: 'لوحة التحكم',
    account: 'حسابي',
    signIn: 'تسجيل الدخول',
    signingIn: 'جاري الدخول...',
    menuSettings: 'القائمة والإعدادات',
    mobileHome: 'منزل',
    mobileLibrary: 'قائمة',
    mobileTopRated: 'أعلى تقييم',
    mobileAccount: 'حساب',
  },
  hero: { featured: 'عمل مميز', views: 'مشاهدة', adminPanel: 'لوحة تحكم المالك' },
  catalog: {
    allGenre: 'الكل',
    searchPlaceholder: 'ابحث عن مانغا، مؤلف، أو وسم...',
    noResults: 'لا توجد نتائج مطابقة لبحثك.',
    chaptersShort: 'فصول',
    viewsShort: 'مشاهدة',
    topRatedTitle: 'أعلى الأعمال تقييماً',
    worksCount: 'عمل',
    bookmarksTitle: 'المفضلة المحفوظة',
    bookmarksSignInPrompt: 'سجّل الدخول بحساب Google لعرض وحفظ أعمال المانغا المفضلة لديك.',
    signInNow: 'تسجيل الدخول الآن',
    bookmarksEmpty: 'لم تقم بحفظ أي مانغا بعد. اضغط على زر الحفظ أسفل أي عمل لإضافته هنا.',
  },
  account: {
    readerAccount: 'حساب القارئ',
    notSignedIn: 'غير مسجل الدخول حالياً',
    signInBenefit: 'سجّل الدخول بحساب Google لحفظ المانغا المفضلة، التفاعل مع الفصول، وتقييم الأعمال من 5 نجوم.',
    signInGoogle: 'تسجيل الدخول بحساب Google',
    savedBookmarks: 'المفضلة المحفوظة',
    appTerms: 'قوانين وشروط التطبيق',
    openAdmin: 'فتح لوحة تحكم المالك',
    signOut: 'تسجيل الخروج',
  },
  actions: {
    like: 'أعجبني',
    love: 'أحببته',
    fire: 'أسطوري',
    saved: 'محفوظ',
    copied: 'تم النسخ',
    chooseReaction: 'اختيار التفاعل',
    likeTitle: 'اضغط للإعجاب أو اضغط مطولاً لاختيار التفاعل',
  },
  ratings: {
    outOfFive: 'من 5 نجوم',
    ratingsCount: 'تقييم',
    yourRating: 'تقييمك',
    noRatingsYet: 'لا توجد تقييمات بعد',
    signInToRate: 'سجّل الدخول بجوجل للتقييم',
  },
  detail: {
    backToLibrary: 'العودة إلى المكتبة',
    ageGroup: 'الفئة',
    allAges: 'للجميع',
    author: 'المؤلف',
    studio: 'الاستوديو',
    tags: 'الوسوم',
    chapterLabel: 'الفصل',
    linkCopied: 'تم نسخ رابط العمل',
    availableChapters: 'الفصول المتاحة',
    chapterSingle: 'فصل',
    noChapters: 'لم يتم نشر فصول لهذه المانغا بعد.',
    pageSingle: 'صفحة',
    readerComments: 'تعليقات القراء',
    commentSingle: 'تعليق',
    commentsDisabled: 'تم إيقاف التعليقات لهذا العمل من لوحة التحكم.',
    commentPlaceholderSignedIn: 'اكتب تعليقك حول هذا العمل...',
    commentPlaceholderSignedOut: 'سجّل الدخول بحساب Google للمشاركة في التعليقات...',
    publish: 'نشر',
    publishing: 'جاري النشر...',
    noComments: 'لا توجد تعليقات حتى الآن. كن أول من يشارك رأيه.',
    report: 'إبلاغ',
    reported: 'تم الإبلاغ',
    reportHeader: 'إرسال بلاغ للإدارة عن هذا التعليق:',
    reportOptionalNote: 'ملاحظة إضافية للمشرف (اختياري)...',
    sendReport: 'إرسال الإبلاغ',
    sendingReport: 'جاري الإرسال...',
    cancel: 'إلغاء',
    deleteComment: 'حذف التعليق',
    reportSent: 'تم إرسال البلاغ بنجاح لإدارة X-Manga لمراجعته.',
  },
  reader: {
    workDetails: 'تفاصيل العمل',
    singlePage: 'صفحة بصفحة',
    verticalScroll: 'تمرير عمودي',
    prev: 'السابق',
    next: 'التالي',
    noPages: 'لا توجد صفحات مرفوعة لهذا الفصل حتى الآن.',
    prevPage: 'الصفحة السابقة',
    nextPage: 'الصفحة التالية',
    pageLabel: 'صفحة',
  },
  ads: { featuredLinks: 'روابط مميزة', enabledInSite: 'مفعّل في الموقع', disabledNow: 'معطّل حالياً' },
  footer: { tagline: 'X-Manga · منصة قراءة المانغا الاحترافية', terms: 'قوانين وشروط التطبيق' },
  drawer: {
    title: 'القائمة والإعدادات',
    subtitle: 'نصف طبقة للتحكم السريع والترجمة التلقائية',
    close: 'إغلاق',
    ipBadgeAuto: 'تلقائي عبر IP',
    ipBadgeManual: 'اختيار يدوي',
    detectingIp: 'جاري قراءة IP...',
    unknownLocation: 'تحديد تلقائي',
    conditionsTitle: 'الشروط الثلاثة للترجمة التلقائية',
    condition1Title: '1. قراءة IP تلقائياً',
    condition1Desc: 'يتم فحص الدولة من عنوان IP تلقائياً: الدول العربية ← العربية، وباقي الدول ← الإنجليزية.',
    condition2Title: '2. تحميل ملف الترجمة تلقائياً',
    condition2Desc: 'يُجلب ملف الترجمة من الخادم تلقائياً فور تحديد اللغة دون إعادة تحميل الصفحة.',
    condition3Title: '3. حفظ التفضيل والاتجاه',
    condition3Desc: 'يُطبّق اتجاه الواجهة (RTL / LTR) فوراً مع إمكانية التبديل اليدوي أو تنزيل الملف.',
    quickNavTitle: 'أزرار التنقل السريع',
    settingsTitle: 'الإعدادات المهمة',
    languageSection: 'اللغة وملف الترجمة',
    autoIpBtn: 'تلقائي (IP)',
    arabicBtn: 'العربية',
    englishBtn: 'English',
    recheckIpBtn: 'فحص IP الآن',
    reloadLocaleBtn: 'تحديث ملف الترجمة',
    downloadLocaleBtn: 'تحميل ملف الترجمة',
    localeLoadedStatus: 'الملف المحمّل',
    readerSection: 'إعدادات القراءة والعرض',
    readModeLabel: 'وضع القراءة الافتراضي',
    verticalModeBtn: 'تمرير عمودي',
    singleModeBtn: 'صفحة بصفحة',
    toneLabel: 'إضاءة وتباين القارئ',
    toneStandard: 'قياسي',
    toneComfort: 'مريح للعين',
    toneContrast: 'تباين عالٍ',
    pageNumbersLabel: 'إظهار رقم الصفحة أثناء القراءة',
    cardDensityLabel: 'كثافة عرض البطاقات',
    detailedCardsBtn: 'مفصّل',
    compactCardsBtn: 'مضغوط',
    zoomSectionLabel: 'تكبير وتصغير طبقات التطبيق',
    uiZoomLabel: 'حجم الواجهة والنصوص',
    uiZoomDesc: 'تكبير أو تصغير جميع الطبقات والقوائم والنصوص والأزرار',
    readerZoomLabel: 'حجم صفحات المانغا',
    readerZoomDesc: 'التحكم في عرض صفحات الفصول أثناء القراءة',
    layerScaleLabel: 'حجم طبقات البطاقات والشبكة',
    layerScaleDesc: 'تصغير لعرض أعمال أكثر أو تكبير لبطاقات أوضح',
    layerSmall: 'مصغّرة',
    layerNormal: 'قياسية',
    layerLarge: 'مكبّرة',
    expandDrawer: 'توسيع اللوحة',
    collapseDrawer: 'تصغير اللوحة',
    zoomInLabel: 'تكبير',
    zoomOutLabel: 'تصغير',
    zoomResetBtn: 'إرجاع 100%',
    enabled: 'مفعّل',
    disabled: 'معطّل',
    systemSection: 'أدوات الحساب والنظام',
    resetPrefsBtn: 'إعادة ضبط الإعدادات',
  },
  status: {
    ongoing: 'مستمرة',
    completed: 'مكتملة',
    hiatus: 'متوقفة',
    manga: 'مانغا',
    manhwa: 'مانهوا',
    manhua: 'مانها',
    oneshot: 'ون شوت',
  },
};

const FALLBACK_EN: TranslationDict = {
  meta: { lang: 'en', dir: 'ltr', title: 'X-Manga | Professional Manga Platform' },
  nav: {
    home: 'Home',
    library: 'Library',
    topRated: 'Top Rated',
    bookmarks: 'Bookmarks',
    terms: 'Terms & Rules',
    admin: 'Admin Panel',
    account: 'Account',
    signIn: 'Sign In',
    signingIn: 'Signing in...',
    menuSettings: 'Menu & Settings',
    mobileHome: 'Home',
    mobileLibrary: 'Library',
    mobileTopRated: 'Top Rated',
    mobileAccount: 'Account',
  },
  hero: { featured: 'Featured Series', views: 'views', adminPanel: 'Owner Dashboard' },
  catalog: {
    allGenre: 'All',
    searchPlaceholder: 'Search manga, author, or tag...',
    noResults: 'No series matched your search.',
    chaptersShort: 'chapters',
    viewsShort: 'views',
    topRatedTitle: 'Top Rated Series',
    worksCount: 'series',
    bookmarksTitle: 'Saved Bookmarks',
    bookmarksSignInPrompt: 'Sign in with Google to view and save your favorite manga series.',
    signInNow: 'Sign In Now',
    bookmarksEmpty: 'You have no saved manga yet. Tap Save below any series to add it here.',
  },
  account: {
    readerAccount: 'Reader Account',
    notSignedIn: 'Not signed in',
    signInBenefit: 'Sign in with Google to save favorites, react to series, and submit real 5-star ratings.',
    signInGoogle: 'Sign In with Google',
    savedBookmarks: 'Saved Bookmarks',
    appTerms: 'App Terms & Rules',
    openAdmin: 'Open Owner Dashboard',
    signOut: 'Sign Out',
  },
  actions: {
    like: 'Like',
    love: 'Love',
    fire: 'Fire',
    saved: 'Saved',
    copied: 'Copied',
    chooseReaction: 'Choose reaction',
    likeTitle: 'Tap to like or press and hold to pick a reaction',
  },
  ratings: {
    outOfFive: 'out of 5 stars',
    ratingsCount: 'ratings',
    yourRating: 'Your rating',
    noRatingsYet: 'No ratings yet',
    signInToRate: 'Sign in with Google to rate',
  },
  detail: {
    backToLibrary: 'Back to Library',
    ageGroup: 'Rating',
    allAges: 'All Ages',
    author: 'Author',
    studio: 'Studio',
    tags: 'Tags',
    chapterLabel: 'Chapter',
    linkCopied: 'Series link copied',
    availableChapters: 'Available Chapters',
    chapterSingle: 'chapters',
    noChapters: 'No chapters have been published for this series yet.',
    pageSingle: 'pages',
    readerComments: 'Reader Comments',
    commentSingle: 'comments',
    commentsDisabled: 'Comments are disabled for this series by the administrator.',
    commentPlaceholderSignedIn: 'Write your comment about this series...',
    commentPlaceholderSignedOut: 'Sign in with Google to join the discussion...',
    publish: 'Post',
    publishing: 'Posting...',
    noComments: 'No comments yet. Be the first to share your thoughts.',
    report: 'Report',
    reported: 'Reported',
    reportHeader: 'Send a moderation report for this comment:',
    reportOptionalNote: 'Additional note for moderator (optional)...',
    sendReport: 'Submit Report',
    sendingReport: 'Sending...',
    cancel: 'Cancel',
    deleteComment: 'Delete comment',
    reportSent: 'Report submitted to X-Manga moderation.',
  },
  reader: {
    workDetails: 'Series Details',
    singlePage: 'Single Page',
    verticalScroll: 'Vertical Scroll',
    prev: 'Prev',
    next: 'Next',
    noPages: 'No pages uploaded for this chapter yet.',
    prevPage: 'Previous Page',
    nextPage: 'Next Page',
    pageLabel: 'Page',
  },
  ads: { featuredLinks: 'Featured Links', enabledInSite: 'Enabled on site', disabledNow: 'Currently disabled' },
  footer: { tagline: 'X-Manga · Professional Manga Reading Platform', terms: 'Terms & Rules' },
  drawer: {
    title: 'Menu & Settings',
    subtitle: 'Half-layer quick controls & automatic IP translation',
    close: 'Close',
    ipBadgeAuto: 'Auto via IP',
    ipBadgeManual: 'Manual Choice',
    detectingIp: 'Reading IP...',
    unknownLocation: 'Auto-detected',
    conditionsTitle: '3 Auto-Translation Rules',
    condition1Title: '1. Automatic IP Detection',
    condition1Desc: 'Reads visitor country via IP: Arabic countries switch to Arabic, all others to English.',
    condition2Title: '2. Auto Translation File Load',
    condition2Desc: 'Automatically fetches the matching JSON locale file without reloading the page.',
    condition3Title: '3. Save Choice & Direction',
    condition3Desc: 'Applies RTL/LTR layout instantly and remembers your manual selection or file export.',
    quickNavTitle: 'Quick Navigation',
    settingsTitle: 'Important Settings',
    languageSection: 'Language & Translation File',
    autoIpBtn: 'Auto (IP)',
    arabicBtn: 'العربية',
    englishBtn: 'English',
    recheckIpBtn: 'Re-check IP',
    reloadLocaleBtn: 'Reload Locale File',
    downloadLocaleBtn: 'Download JSON File',
    localeLoadedStatus: 'Loaded File',
    readerSection: 'Reader & Display Settings',
    readModeLabel: 'Default Reading Mode',
    verticalModeBtn: 'Vertical Scroll',
    singleModeBtn: 'Single Page',
    toneLabel: 'Reader Brightness & Contrast',
    toneStandard: 'Standard',
    toneComfort: 'Eye Comfort',
    toneContrast: 'High Contrast',
    pageNumbersLabel: 'Show page numbers while reading',
    cardDensityLabel: 'Catalog Card Density',
    detailedCardsBtn: 'Detailed',
    compactCardsBtn: 'Compact',
    zoomSectionLabel: 'App Layers Zoom In & Out',
    uiZoomLabel: 'Interface & Text Size',
    uiZoomDesc: 'Scale all app layers, menus, buttons, and text',
    readerZoomLabel: 'Manga Page Zoom',
    readerZoomDesc: 'Control chapter page size while reading',
    layerScaleLabel: 'Card & Grid Layer Size',
    layerScaleDesc: 'Shrink to see more series or enlarge cards',
    layerSmall: 'Smaller',
    layerNormal: 'Normal',
    layerLarge: 'Larger',
    expandDrawer: 'Expand panel',
    collapseDrawer: 'Shrink panel',
    zoomInLabel: 'Zoom in',
    zoomOutLabel: 'Zoom out',
    zoomResetBtn: 'Reset 100%',
    enabled: 'Enabled',
    disabled: 'Disabled',
    systemSection: 'Account & System Tools',
    resetPrefsBtn: 'Reset All Settings',
  },
  status: {
    ongoing: 'Ongoing',
    completed: 'Completed',
    hiatus: 'Hiatus',
    manga: 'Manga',
    manhwa: 'Manhwa',
    manhua: 'Manhua',
    oneshot: 'One-shot',
  },
};

function readStoredPrefs(): AppPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<AppPreferences>;
    return {
      languagePref:
        parsed.languagePref === 'ar' || parsed.languagePref === 'en' || parsed.languagePref === 'auto'
          ? parsed.languagePref
          : 'auto',
      defaultReadMode: parsed.defaultReadMode === 'single' ? 'single' : 'vertical',
      readerTone:
        parsed.readerTone === 'comfort' || parsed.readerTone === 'contrast'
          ? parsed.readerTone
          : 'standard',
      showPageNumbers:
        typeof parsed.showPageNumbers === 'boolean' ? parsed.showPageNumbers : true,
      compactCards: Boolean(parsed.compactCards),
      uiZoom: clampUiZoom(parsed.uiZoom),
      readerZoom: clampReaderZoom(parsed.readerZoom),
      layerScale:
        parsed.layerScale === 'small' || parsed.layerScale === 'large'
          ? parsed.layerScale
          : 'normal',
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

async function fetchIpWithTimeout(url: string, timeoutMs = 3500): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    return data;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

function browserFallbackGeo(): IpGeoInfo {
  const navLang = (navigator.language || 'ar').toLowerCase();
  const isArabicBrowser = navLang.startsWith('ar');
  return {
    ip: 'Auto',
    countryCode: isArabicBrowser ? 'MA' : 'US',
    countryName: isArabicBrowser ? 'المنطقة العربية (المتصفح)' : 'International (Browser)',
    city: '',
    source: 'browser-fallback',
  };
}

export function resolveLangFromCountryCode(countryCode: string): AppLanguage {
  return ARABIC_COUNTRIES.has(countryCode.toUpperCase()) ? 'ar' : 'en';
}

interface I18nContextValue {
  lang: AppLanguage;
  dir: 'rtl' | 'ltr';
  isArabic: boolean;
  t: TranslationDict;
  preferences: AppPreferences;
  updatePreferences: (patch: Partial<AppPreferences>) => void;
  resetPreferences: () => void;
  ipGeo: IpGeoInfo | null;
  ipLoading: boolean;
  refreshIpDetection: () => Promise<AppLanguage>;
  localeFileUrl: string;
  localeStatus: 'loading' | 'loaded' | 'fallback';
  reloadTranslationFile: () => Promise<boolean>;
  downloadTranslationFile: () => void;
  translateGenre: (genre: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

const GENRE_EN_MAP: Record<string, string> = {
  'الكل': 'All',
  'أكشن': 'Action',
  'خيال علمي': 'Sci-Fi',
  'فانتازيا مظلمة': 'Dark Fantasy',
  'فانتازيا': 'Fantasy',
  'غموض': 'Mystery',
  'دراما': 'Drama',
  'مغامرة': 'Adventure',
  'رعب': 'Horror',
  'كوميديا': 'Comedy',
  'رومانسي': 'Romance',
  'تاريخي': 'Historical',
  'رياضي': 'Sports',
};

export function I18nProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<AppPreferences>(() => readStoredPrefs());
  const [ipGeo, setIpGeo] = useState<IpGeoInfo | null>(() => {
    try {
      const cached = sessionStorage.getItem(IP_CACHE_KEY);
      return cached ? (JSON.parse(cached) as IpGeoInfo) : null;
    } catch {
      return null;
    }
  });
  const [ipLoading, setIpLoading] = useState(false);
  const [detectedLang, setDetectedLang] = useState<AppLanguage>(() => {
    if (ipGeo?.countryCode) return resolveLangFromCountryCode(ipGeo.countryCode);
    return (navigator.language || 'ar').toLowerCase().startsWith('ar') ? 'ar' : 'en';
  });

  const lang: AppLanguage =
    preferences.languagePref === 'auto' ? detectedLang : preferences.languagePref;
  const dir: 'rtl' | 'ltr' = lang === 'ar' ? 'rtl' : 'ltr';
  const baseUrl = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
  const localeFileUrl = `${baseUrl}/locales/${lang}.json`;

  const [dicts, setDicts] = useState<Record<AppLanguage, TranslationDict>>({
    ar: FALLBACK_AR,
    en: FALLBACK_EN,
  });
  const [localeStatus, setLocaleStatus] = useState<'loading' | 'loaded' | 'fallback'>('loading');

  const updatePreferences = useCallback((patch: Partial<AppPreferences>) => {
    setPreferences((prev) => {
      const next: AppPreferences = {
        ...prev,
        ...patch,
        uiZoom: patch.uiZoom !== undefined ? clampUiZoom(patch.uiZoom) : prev.uiZoom,
        readerZoom:
          patch.readerZoom !== undefined ? clampReaderZoom(patch.readerZoom) : prev.readerZoom,
      };
      try {
        localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const resetPreferences = useCallback(() => {
    setPreferences(DEFAULT_PREFERENCES);
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(DEFAULT_PREFERENCES));
    } catch {
      // Ignore
    }
  }, []);

  const refreshIpDetection = useCallback(async (): Promise<AppLanguage> => {
    setIpLoading(true);
    let resolvedGeo: IpGeoInfo | null = null;

    const ipwho = await fetchIpWithTimeout('https://ipwho.is/');
    if (ipwho && ipwho.success !== false && typeof ipwho.country_code === 'string') {
      resolvedGeo = {
        ip: typeof ipwho.ip === 'string' ? ipwho.ip : 'Detected',
        countryCode: ipwho.country_code.toUpperCase(),
        countryName: typeof ipwho.country === 'string' ? ipwho.country : ipwho.country_code,
        city: typeof ipwho.city === 'string' ? ipwho.city : '',
        source: 'ipwho',
      };
    } else {
      const ipapi = await fetchIpWithTimeout('https://ipapi.co/json/');
      if (ipapi && typeof ipapi.country_code === 'string') {
        resolvedGeo = {
          ip: typeof ipapi.ip === 'string' ? ipapi.ip : 'Detected',
          countryCode: ipapi.country_code.toUpperCase(),
          countryName: typeof ipapi.country_name === 'string' ? ipapi.country_name : ipapi.country_code,
          city: typeof ipapi.city === 'string' ? ipapi.city : '',
          source: 'ipapi',
        };
      }
    }

    if (!resolvedGeo) {
      resolvedGeo = browserFallbackGeo();
    }

    const nextLang = resolveLangFromCountryCode(resolvedGeo.countryCode);
    setIpGeo(resolvedGeo);
    setDetectedLang(nextLang);
    try {
      sessionStorage.setItem(IP_CACHE_KEY, JSON.stringify(resolvedGeo));
    } catch {
      // Ignore
    }
    setIpLoading(false);
    return nextLang;
  }, []);

  // Condition 1: Read IP automatically on initial load
  useEffect(() => {
    if (ipGeo) {
      setDetectedLang(resolveLangFromCountryCode(ipGeo.countryCode));
      return;
    }
    void refreshIpDetection();
  }, [ipGeo, refreshIpDetection]);

  // Condition 2: Automatically load matching translation JSON file (/locales/ar.json or /locales/en.json)
  const loadLocaleFile = useCallback(async (targetLang: AppLanguage): Promise<boolean> => {
    setLocaleStatus('loading');
    try {
      const baseUrl = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
      const res = await fetch(`${baseUrl}/locales/${targetLang}.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error('Locale fetch failed');
      const parsed = (await res.json()) as Partial<TranslationDict>;
      if (!parsed || !parsed.nav || !parsed.drawer || !parsed.meta) {
        throw new Error('Invalid locale schema');
      }
      const base = targetLang === 'ar' ? FALLBACK_AR : FALLBACK_EN;
      setDicts((prev) => ({
        ...prev,
        [targetLang]: {
          ...base,
          ...parsed,
          meta: { ...base.meta, ...parsed.meta },
          nav: { ...base.nav, ...parsed.nav },
          hero: { ...base.hero, ...parsed.hero },
          catalog: { ...base.catalog, ...parsed.catalog },
          account: { ...base.account, ...parsed.account },
          actions: { ...base.actions, ...parsed.actions },
          ratings: { ...base.ratings, ...parsed.ratings },
          detail: { ...base.detail, ...parsed.detail },
          reader: { ...base.reader, ...parsed.reader },
          ads: { ...base.ads, ...parsed.ads },
          footer: { ...base.footer, ...parsed.footer },
          drawer: { ...base.drawer, ...parsed.drawer },
          status: { ...base.status, ...parsed.status },
        },
      }));
      setLocaleStatus('loaded');
      return true;
    } catch {
      setLocaleStatus('fallback');
      return false;
    }
  }, []);

  useEffect(() => {
    void loadLocaleFile(lang);
  }, [lang, loadLocaleFile]);

  // Condition 3: Apply HTML direction (RTL / LTR), lang attribute, and document title immediately
  const activeDict = dicts[lang];
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    document.title = activeDict.meta.title;
  }, [lang, dir, activeDict.meta.title]);

  // Apply persistent UI zoom cleanly via root font-size so fixed bars & touch coordinates stay accurate
  useEffect(() => {
    document.documentElement.style.fontSize = `${preferences.uiZoom}%`;
  }, [preferences.uiZoom]);

  const reloadTranslationFile = useCallback(() => loadLocaleFile(lang), [lang, loadLocaleFile]);

  const downloadTranslationFile = useCallback(() => {
    const jsonString = JSON.stringify(dicts[lang], null, 2);
    const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = `x-manga-${lang}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }, [dicts, lang]);

  const translateGenre = useCallback(
    (genre: string) => {
      if (lang === 'ar') return genre;
      return GENRE_EN_MAP[genre] || genre;
    },
    [lang]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      dir,
      isArabic: lang === 'ar',
      t: activeDict,
      preferences,
      updatePreferences,
      resetPreferences,
      ipGeo,
      ipLoading,
      refreshIpDetection,
      localeFileUrl,
      localeStatus,
      reloadTranslationFile,
      downloadTranslationFile,
      translateGenre,
    }),
    [
      lang,
      dir,
      activeDict,
      preferences,
      updatePreferences,
      resetPreferences,
      ipGeo,
      ipLoading,
      refreshIpDetection,
      localeFileUrl,
      localeStatus,
      reloadTranslationFile,
      downloadTranslationFile,
      translateGenre,
    ]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used inside I18nProvider');
  }
  return ctx;
}
