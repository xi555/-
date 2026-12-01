export interface QuranSurah {
  number: number;
  nameAr: string;
  nameEn: string;
  ayahCount: number;
  juzStart: number;
  juzEnd: number;
  revelationType: 'مكية' | 'مدنية';
}

export const TOTAL_QURAN_AYAHS = 6236;

export const QURAN_SURAHS: QuranSurah[] = [
  { number: 1, nameAr: 'الفاتحة', nameEn: 'Al-Fatihah', ayahCount: 7, juzStart: 1, juzEnd: 1, revelationType: 'مكية' },
  { number: 2, nameAr: 'البقرة', nameEn: 'Al-Baqarah', ayahCount: 286, juzStart: 1, juzEnd: 3, revelationType: 'مدنية' },
  { number: 3, nameAr: 'آل عمران', nameEn: 'Ali Imran', ayahCount: 200, juzStart: 3, juzEnd: 4, revelationType: 'مدنية' },
  { number: 4, nameAr: 'النساء', nameEn: 'An-Nisa', ayahCount: 176, juzStart: 4, juzEnd: 6, revelationType: 'مدنية' },
  { number: 5, nameAr: 'المائدة', nameEn: 'Al-Maidah', ayahCount: 120, juzStart: 6, juzEnd: 7, revelationType: 'مدنية' },
  { number: 6, nameAr: 'الأنعام', nameEn: 'Al-Anam', ayahCount: 165, juzStart: 7, juzEnd: 8, revelationType: 'مكية' },
  { number: 7, nameAr: 'الأعراف', nameEn: 'Al-Araf', ayahCount: 206, juzStart: 8, juzEnd: 9, revelationType: 'مكية' },
  { number: 8, nameAr: 'الأنفال', nameEn: 'Al-Anfal', ayahCount: 75, juzStart: 9, juzEnd: 10, revelationType: 'مدنية' },
  { number: 9, nameAr: 'التوبة', nameEn: 'At-Tawbah', ayahCount: 129, juzStart: 10, juzEnd: 11, revelationType: 'مدنية' },
  { number: 10, nameAr: 'يونس', nameEn: 'Yunus', ayahCount: 109, juzStart: 11, juzEnd: 11, revelationType: 'مكية' },
  { number: 11, nameAr: 'هود', nameEn: 'Hud', ayahCount: 123, juzStart: 11, juzEnd: 12, revelationType: 'مكية' },
  { number: 12, nameAr: 'يوسف', nameEn: 'Yusuf', ayahCount: 111, juzStart: 12, juzEnd: 13, revelationType: 'مكية' },
  { number: 13, nameAr: 'الرعد', nameEn: 'Ar-Rad', ayahCount: 43, juzStart: 13, juzEnd: 13, revelationType: 'مدنية' },
  { number: 14, nameAr: 'إبراهيم', nameEn: 'Ibrahim', ayahCount: 52, juzStart: 13, juzEnd: 13, revelationType: 'مكية' },
  { number: 15, nameAr: 'الحجر', nameEn: 'Al-Hijr', ayahCount: 99, juzStart: 14, juzEnd: 14, revelationType: 'مكية' },
  { number: 16, nameAr: 'النحل', nameEn: 'An-Nahl', ayahCount: 128, juzStart: 14, juzEnd: 14, revelationType: 'مكية' },
  { number: 17, nameAr: 'الإسراء', nameEn: 'Al-Isra', ayahCount: 111, juzStart: 15, juzEnd: 15, revelationType: 'مكية' },
  { number: 18, nameAr: 'الكهف', nameEn: 'Al-Kahf', ayahCount: 110, juzStart: 15, juzEnd: 16, revelationType: 'مكية' },
  { number: 19, nameAr: 'مريم', nameEn: 'Maryam', ayahCount: 98, juzStart: 16, juzEnd: 16, revelationType: 'مكية' },
  { number: 20, nameAr: 'طه', nameEn: 'Taha', ayahCount: 135, juzStart: 16, juzEnd: 16, revelationType: 'مكية' },
  { number: 21, nameAr: 'الأنبياء', nameEn: 'Al-Anbya', ayahCount: 112, juzStart: 17, juzEnd: 17, revelationType: 'مكية' },
  { number: 22, nameAr: 'الحج', nameEn: 'Al-Hajj', ayahCount: 78, juzStart: 17, juzEnd: 17, revelationType: 'مدنية' },
  { number: 23, nameAr: 'المؤمنون', nameEn: 'Al-Muminun', ayahCount: 118, juzStart: 18, juzEnd: 18, revelationType: 'مكية' },
  { number: 24, nameAr: 'النور', nameEn: 'An-Nur', ayahCount: 64, juzStart: 18, juzEnd: 18, revelationType: 'مدنية' },
  { number: 25, nameAr: 'الفرقان', nameEn: 'Al-Furqan', ayahCount: 77, juzStart: 18, juzEnd: 19, revelationType: 'مكية' },
  { number: 26, nameAr: 'الشعراء', nameEn: 'Ash-Shuara', ayahCount: 227, juzStart: 19, juzEnd: 19, revelationType: 'مكية' },
  { number: 27, nameAr: 'النمل', nameEn: 'An-Naml', ayahCount: 93, juzStart: 19, juzEnd: 20, revelationType: 'مكية' },
  { number: 28, nameAr: 'القصص', nameEn: 'Al-Qasas', ayahCount: 88, juzStart: 20, juzEnd: 20, revelationType: 'مكية' },
  { number: 29, nameAr: 'العنكبوت', nameEn: 'Al-Ankabut', ayahCount: 69, juzStart: 20, juzEnd: 21, revelationType: 'مكية' },
  { number: 30, nameAr: 'الروم', nameEn: 'Ar-Rum', ayahCount: 60, juzStart: 21, juzEnd: 21, revelationType: 'مكية' },
  { number: 31, nameAr: 'لقمان', nameEn: 'Luqman', ayahCount: 34, juzStart: 21, juzEnd: 21, revelationType: 'مكية' },
  { number: 32, nameAr: 'السجدة', nameEn: 'As-Sajdah', ayahCount: 30, juzStart: 21, juzEnd: 21, revelationType: 'مكية' },
  { number: 33, nameAr: 'الأحزاب', nameEn: 'Al-Ahzab', ayahCount: 73, juzStart: 21, juzEnd: 22, revelationType: 'مدنية' },
  { number: 34, nameAr: 'سبأ', nameEn: 'Saba', ayahCount: 54, juzStart: 22, juzEnd: 22, revelationType: 'مكية' },
  { number: 35, nameAr: 'فاطر', nameEn: 'Fatir', ayahCount: 45, juzStart: 22, juzEnd: 22, revelationType: 'مكية' },
  { number: 36, nameAr: 'يس', nameEn: 'Ya-Sin', ayahCount: 83, juzStart: 22, juzEnd: 23, revelationType: 'مكية' },
  { number: 37, nameAr: 'الصافات', nameEn: 'As-Saffat', ayahCount: 182, juzStart: 23, juzEnd: 23, revelationType: 'مكية' },
  { number: 38, nameAr: 'ص', nameEn: 'Sad', ayahCount: 88, juzStart: 23, juzEnd: 23, revelationType: 'مكية' },
  { number: 39, nameAr: 'الزمر', nameEn: 'Az-Zumar', ayahCount: 75, juzStart: 23, juzEnd: 24, revelationType: 'مكية' },
  { number: 40, nameAr: 'غافر', nameEn: 'Ghafir', ayahCount: 85, juzStart: 24, juzEnd: 24, revelationType: 'مكية' },
  { number: 41, nameAr: 'فصلت', nameEn: 'Fussilat', ayahCount: 54, juzStart: 24, juzEnd: 25, revelationType: 'مكية' },
  { number: 42, nameAr: 'الشورى', nameEn: 'Ash-Shuraa', ayahCount: 53, juzStart: 25, juzEnd: 25, revelationType: 'مكية' },
  { number: 43, nameAr: 'الزخرف', nameEn: 'Az-Zukhruf', ayahCount: 89, juzStart: 25, juzEnd: 25, revelationType: 'مكية' },
  { number: 44, nameAr: 'الدخان', nameEn: 'Ad-Dukhan', ayahCount: 59, juzStart: 25, juzEnd: 25, revelationType: 'مكية' },
  { number: 45, nameAr: 'الجاثية', nameEn: 'Al-Jathiyah', ayahCount: 37, juzStart: 25, juzEnd: 25, revelationType: 'مكية' },
  { number: 46, nameAr: 'الأحقاف', nameEn: 'Al-Ahqaf', ayahCount: 35, juzStart: 26, juzEnd: 26, revelationType: 'مكية' },
  { number: 47, nameAr: 'محمد', nameEn: 'Muhammad', ayahCount: 38, juzStart: 26, juzEnd: 26, revelationType: 'مدنية' },
  { number: 48, nameAr: 'الفتح', nameEn: 'Al-Fath', ayahCount: 29, juzStart: 26, juzEnd: 26, revelationType: 'مدنية' },
  { number: 49, nameAr: 'الحجرات', nameEn: 'Al-Hujurat', ayahCount: 18, juzStart: 26, juzEnd: 26, revelationType: 'مدنية' },
  { number: 50, nameAr: 'ق', nameEn: 'Qaf', ayahCount: 45, juzStart: 26, juzEnd: 26, revelationType: 'مكية' },
  { number: 51, nameAr: 'الذاريات', nameEn: 'Adh-Dhariyat', ayahCount: 60, juzStart: 26, juzEnd: 27, revelationType: 'مكية' },
  { number: 52, nameAr: 'الطور', nameEn: 'At-Tur', ayahCount: 49, juzStart: 27, juzEnd: 27, revelationType: 'مكية' },
  { number: 53, nameAr: 'النجم', nameEn: 'An-Najm', ayahCount: 62, juzStart: 27, juzEnd: 27, revelationType: 'مكية' },
  { number: 54, nameAr: 'القمر', nameEn: 'Al-Qamar', ayahCount: 55, juzStart: 27, juzEnd: 27, revelationType: 'مكية' },
  { number: 55, nameAr: 'الرحمن', nameEn: 'Ar-Rahman', ayahCount: 78, juzStart: 27, juzEnd: 27, revelationType: 'مدنية' },
  { number: 56, nameAr: 'الواقعة', nameEn: 'Al-Waqiah', ayahCount: 96, juzStart: 27, juzEnd: 27, revelationType: 'مكية' },
  { number: 57, nameAr: 'الحديد', nameEn: 'Al-Hadid', ayahCount: 29, juzStart: 27, juzEnd: 27, revelationType: 'مدنية' },
  { number: 58, nameAr: 'المجادلة', nameEn: 'Al-Mujadila', ayahCount: 22, juzStart: 28, juzEnd: 28, revelationType: 'مدنية' },
  { number: 59, nameAr: 'الحشر', nameEn: 'Al-Hashr', ayahCount: 24, juzStart: 28, juzEnd: 28, revelationType: 'مدنية' },
  { number: 60, nameAr: 'الممتحنة', nameEn: 'Al-Mumtahanah', ayahCount: 13, juzStart: 28, juzEnd: 28, revelationType: 'مدنية' },
  { number: 61, nameAr: 'الصف', nameEn: 'As-Saf', ayahCount: 14, juzStart: 28, juzEnd: 28, revelationType: 'مدنية' },
  { number: 62, nameAr: 'الجمعة', nameEn: 'Al-Jumuah', ayahCount: 11, juzStart: 28, juzEnd: 28, revelationType: 'مدنية' },
  { number: 63, nameAr: 'المنافقون', nameEn: 'Al-Munafiqun', ayahCount: 11, juzStart: 28, juzEnd: 28, revelationType: 'مدنية' },
  { number: 64, nameAr: 'التغابن', nameEn: 'At-Taghabun', ayahCount: 18, juzStart: 28, juzEnd: 28, revelationType: 'مدنية' },
  { number: 65, nameAr: 'الطلاق', nameEn: 'At-Talaq', ayahCount: 12, juzStart: 28, juzEnd: 28, revelationType: 'مدنية' },
  { number: 66, nameAr: 'التحريم', nameEn: 'At-Tahrim', ayahCount: 12, juzStart: 28, juzEnd: 28, revelationType: 'مدنية' },
  { number: 67, nameAr: 'الملك', nameEn: 'Al-Mulk', ayahCount: 30, juzStart: 29, juzEnd: 29, revelationType: 'مكية' },
  { number: 68, nameAr: 'القلم', nameEn: 'Al-Qalam', ayahCount: 52, juzStart: 29, juzEnd: 29, revelationType: 'مكية' },
  { number: 69, nameAr: 'الحاقة', nameEn: 'Al-Haqqah', ayahCount: 52, juzStart: 29, juzEnd: 29, revelationType: 'مكية' },
  { number: 70, nameAr: 'المعارج', nameEn: 'Al-Maarij', ayahCount: 44, juzStart: 29, juzEnd: 29, revelationType: 'مكية' },
  { number: 71, nameAr: 'نوح', nameEn: 'Nuh', ayahCount: 28, juzStart: 29, juzEnd: 29, revelationType: 'مكية' },
  { number: 72, nameAr: 'الجن', nameEn: 'Al-Jinn', ayahCount: 28, juzStart: 29, juzEnd: 29, revelationType: 'مكية' },
  { number: 73, nameAr: 'المزمل', nameEn: 'Al-Muzzammil', ayahCount: 20, juzStart: 29, juzEnd: 29, revelationType: 'مكية' },
  { number: 74, nameAr: 'المدثر', nameEn: 'Al-Muddaththir', ayahCount: 56, juzStart: 29, juzEnd: 29, revelationType: 'مكية' },
  { number: 75, nameAr: 'القيامة', nameEn: 'Al-Qiyamah', ayahCount: 40, juzStart: 29, juzEnd: 29, revelationType: 'مكية' },
  { number: 76, nameAr: 'الإنسان', nameEn: 'Al-Insan', ayahCount: 31, juzStart: 29, juzEnd: 29, revelationType: 'مدنية' },
  { number: 77, nameAr: 'المرسلات', nameEn: 'Al-Mursalat', ayahCount: 50, juzStart: 29, juzEnd: 29, revelationType: 'مكية' },
  { number: 78, nameAr: 'النبأ', nameEn: 'An-Naba', ayahCount: 40, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 79, nameAr: 'النازعات', nameEn: 'An-Naziat', ayahCount: 46, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 80, nameAr: 'عبس', nameEn: 'Abasa', ayahCount: 42, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 81, nameAr: 'التكوير', nameEn: 'At-Takwir', ayahCount: 29, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 82, nameAr: 'الانفطار', nameEn: 'Al-Infitar', ayahCount: 19, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 83, nameAr: 'المطففين', nameEn: 'Al-Mutaffifin', ayahCount: 36, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 84, nameAr: 'الانشقاق', nameEn: 'Al-Inshiqaq', ayahCount: 25, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 85, nameAr: 'البروج', nameEn: 'Al-Buruj', ayahCount: 22, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 86, nameAr: 'الطارق', nameEn: 'At-Tariq', ayahCount: 17, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 87, nameAr: 'الأعلى', nameEn: 'Al-Ala', ayahCount: 19, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 88, nameAr: 'الغاشية', nameEn: 'Al-Ghashiyah', ayahCount: 26, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 89, nameAr: 'الفجر', nameEn: 'Al-Fajr', ayahCount: 30, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 90, nameAr: 'البلد', nameEn: 'Al-Balad', ayahCount: 20, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 91, nameAr: 'الشمس', nameEn: 'Ash-Shams', ayahCount: 15, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 92, nameAr: 'الليل', nameEn: 'Al-Layl', ayahCount: 21, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 93, nameAr: 'الضحى', nameEn: 'Ad-Duhaa', ayahCount: 11, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 94, nameAr: 'الشرح', nameEn: 'Ash-Sharh', ayahCount: 8, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 95, nameAr: 'التين', nameEn: 'At-Tin', ayahCount: 8, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 96, nameAr: 'العلق', nameEn: 'Al-Alaq', ayahCount: 19, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 97, nameAr: 'القدر', nameEn: 'Al-Qadr', ayahCount: 5, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 98, nameAr: 'البينة', nameEn: 'Al-Bayyinah', ayahCount: 8, juzStart: 30, juzEnd: 30, revelationType: 'مدنية' },
  { number: 99, nameAr: 'الزلزلة', nameEn: 'Az-Zalzalah', ayahCount: 8, juzStart: 30, juzEnd: 30, revelationType: 'مدنية' },
  { number: 100, nameAr: 'العاديات', nameEn: 'Al-Adiyat', ayahCount: 11, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 101, nameAr: 'القارعة', nameEn: 'Al-Qariah', ayahCount: 11, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 102, nameAr: 'التكاثر', nameEn: 'At-Takathur', ayahCount: 8, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 103, nameAr: 'العصر', nameEn: 'Al-Asr', ayahCount: 3, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 104, nameAr: 'الهمزة', nameEn: 'Al-Humazah', ayahCount: 9, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 105, nameAr: 'الفيل', nameEn: 'Al-Fil', ayahCount: 5, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 106, nameAr: 'قريش', nameEn: 'Quraysh', ayahCount: 4, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 107, nameAr: 'الماعون', nameEn: 'Al-Maun', ayahCount: 7, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 108, nameAr: 'الكوثر', nameEn: 'Al-Kawthar', ayahCount: 3, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 109, nameAr: 'الكافرون', nameEn: 'Al-Kafirun', ayahCount: 6, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 110, nameAr: 'النصر', nameEn: 'An-Nasr', ayahCount: 3, juzStart: 30, juzEnd: 30, revelationType: 'مدنية' },
  { number: 111, nameAr: 'المسد', nameEn: 'Al-Masad', ayahCount: 5, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 112, nameAr: 'الإخلاص', nameEn: 'Al-Ikhlas', ayahCount: 4, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 113, nameAr: 'الفلق', nameEn: 'Al-Falaq', ayahCount: 5, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
  { number: 114, nameAr: 'الناس', nameEn: 'An-Nas', ayahCount: 6, juzStart: 30, juzEnd: 30, revelationType: 'مكية' },
];

export const TOTAL_MUSHAF_PAGES = 604;

export const SURAH_MUSHAF_PAGES: Record<number, [number, number]> = {
  1: [1, 1], 2: [2, 49], 3: [50, 76], 4: [77, 106], 5: [106, 127], 6: [128, 150], 7: [151, 176], 8: [177, 186],
  9: [187, 207], 10: [208, 221], 11: [221, 235], 12: [235, 248], 13: [249, 255], 14: [255, 261], 15: [262, 267], 16: [267, 281],
  17: [282, 293], 18: [293, 304], 19: [305, 312], 20: [312, 321], 21: [322, 331], 22: [332, 341], 23: [342, 349], 24: [350, 359],
  25: [359, 366], 26: [367, 376], 27: [377, 385], 28: [385, 396], 29: [396, 404], 30: [404, 410], 31: [411, 414], 32: [415, 417],
  33: [418, 427], 34: [428, 434], 35: [434, 440], 36: [440, 445], 37: [446, 452], 38: [453, 458], 39: [458, 467], 40: [467, 476],
  41: [477, 482], 42: [483, 489], 43: [489, 495], 44: [496, 498], 45: [499, 502], 46: [502, 506], 47: [507, 510], 50: [518, 520],
  48: [511, 515], 49: [515, 517], 51: [520, 523], 52: [523, 525], 53: [526, 528], 54: [528, 531], 55: [531, 534], 56: [534, 537],
  57: [537, 541], 58: [542, 545], 59: [545, 548], 60: [549, 551], 61: [551, 552], 62: [553, 554], 63: [554, 555], 64: [556, 557],
  65: [558, 559], 66: [560, 561], 67: [562, 564], 68: [564, 566], 69: [566, 568], 70: [568, 570], 71: [570, 571], 72: [572, 573],
  73: [574, 575], 74: [575, 577], 75: [577, 578], 76: [578, 580], 77: [580, 581], 78: [582, 583], 79: [583, 584], 80: [585, 585],
  81: [586, 586], 82: [587, 587], 83: [587, 589], 84: [589, 589], 85: [590, 590], 86: [591, 591], 87: [591, 592], 88: [592, 592],
  89: [593, 594], 90: [594, 594], 91: [595, 595], 92: [595, 596], 93: [596, 596], 94: [596, 596], 95: [597, 597], 96: [597, 597],
  97: [598, 598], 98: [598, 599], 99: [599, 599], 100: [599, 600], 101: [600, 600], 102: [600, 600], 103: [601, 601], 104: [601, 601],
  105: [601, 601], 106: [602, 602], 107: [602, 602], 108: [602, 602], 109: [603, 603], 110: [603, 603], 111: [603, 603], 112: [604, 604],
  113: [604, 604], 114: [604, 604],
};

export function getEffectiveSurahPages(surahNumber: number): number {
  const range = SURAH_MUSHAF_PAGES[surahNumber];
  if (!range) return 1;
  const [start, end] = range;
  if (start === end) {
    let samePageCount = 0;
    for (let n = 1; n <= 114; n++) {
      const r = SURAH_MUSHAF_PAGES[n];
      if (r && r[0] === start && r[1] === start) {
        samePageCount++;
      } else if (r && (r[0] === start || r[1] === start)) {
        samePageCount += 0.5;
      }
    }
    return Math.max(0.25, 1 / Math.max(1, samePageCount));
  }
  const prev = SURAH_MUSHAF_PAGES[surahNumber - 1];
  const next = SURAH_MUSHAF_PAGES[surahNumber + 1];
  const startShared = prev && prev[1] === start ? 0.5 : 1;
  const endShared = next && next[0] === end ? 0.5 : 1;
  const middle = Math.max(0, end - start - 1);
  return startShared + middle + endShared;
}

export function calculateRecitationPages(surahNumber: number, fromAyah: number, toAyah: number): number {
  const surah = getSurahByNumber(surahNumber);
  if (!surah) return 0;
  const from = Math.max(1, Math.min(surah.ayahCount, Number(fromAyah) || 1));
  const to = Math.max(from, Math.min(surah.ayahCount, Number(toAyah) || from));
  const ayahSpan = to - from + 1;
  const ratio = ayahSpan / Math.max(1, surah.ayahCount);
  const rawPages = ratio * getEffectiveSurahPages(surahNumber);
  return Math.max(0.1, Number(rawPages.toFixed(2)));
}

export function getRecitationMemorizedPages(rec: {
  surah_number: number;
  from_ayah: number;
  to_ayah: number;
  type: string;
  rating: string;
  pages_count?: number;
}): number {
  if (rec.type !== 'حفظ جديد' || rec.rating === 'لم يسمّع') return 0;
  if (typeof rec.pages_count === 'number' && Number.isFinite(rec.pages_count) && rec.pages_count > 0) {
    return Number(rec.pages_count.toFixed(2));
  }
  return calculateRecitationPages(rec.surah_number, rec.from_ayah, rec.to_ayah);
}

export function formatPagesCount(pages: number): string {
  if (!Number.isFinite(pages) || pages <= 0) return '0';
  const rounded = Number(pages.toFixed(1));
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function aggregateMemorizedPages(
  recitations: Array<{
    surah_number: number;
    from_ayah: number;
    to_ayah: number;
    type: string;
    date: string;
    rating: string;
    pages_count?: number;
  }>,
  targetDate = new Date().toISOString().slice(0, 10)
): {
  todayPages: number;
  weekPages: number;
  monthPages: number;
  totalPages: number;
} {
  const refDate = new Date(`${targetDate}T12:00:00Z`);
  const weekAgo = new Date(refDate.getTime() - 7 * 86400000).toISOString().slice(0, 10);
  const monthAgo = new Date(refDate.getTime() - 30 * 86400000).toISOString().slice(0, 10);

  let todayPages = 0;
  let weekPages = 0;
  let monthPages = 0;
  let totalPages = 0;

  for (const r of recitations) {
    const pages = getRecitationMemorizedPages(r);
    if (pages <= 0) continue;
    const recDay = (r.date || '').slice(0, 10);
    totalPages += pages;
    if (recDay === targetDate) todayPages += pages;
    if (recDay >= weekAgo && recDay <= targetDate) weekPages += pages;
    if (recDay >= monthAgo && recDay <= targetDate) monthPages += pages;
  }

  return {
    todayPages: Number(todayPages.toFixed(2)),
    weekPages: Number(weekPages.toFixed(2)),
    monthPages: Number(monthPages.toFixed(2)),
    totalPages: Number(totalPages.toFixed(2)),
  };
}

export function getSurahByNumber(num: number): QuranSurah | undefined {
  return QURAN_SURAHS.find((s) => s.number === num);
}

export function validateAyahRange(surahNumber: number, fromAyah: number, toAyah: number): string | null {
  const surah = getSurahByNumber(surahNumber);
  if (!surah) return 'السورة غير موجودة';
  if (!Number.isInteger(fromAyah) || !Number.isInteger(toAyah)) return 'أرقام الآيات يجب أن تكون أعدادًا صحيحة';
  if (fromAyah < 1 || toAyah < 1) return 'رقم الآية يجب أن يكون 1 على الأقل';
  if (fromAyah > toAyah) return 'آية البداية يجب أن تكون أقل من أو تساوي آية النهاية';
  if (toAyah > surah.ayahCount) {
    return `عدد آيات سورة ${surah.nameAr} هو ${surah.ayahCount} آية فقط`;
  }
  return null;
}

export interface StudentQuranProgress {
  uniqueAyahsMemorized: number;
  completionPercent: number;
  completedSurahs: number[];
  completedJuzs: number[];
  juzStatuses: Array<{
    juz: number;
    totalAyahs: number;
    memorizedAyahs: number;
    reviewedRecently: boolean;
    status: 'محفوظ ومتقن' | 'محفوظ ويحتاج مراجعة' | 'قيد الحفظ' | 'لم يبدأ';
  }>;
  weeklyNewAyahs: number;
  monthlyNewAyahs: number;
  todayPagesMemorized: number;
  weeklyPagesMemorized: number;
  monthlyPagesMemorized: number;
  totalPagesMemorized: number;
  reviewLevel: string;
}

export function computeStudentQuranProgress(
  recitations: Array<{
    surah_number: number;
    from_ayah: number;
    to_ayah: number;
    type: string;
    date: string;
    rating: string;
    pages_count?: number;
  }>,
  targetDate = new Date().toISOString().slice(0, 10)
): StudentQuranProgress {
  // Deduplicated ayah set per surah (ONLY 'حفظ جديد' counts toward memorized ayahs!)
  const memMap = new Map<number, Set<number>>();
  const reviewSurahsRecent = new Set<number>();
  const refDate = new Date(`${targetDate}T12:00:00Z`);
  const weekAgo = new Date(refDate.getTime() - 7 * 86400000).toISOString().slice(0, 10);
  const monthAgo = new Date(refDate.getTime() - 30 * 86400000).toISOString().slice(0, 10);

  const weeklySet = new Set<string>();
  const monthlySet = new Set<string>();
  let reviewCount = 0;

  for (const r of recitations) {
    const surah = getSurahByNumber(r.surah_number);
    if (!surah) continue;
    const from = Math.max(1, r.from_ayah);
    const to = Math.min(surah.ayahCount, r.to_ayah);
    if (from > to) continue;

    if (r.type === 'حفظ جديد' && r.rating !== 'لم يسمّع') {
      if (!memMap.has(r.surah_number)) memMap.set(r.surah_number, new Set());
      const s = memMap.get(r.surah_number)!;
      for (let a = from; a <= to; a++) {
        s.add(a);
        if (r.date >= weekAgo) weeklySet.add(`${r.surah_number}:${a}`);
        if (r.date >= monthAgo) monthlySet.add(`${r.surah_number}:${a}`);
      }
    } else if (r.type === 'مراجعة قريبة' || r.type === 'مراجعة بعيدة') {
      if (r.date >= monthAgo && r.rating !== 'لم يسمّع') {
        reviewSurahsRecent.add(r.surah_number);
        reviewCount++;
      }
    }
  }

  let uniqueAyahsMemorized = 0;
  const completedSurahs: number[] = [];
  for (const surah of QURAN_SURAHS) {
    const count = memMap.get(surah.number)?.size ?? 0;
    uniqueAyahsMemorized += count;
    if (count >= surah.ayahCount) {
      completedSurahs.push(surah.number);
    }
  }

  // Approximate Juz ayahs distribution using surah juzStart..juzEnd mapping
  const juzStatuses: StudentQuranProgress['juzStatuses'] = [];
  const completedJuzs: number[] = [];

  for (let juz = 1; juz <= 30; juz++) {
    const juzSurahs = QURAN_SURAHS.filter((s) => juz >= s.juzStart && juz <= s.juzEnd);
    let totalAyahs = 0;
    let memorizedAyahs = 0;
    let hasRecentReview = false;

    for (const s of juzSurahs) {
      const span = s.juzEnd - s.juzStart + 1;
      const portionTotal = Math.max(1, Math.round(s.ayahCount / span));
      const actualMem = memMap.get(s.number)?.size ?? 0;
      const portionMem = Math.min(portionTotal, Math.round(actualMem / span));
      totalAyahs += portionTotal;
      memorizedAyahs += portionMem;
      if (reviewSurahsRecent.has(s.number)) hasRecentReview = true;
    }

    const ratio = totalAyahs > 0 ? memorizedAyahs / totalAyahs : 0;
    let status: 'محفوظ ومتقن' | 'محفوظ ويحتاج مراجعة' | 'قيد الحفظ' | 'لم يبدأ' = 'لم يبدأ';
    if (ratio >= 0.95) {
      completedJuzs.push(juz);
      status = hasRecentReview ? 'محفوظ ومتقن' : 'محفوظ ويحتاج مراجعة';
    } else if (ratio > 0) {
      status = 'قيد الحفظ';
    }

    juzStatuses.push({
      juz,
      totalAyahs,
      memorizedAyahs,
      reviewedRecently: hasRecentReview,
      status,
    });
  }

  const pageStats = aggregateMemorizedPages(recitations, targetDate);
  const completionPercent = Math.min(100, Number(((uniqueAyahsMemorized / TOTAL_QURAN_AYAHS) * 100).toFixed(1)));
  const reviewLevel = reviewCount >= 8 ? 'ممتاز ومستمر' : reviewCount >= 3 ? 'جيد ومستقر' : 'يحتاج تكثيف مراجعة';

  return {
    uniqueAyahsMemorized,
    completionPercent,
    completedSurahs,
    completedJuzs,
    juzStatuses,
    weeklyNewAyahs: weeklySet.size,
    monthlyNewAyahs: monthlySet.size,
    todayPagesMemorized: pageStats.todayPages,
    weeklyPagesMemorized: pageStats.weekPages,
    monthlyPagesMemorized: pageStats.monthPages,
    totalPagesMemorized: pageStats.totalPages,
    reviewLevel,
  };
}

export function suggestNextRecitation(
  lastRecitation?: { surah_number: number; to_ayah: number } | null
): { surah_number: number; from_ayah: number; to_ayah: number } {
  if (!lastRecitation) {
    return { surah_number: 78, from_ayah: 1, to_ayah: 15 };
  }
  const surah = getSurahByNumber(lastRecitation.surah_number);
  if (!surah) return { surah_number: 78, from_ayah: 1, to_ayah: 15 };
  if (lastRecitation.to_ayah < surah.ayahCount) {
    const nextFrom = lastRecitation.to_ayah + 1;
    const nextTo = Math.min(surah.ayahCount, nextFrom + 14);
    return { surah_number: surah.number, from_ayah: nextFrom, to_ayah: nextTo };
  }
  const nextSurahNum = surah.number < 114 ? surah.number + 1 : 1;
  const nextSurah = getSurahByNumber(nextSurahNum)!;
  return { surah_number: nextSurahNum, from_ayah: 1, to_ayah: Math.min(nextSurah.ayahCount, 15) };
}
