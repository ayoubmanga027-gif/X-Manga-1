import { ChapterItem, MangaItem } from '../types';
import { AppLanguage } from './I18nContext';

interface MangaTranslation {
  title: string;
  author: string;
  studio: string;
  synopsis: string;
  tags: string[];
}

const MANGA_EN_CATALOG: Record<string, MangaTranslation> = {
  crimson_eclipse: {
    title: 'Crimson Blood Eclipse',
    author: 'Kenji Takahashi',
    studio: 'Black Ink Studio',
    synopsis:
      'In the ruins of a forgotten empire beneath an eclipsed sun, a masked swordsman confronts the Shadow Guardians to uncover the secret of the Eternal Blade threatening to plunge the world into darkness.',
    tags: ['Samurai', 'Combat', 'Dark'],
  },
  phantom_protocol: {
    title: 'Phantom Protocol',
    author: 'Hiroto Sato',
    studio: 'Neo Tokyo Press',
    synopsis:
      'An undercover data courier crosses the suspended bridges of a sleepless metropolis, carrying an encrypted chip containing the deepest secrets of the city’s Supreme Council.',
    tags: ['Cyberpunk', 'Espionage', 'Thriller'],
  },
  abyss_blade: {
    title: 'Shattered Abyss Blade',
    author: 'Ren Yamamoto',
    studio: 'Fantasy Dawn',
    synopsis:
      'A silver-haired warrior wielding a fractured katana forged from the ashes of ancient wars embarks on a relentless journey of vengeance against the seven clan lords.',
    tags: ['Swords', 'Vengeance', 'Magic'],
  },
  silent_academy: {
    title: 'Files of the Silent Academy',
    author: 'Aoi Morita',
    studio: 'Moon House',
    synopsis:
      'A young detective investigates mysterious disappearances inside an isolated gothic academy where speaking a single word after midnight is strictly forbidden.',
    tags: ['Investigation', 'Academy', 'Psychological'],
  },
};

const CHAPTER_EN_TITLES: Record<string, string> = {
  'crimson_eclipse:1': 'The First Eclipse Gate',
  'phantom_protocol:1': 'Midnight Delivery',
  'abyss_blade:1': 'The First Spark',
  'silent_academy:1': 'The Gothic Corridor',
};

const TAG_EN_MAP: Record<string, string> = {
  'ساموراي': 'Samurai',
  'قتال': 'Combat',
  'مظلم': 'Dark',
  'سايبربانك': 'Cyberpunk',
  'تجسس': 'Espionage',
  'إثارة': 'Thriller',
  'سيوف': 'Swords',
  'انتقام': 'Vengeance',
  'سحر': 'Magic',
  'تحقيق': 'Investigation',
  'مدرسة': 'Academy',
  'نفسي': 'Psychological',
  'أكشن': 'Action',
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

const AD_LABEL_EN_MAP: Record<string, string> = {
  'عرض خاص': 'Special Offer',
  'اشترك الآن': 'Subscribe Now',
  'دعم الموقع': 'Support Us',
  'تواصل معنا': 'Contact Us',
  'الزر الأول': 'Link 1',
  'الزر الثاني': 'Link 2',
  'الزر الثالث': 'Link 3',
  'الزر الرابع': 'Link 4',
};

export function translateTag(tag: string, lang: AppLanguage): string {
  if (lang === 'ar') return tag;
  return TAG_EN_MAP[tag.trim()] || tag;
}

export function localizeAdLabel(label: string, lang: AppLanguage): string {
  if (lang === 'ar') return label;
  return AD_LABEL_EN_MAP[label.trim()] || label;
}

export function localizeManga(manga: MangaItem, lang: AppLanguage): MangaItem {
  if (lang === 'ar') return manga;
  const entry = MANGA_EN_CATALOG[manga.id];
  if (!entry) {
    return {
      ...manga,
      tags: (manga.tags || []).map((t) => translateTag(t, lang)),
    };
  }
  return {
    ...manga,
    title: entry.title,
    author: entry.author,
    studio: entry.studio,
    synopsis: entry.synopsis,
    tags: entry.tags,
  };
}

export function localizeChapter(chapter: ChapterItem, lang: AppLanguage): ChapterItem {
  if (lang === 'ar') return chapter;
  const key = `${chapter.mangaId}:${chapter.number}`;
  const translated = CHAPTER_EN_TITLES[key];
  if (!translated) return chapter;
  return {
    ...chapter,
    title: translated,
  };
}
