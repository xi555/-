import crypto from 'crypto';
import type { ItqanDb } from './db.ts';
import { QURAN_SURAHS } from '../src/data/quranSurahs.ts';
import { ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, hashPassword } from './auth.ts';
import { queryOne, runSql } from './db.ts';

const DEFAULT_GRADING_SCALE = [
  { min: 90, max: 100, label: 'ممتاز' },
  { min: 85, max: 89.99, label: 'جيد جدًا مرتفع' },
  { min: 80, max: 84.99, label: 'جيد جدًا' },
  { min: 70, max: 79.99, label: 'جيد' },
  { min: 60, max: 69.99, label: 'مقبول' },
  { min: 0, max: 59.99, label: 'راسب' },
];

export async function seedReferenceTables(db: ItqanDb): Promise<void> {
  const existingSurahs = await queryOne<{ cnt: number | string }>(db, 'SELECT COUNT(*) as cnt FROM quran_surahs');
  const existingTemplates = await queryOne<{ cnt: number | string }>(db, 'SELECT COUNT(*) as cnt FROM certificate_templates');
  const existingPerms = await queryOne<{ cnt: number | string }>(db, 'SELECT COUNT(*) as cnt FROM permissions');

  const needsSurahs = !existingSurahs || Number(existingSurahs.cnt || 0) < QURAN_SURAHS.length;
  const needsTemplates = !existingTemplates || Number(existingTemplates.cnt || 0) < 5;
  const needsPerms = !existingPerms || Number(existingPerms.cnt || 0) < ALL_PERMISSIONS.length;

  if (!needsSurahs && !needsTemplates && !needsPerms) {
    return;
  }

  await db.transaction(async (tx) => {
    if (needsSurahs) {
      for (const s of QURAN_SURAHS) {
        await runSql(
          tx,
          'INSERT OR IGNORE INTO quran_surahs (number, name_ar, name_en, ayah_count, juz_start, juz_end, revelation_type) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [s.number, s.nameAr, s.nameEn, s.ayahCount, s.juzStart, s.juzEnd, s.revelationType]
        );
      }
    }

    const roleDefs = [
      { id: 'super_admin', name_ar: 'مسؤول النظام العام', description: 'صلاحيات شاملة لجميع المراكز والإعدادات' },
      { id: 'admin', name_ar: 'إداري المركز', description: 'إدارة شاملة للمركز التابع له' },
      { id: 'teacher', name_ar: 'محفظ', description: 'إدارة الحلقات والحضور والتسميع المسندة إليه' },
      { id: 'student', name_ar: 'طالب', description: 'متابعة الملف الشخصي والحفظ والنتائج والشهادات' },
    ];
    for (const r of roleDefs) {
      await runSql(tx, 'INSERT OR IGNORE INTO roles (id, name_ar, description) VALUES (?, ?, ?)', [
        r.id,
        r.name_ar,
        r.description,
      ]);
    }

    for (const perm of ALL_PERMISSIONS) {
      await runSql(tx, 'INSERT OR IGNORE INTO permissions (key, label_ar, category) VALUES (?, ?, ?)', [
        perm,
        perm,
        'general',
      ]);
    }

    const templates = [
      { id: 'emerald_royal', name_ar: 'الزمرد الملكي', style_key: 'emerald_royal' },
      { id: 'classic_gold', name_ar: 'المخطوط الذهبي', style_key: 'classic_gold' },
      { id: 'minimal_modern', name_ar: 'التصميم العصري الهادئ', style_key: 'minimal_modern' },
      { id: 'executive_dark', name_ar: 'الداكن التنفيذي', style_key: 'executive_dark' },
      { id: 'heritage_geometric', name_ar: 'الهندسي التراثي', style_key: 'heritage_geometric' },
    ];
    for (const t of templates) {
      await runSql(tx, 'INSERT OR IGNORE INTO certificate_templates (id, name_ar, style_key) VALUES (?, ?, ?)', [
        t.id,
        t.name_ar,
        t.style_key,
      ]);
    }
  });
}

export async function seedPreviewCentersData(db: ItqanDb, previewTempPassword?: string): Promise<void> {
  const existingCenters = await queryOne<{ cnt: number | string }>(db, 'SELECT COUNT(*) as cnt FROM centers WHERE deleted = 0');
  if (existingCenters && Number(existingCenters.cnt || 0) > 0) return;

  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const twoDaysAgo = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

  const centers = [
    {
      id: 'ctr-ajami',
      code: 'ITQ-101',
      name: 'مركز العجمي القديم',
      governorate: 'الإسكندرية',
      region: 'العجمي',
      address: 'شارع المسجد الكبير — العجمي القديم',
      director_name: 'أ. عبد الرحمن محمد السعيد',
      phone: '01012345601',
      founded_at: '2016-03-15',
      supervising_body: 'إدارة الشؤون القرآنية المركزية',
      status: 'نشط',
      notes: 'المركز الرئيسي في قطاع غرب — يضم حلقات البنين والناشئة والإجازات.',
    },
    {
      id: 'ctr-salam',
      code: 'ITQ-102',
      name: 'مركز السلام',
      governorate: 'الإسكندرية',
      region: 'الهانوفيل',
      address: 'حي السلام — شارع النور المتفرع',
      director_name: 'أ. خالد إبراهيم المنصور',
      phone: '01012345602',
      founded_at: '2019-09-01',
      supervising_body: 'إدارة الشؤون القرآنية المركزية',
      status: 'نشط',
      notes: 'يتميز ببرامج التثبيت والمراجعة المكثفة ودورات التجويد.',
    },
    {
      id: 'ctr-othman',
      code: 'ITQ-103',
      name: 'مركز عثمان',
      governorate: 'الإسكندرية',
      region: 'البيطاش',
      address: 'مجمع عثمان بن عفان الإسلامي',
      director_name: 'د. يوسف حسن الدسوقي',
      phone: '01012345603',
      founded_at: '2021-01-10',
      supervising_body: 'إدارة الشؤون القرآنية المركزية',
      status: 'نشط',
      notes: 'متخصص في تأهيل المحفظين وإتقان الفاتحة والقراءات.',
    },
  ];

  for (const c of centers) {
    await runSql(
      db,
      `INSERT INTO centers (id, code, name, governorate, region, address, director_name, phone, founded_at, supervising_body, status, notes, version, created_at, updated_at, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)`,
      [c.id, c.code, c.name, c.governorate, c.region, c.address, c.director_name, c.phone, c.founded_at, c.supervising_body, c.status, c.notes, now, now]
    );

    const displayCenterName =
      c.id === 'ctr-ajami'
        ? 'مركز العجمي القديم لتعليم وتحفيظ القرآن الكريم والسنة النبوية'
        : `${c.name} لتعليم وتحفيظ القرآن الكريم`;

    await runSql(
      db,
      `INSERT INTO center_settings (center_id, work_days, default_start_time, default_end_time, absence_alert_threshold, passing_score, grading_scale, default_certificate_template, report_header, hijri_offset, center_display_name, director_name, logo_data_url, logo_deleted, logo_position, logo_size, stamp_label, signature_data_url, certificate_templates)
       VALUES (?, ?, '16:00', '18:00', 3, 60, ?, 'emerald_royal', ?, 0, ?, ?, '', 0, 'top-center', 160, ?, '', '[]')`,
      [
        c.id,
        JSON.stringify(['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس']),
        JSON.stringify(DEFAULT_GRADING_SCALE),
        `إتقان — ${c.name}`,
        displayCenterName,
        c.director_name,
        `ختم ${c.name}`,
      ]
    );
  }

  // Teachers
  const teachers = [
    {
      id: 'tch-1',
      center_id: 'ctr-ajami',
      full_name: 'الشيخ أحمد محمود عبد الله النجار',
      national_id: '29001011234501',
      birth_date: '1990-01-01',
      phone: '01020001001',
      qiraat_courses: 'حفص عن عاصم، شعبة',
      academic_qualification: 'ليسانس أصول الدين — جامعة الأزهر',
      ijazat: 'إجازة بسند متصل في رواية حفص عن عاصم',
      memorization_amount: 'القرآن الكريم كاملًا',
      experience_years: 11,
      start_date: '2016-05-01',
      training_courses: 'دورة تأهيل المحفظين المتقدمة، فنون إدارة الحلقة',
      employment_status: 'نشط',
      notes: 'مشرف حلقات التثبيت في مركز العجمي القديم',
    },
    {
      id: 'tch-2',
      center_id: 'ctr-ajami',
      full_name: 'الشيخ مصطفى سعيد علي الغندور',
      national_id: '29305121234502',
      birth_date: '1993-05-12',
      phone: '01020001002',
      qiraat_courses: 'حفص، ورش',
      academic_qualification: 'بكالوريوس الدراسات الإسلامية',
      ijazat: 'إجازة في متن الجزرية والتحفة',
      memorization_amount: 'القرآن الكريم كاملًا',
      experience_years: 7,
      start_date: '2019-02-15',
      training_courses: 'أحكام التجويد العملية',
      employment_status: 'نشط',
      notes: '',
    },
    {
      id: 'tch-3',
      center_id: 'ctr-salam',
      full_name: 'الشيخ طارق عادل حسن الشاذلي',
      national_id: '28811201234503',
      birth_date: '1988-11-20',
      phone: '01020001003',
      qiraat_courses: 'القراءات العشر الصغرى',
      academic_qualification: 'ماجستير التفسير وعلوم القرآن',
      ijazat: 'إجازة في القراءات العشر من طريق الشاطبية والدرة',
      memorization_amount: 'القرآن الكريم كاملًا',
      experience_years: 14,
      start_date: '2019-09-10',
      training_courses: 'تأهيل المحفظين، التخطيط التربوي',
      employment_status: 'نشط',
      notes: '',
    },
    {
      id: 'tch-4',
      center_id: 'ctr-othman',
      full_name: 'الشيخ عمر فاروق زكي المهدي',
      national_id: '29508081234504',
      birth_date: '1995-08-08',
      phone: '01020001004',
      qiraat_courses: 'حفص عن عاصم',
      academic_qualification: 'بكالوريوس القراءات وعلومها',
      ijazat: 'إجازة برواية حفص',
      memorization_amount: 'القرآن الكريم كاملًا',
      experience_years: 5,
      start_date: '2021-03-01',
      training_courses: 'إتقان الفاتحة، أساسيات التجويد',
      employment_status: 'نشط',
      notes: '',
    },
  ];

  for (const t of teachers) {
    await runSql(
      db,
      `INSERT INTO teachers (id, center_id, full_name, national_id, birth_date, phone, qiraat_courses, academic_qualification, ijazat, memorization_amount, experience_years, start_date, training_courses, employment_status, notes, version, created_at, updated_at, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)`,
      [t.id, t.center_id, t.full_name, t.national_id, t.birth_date, t.phone, t.qiraat_courses, t.academic_qualification, t.ijazat, t.memorization_amount, t.experience_years, t.start_date, t.training_courses, t.employment_status, t.notes, now, now]
    );
  }

  // Circles
  const circles = [
    {
      id: 'cir-1',
      code: 'C-101',
      name: 'حلقة الإمام نافع',
      center_id: 'ctr-ajami',
      teacher_id: 'tch-1',
      substitute_teacher_id: 'tch-2',
      age_group: '12 - 16 سنة',
      quran_level: 'المستوى المتقدم (15 - 30 جزءًا)',
      work_days: JSON.stringify(['السبت', 'الاثنين', 'الأربعاء']),
      start_time: '16:00',
      end_time: '18:00',
      location: 'قاعة 1 — الدور الأرضي',
      max_capacity: 18,
      status: 'نشطة',
      plan_summary: 'حفظ نصف وجه يوميًا مع مراجعة جزء يوميًا',
    },
    {
      id: 'cir-2',
      code: 'C-102',
      name: 'حلقة براعم الفرقان',
      center_id: 'ctr-ajami',
      teacher_id: 'tch-2',
      substitute_teacher_id: 'tch-1',
      age_group: '7 - 11 سنة',
      quran_level: 'المستوى التمهيدي (جزء عم وتبارك)',
      work_days: JSON.stringify(['الأحد', 'الثلاثاء', 'الخميس']),
      start_time: '16:30',
      end_time: '18:00',
      location: 'قاعة 2 — الدور الأول',
      max_capacity: 15,
      status: 'نشطة',
      plan_summary: 'جزء عم مع تصحيح التلاوة ومخارج الحروف',
    },
    {
      id: 'cir-3',
      code: 'C-201',
      name: 'حلقة أهل القرآن',
      center_id: 'ctr-salam',
      teacher_id: 'tch-3',
      substitute_teacher_id: null,
      age_group: '14 - 20 سنة',
      quran_level: 'المستوى المتوسط (5 - 15 جزءًا)',
      work_days: JSON.stringify(['السبت', 'الأحد', 'الثلاثاء', 'الخميس']),
      start_time: '17:00',
      end_time: '19:00',
      location: 'المصلى الرئيسي — الجناح الشرقي',
      max_capacity: 20,
      status: 'نشطة',
      plan_summary: 'وجهان أسبوعيًا مع مراجعة السور المقررة',
    },
    {
      id: 'cir-4',
      code: 'C-301',
      name: 'حلقة ذي النورين',
      center_id: 'ctr-othman',
      teacher_id: 'tch-4',
      substitute_teacher_id: null,
      age_group: '10 - 15 سنة',
      quran_level: 'المستوى المتوسط',
      work_days: JSON.stringify(['السبت', 'الاثنين', 'الأربعاء']),
      start_time: '16:00',
      end_time: '17:45',
      location: 'قاعة عثمان بن عفان',
      max_capacity: 16,
      status: 'نشطة',
      plan_summary: 'إتقان الفاتحة وجزء تبارك والمجادلة',
    },
  ];

  for (const c of circles) {
    await runSql(
      db,
      `INSERT INTO circles (id, code, name, center_id, teacher_id, substitute_teacher_id, age_group, quran_level, work_days, start_time, end_time, location, max_capacity, status, plan_summary, version, created_at, updated_at, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)`,
      [c.id, c.code, c.name, c.center_id, c.teacher_id, c.substitute_teacher_id, c.age_group, c.quran_level, c.work_days, c.start_time, c.end_time, c.location, c.max_capacity, c.status, c.plan_summary, now, now]
    );
  }

  // Students
  const students = [
    {
      id: 'std-1',
      center_id: 'ctr-ajami',
      full_name: 'ياسين أحمد محمد السيد',
      national_id: '31102151234001',
      birth_date: '2011-02-15',
      phone: '01030002001',
      teacher_id: 'tch-1',
      circle_id: 'cir-1',
      guardian_name: 'أحمد محمد السيد',
      guardian_phone: '01090003001',
      address: 'العجمي — شارع البيطاش الرئيسي',
      school_grade: 'الثاني الإعدادي',
      enrolled_at: '2023-09-01',
      previous_memorization: '15 جزءًا',
      tajweed_level: 'متقدم',
      status: 'منتظم',
      notes: 'طالب منضبط ومتميز في المراجعة البعيدة',
    },
    {
      id: 'std-2',
      center_id: 'ctr-ajami',
      full_name: 'بلال كريم علي حسن',
      national_id: '31206101234002',
      birth_date: '2012-06-10',
      phone: '01030002002',
      teacher_id: 'tch-1',
      circle_id: 'cir-1',
      guardian_name: 'كريم علي حسن',
      guardian_phone: '01090003002',
      address: 'العجمي القديم — شارع الأمل',
      school_grade: 'الأول الإعدادي',
      enrolled_at: '2024-01-12',
      previous_memorization: '10 أجزاء',
      tajweed_level: 'جيد جدًا',
      status: 'منتظم',
      notes: '',
    },
    {
      id: 'std-3',
      center_id: 'ctr-ajami',
      full_name: 'حمزة سامح إبراهيم فتحي',
      national_id: '31504221234003',
      birth_date: '2015-04-22',
      phone: '01030002003',
      teacher_id: 'tch-2',
      circle_id: 'cir-2',
      guardian_name: 'سامح إبراهيم فتحي',
      guardian_phone: '01090003003',
      address: 'العجمي — شارع السلام',
      school_grade: 'الخامس الابتدائي',
      enrolled_at: '2025-02-01',
      previous_memorization: 'جزء عم',
      tajweed_level: 'مبتدئ',
      status: 'جديد',
      notes: 'يحتاج تشجيعًا مستمرًا في مخارج الحروف',
    },
    {
      id: 'std-4',
      center_id: 'ctr-ajami',
      full_name: 'سيف الدين وليد نبيل',
      national_id: '31408191234004',
      birth_date: '2014-08-19',
      phone: '01030002004',
      teacher_id: 'tch-2',
      circle_id: 'cir-2',
      guardian_name: 'وليد نبيل',
      guardian_phone: '01090003004',
      address: 'أبو يوسف — العجمي',
      school_grade: 'السادس الابتدائي',
      enrolled_at: '2024-06-15',
      previous_memorization: 'جزءان',
      tajweed_level: 'متوسط',
      status: 'منتظم',
      notes: '',
    },
    {
      id: 'std-5',
      center_id: 'ctr-salam',
      full_name: 'عبد الله ناصر محمود خليل',
      national_id: '31001051234005',
      birth_date: '2010-01-05',
      phone: '01030002005',
      teacher_id: 'tch-3',
      circle_id: 'cir-3',
      guardian_name: 'ناصر محمود خليل',
      guardian_phone: '01090003005',
      address: 'الهانوفيل — شارع السلام',
      school_grade: 'الأول الثانوي',
      enrolled_at: '2022-10-01',
      previous_memorization: '20 جزءًا',
      tajweed_level: 'متقن',
      status: 'منتظم',
      notes: 'مرشح لاختبار القرآن كاملًا القادم',
    },
    {
      id: 'std-6',
      center_id: 'ctr-salam',
      full_name: 'معاذ حسام الدين راشد',
      national_id: '31211301234006',
      birth_date: '2012-11-30',
      phone: '01030002006',
      teacher_id: 'tch-3',
      circle_id: 'cir-3',
      guardian_name: 'حسام الدين راشد',
      guardian_phone: '01090003006',
      address: 'الهانوفيل — طريق إسكندرية مطروح',
      school_grade: 'الأول الإعدادي',
      enrolled_at: '2024-03-10',
      previous_memorization: '6 أجزاء',
      tajweed_level: 'جيد',
      status: 'منتظم',
      notes: '',
    },
    {
      id: 'std-7',
      center_id: 'ctr-othman',
      full_name: 'أنس هاني عبد العزيز',
      national_id: '31309141234007',
      birth_date: '2013-09-14',
      phone: '01030002007',
      teacher_id: 'tch-4',
      circle_id: 'cir-4',
      guardian_name: 'هاني عبد العزيز',
      guardian_phone: '01090003007',
      address: 'البيطاش — شارع الحنفية',
      school_grade: 'السادس الابتدائي',
      enrolled_at: '2024-09-01',
      previous_memorization: '4 أجزاء',
      tajweed_level: 'جيد جدًا',
      status: 'منتظم',
      notes: '',
    },
    {
      id: 'std-8',
      center_id: 'ctr-othman',
      full_name: 'زياد أيمن صلاح الدين',
      national_id: '31403031234008',
      birth_date: '2014-03-03',
      phone: '01030002008',
      teacher_id: 'tch-4',
      circle_id: 'cir-4',
      guardian_name: 'أيمن صلاح الدين',
      guardian_phone: '01090003008',
      address: 'البيطاش — شارع شهر العسل',
      school_grade: 'الخامس الابتدائي',
      enrolled_at: '2025-01-15',
      previous_memorization: 'جزءان',
      tajweed_level: 'متوسط',
      status: 'منقطع',
      notes: 'تغيب بسبب ظروف السفر العائلي — بانتظار إعادة التفعيل',
    },
  ];

  for (const s of students) {
    await runSql(
      db,
      `INSERT INTO students (id, center_id, full_name, national_id, birth_date, phone, teacher_id, circle_id, photo_url, guardian_name, guardian_phone, address, school_grade, enrolled_at, previous_memorization, tajweed_level, status, notes, transfer_history, version, created_at, updated_at, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 1, ?, ?, 0)`,
      [s.id, s.center_id, s.full_name, s.national_id, s.birth_date, s.phone, s.teacher_id, s.circle_id, s.guardian_name, s.guardian_phone, s.address, s.school_grade, s.enrolled_at, s.previous_memorization, s.tajweed_level, s.status, s.notes, now, now]
    );
  }

  // Create user accounts for preview Admin, Teacher, Student ONLY if previewTempPassword was provided during first-run setup
  if (previewTempPassword && previewTempPassword.trim().length >= 6) {
    const tempHash = hashPassword(previewTempPassword.trim());
    const previewUsers = [
      {
        id: 'usr-admin-ajami',
        national_id: '28501011234500',
        full_name: 'أ. عبد الرحمن محمد السعيد',
        role: 'admin',
        center_id: 'ctr-ajami',
        phone: '01012345601',
        job_title: 'مدير مركز العجمي القديم',
        linked_entity_id: null,
      },
      {
        id: 'usr-tch-1',
        national_id: '29001011234501',
        full_name: 'الشيخ أحمد محمود عبد الله النجار',
        role: 'teacher',
        center_id: 'ctr-ajami',
        phone: '01020001001',
        job_title: 'محفظ أول',
        linked_entity_id: 'tch-1',
      },
      {
        id: 'usr-std-1',
        national_id: '31102151234001',
        full_name: 'ياسين أحمد محمد السيد',
        role: 'student',
        center_id: 'ctr-ajami',
        phone: '01030002001',
        job_title: 'طالب',
        linked_entity_id: 'std-1',
      },
    ];
    for (const u of previewUsers) {
      await runSql(
        db,
        `INSERT OR IGNORE INTO users (id, national_id, full_name, role, center_id, phone, birth_date, job_title, hire_date, status, password_hash, must_change_password, linked_entity_id, version, created_at, updated_at, deleted)
         VALUES (?, ?, ?, ?, ?, ?, '1990-01-01', ?, ?, 'نشط', ?, 1, ?, 1, ?, ?, 0)`,
        [u.id, u.national_id, u.full_name, u.role, u.center_id, u.phone, u.job_title, today, tempHash, u.linked_entity_id, now, now]
      );
      const perms = DEFAULT_ROLE_PERMISSIONS[u.role as keyof typeof DEFAULT_ROLE_PERMISSIONS] || [];
      for (const p of perms) {
        await runSql(db, 'INSERT OR IGNORE INTO user_permissions (user_id, permission_key) VALUES (?, ?)', [u.id, p]);
      }
    }
  }

  // Attendance sessions & records across the last 3 days
  const sampleSessions = [
    { id: 'att-s1', center_id: 'ctr-ajami', circle_id: 'cir-1', date: twoDaysAgo },
    { id: 'att-s2', center_id: 'ctr-ajami', circle_id: 'cir-1', date: yesterday },
    { id: 'att-s3', center_id: 'ctr-ajami', circle_id: 'cir-1', date: today },
    { id: 'att-s4', center_id: 'ctr-salam', circle_id: 'cir-3', date: today },
    { id: 'att-s5', center_id: 'ctr-othman', circle_id: 'cir-4', date: today },
  ];
  for (const s of sampleSessions) {
    await runSql(
      db,
      `INSERT OR IGNORE INTO attendance_sessions (id, center_id, circle_id, date, recorded_by, notes, version, created_at, updated_at, deleted)
       VALUES (?, ?, ?, ?, 'الشيخ أحمد محمود عبد الله النجار', '', 1, ?, ?, 0)`,
      [s.id, s.center_id, s.circle_id, s.date, now, now]
    );
  }

  const attRecords = [
    { id: 'ar-1', session_id: 'att-s1', center_id: 'ctr-ajami', circle_id: 'cir-1', student_id: 'std-1', date: twoDaysAgo, status: 'حاضر', reason: '' },
    { id: 'ar-2', session_id: 'att-s1', center_id: 'ctr-ajami', circle_id: 'cir-1', student_id: 'std-2', date: twoDaysAgo, status: 'حاضر', reason: '' },
    { id: 'ar-3', session_id: 'att-s2', center_id: 'ctr-ajami', circle_id: 'cir-1', student_id: 'std-1', date: yesterday, status: 'حاضر', reason: '' },
    { id: 'ar-4', session_id: 'att-s2', center_id: 'ctr-ajami', circle_id: 'cir-1', student_id: 'std-2', date: yesterday, status: 'متأخر', reason: 'ازدحام المواصلات' },
    { id: 'ar-5', session_id: 'att-s3', center_id: 'ctr-ajami', circle_id: 'cir-1', student_id: 'std-1', date: today, status: 'حاضر', reason: '' },
    { id: 'ar-6', session_id: 'att-s3', center_id: 'ctr-ajami', circle_id: 'cir-1', student_id: 'std-2', date: today, status: 'حاضر', reason: '' },
    { id: 'ar-7', session_id: 'att-s4', center_id: 'ctr-salam', circle_id: 'cir-3', student_id: 'std-5', date: today, status: 'حاضر', reason: '' },
    { id: 'ar-8', session_id: 'att-s4', center_id: 'ctr-salam', circle_id: 'cir-3', student_id: 'std-6', date: today, status: 'غائب بعذر', reason: 'اختبار مدرسي' },
    { id: 'ar-9', session_id: 'att-s5', center_id: 'ctr-othman', circle_id: 'cir-4', student_id: 'std-7', date: today, status: 'حاضر', reason: '' },
  ];
  for (const r of attRecords) {
    await runSql(
      db,
      `INSERT OR IGNORE INTO attendance_records (id, session_id, center_id, circle_id, student_id, date, status, reason, version, created_at, updated_at, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)`,
      [r.id, r.session_id, r.center_id, r.circle_id, r.student_id, r.date, r.status, r.reason, now, now]
    );
  }

  // Recitations (authentic Surah numbers & Ayah ranges)
  const recitations = [
    {
      id: 'rec-1',
      center_id: 'ctr-ajami',
      circle_id: 'cir-1',
      student_id: 'std-1',
      teacher_id: 'tch-1',
      date: twoDaysAgo,
      surah_number: 78,
      from_ayah: 1,
      to_ayah: 40,
      type: 'حفظ جديد',
      mem_errors: 0,
      tajweed_errors: 1,
      prompts_count: 0,
      mem_score: 98,
      tajweed_score: 95,
      rating: 'ممتاز',
      notes: 'تلاوة متزنة مع مراعاة المدود والغنن.',
      next_homework: 'سورة النازعات 1 - 26',
    },
    {
      id: 'rec-2',
      center_id: 'ctr-ajami',
      circle_id: 'cir-1',
      student_id: 'std-1',
      teacher_id: 'tch-1',
      date: yesterday,
      surah_number: 79,
      from_ayah: 1,
      to_ayah: 26,
      type: 'حفظ جديد',
      mem_errors: 1,
      tajweed_errors: 0,
      prompts_count: 0,
      mem_score: 96,
      tajweed_score: 98,
      rating: 'ممتاز',
      notes: 'إتقان واضح في الوقف والابتداء.',
      next_homework: 'إتمام سورة النازعات 27 - 46',
    },
    {
      id: 'rec-3',
      center_id: 'ctr-ajami',
      circle_id: 'cir-1',
      student_id: 'std-1',
      teacher_id: 'tch-1',
      date: today,
      surah_number: 78,
      from_ayah: 1,
      to_ayah: 40,
      type: 'مراجعة قريبة',
      mem_errors: 0,
      tajweed_errors: 0,
      prompts_count: 0,
      mem_score: 100,
      tajweed_score: 99,
      rating: 'ممتاز',
      notes: 'مراجعة متقنة بدون أخطاء.',
      next_homework: 'سورة النازعات 27 - 46',
    },
    {
      id: 'rec-4',
      center_id: 'ctr-ajami',
      circle_id: 'cir-1',
      student_id: 'std-2',
      teacher_id: 'tch-1',
      date: today,
      surah_number: 67,
      from_ayah: 1,
      to_ayah: 15,
      type: 'حفظ جديد',
      mem_errors: 2,
      tajweed_errors: 1,
      prompts_count: 1,
      mem_score: 88,
      tajweed_score: 90,
      rating: 'جيد جدًا',
      notes: 'مراعاة الإخفاء الحقيقي في الآية 12.',
      next_homework: 'سورة الملك 16 - 30',
    },
    {
      id: 'rec-5',
      center_id: 'ctr-salam',
      circle_id: 'cir-3',
      student_id: 'std-5',
      teacher_id: 'tch-3',
      date: today,
      surah_number: 36,
      from_ayah: 1,
      to_ayah: 40,
      type: 'حفظ جديد',
      mem_errors: 0,
      tajweed_errors: 0,
      prompts_count: 0,
      mem_score: 99,
      tajweed_score: 97,
      rating: 'ممتاز',
      notes: 'أداء مميز واستحضار قوي للآيات.',
      next_homework: 'سورة يس 41 - 83',
    },
    {
      id: 'rec-6',
      center_id: 'ctr-othman',
      circle_id: 'cir-4',
      student_id: 'std-7',
      teacher_id: 'tch-4',
      date: today,
      surah_number: 1,
      from_ayah: 1,
      to_ayah: 7,
      type: 'مراجعة قريبة',
      mem_errors: 0,
      tajweed_errors: 1,
      prompts_count: 0,
      mem_score: 100,
      tajweed_score: 92,
      rating: 'ممتاز',
      notes: 'الانتباه لتفخيم الضاد في ولا الضالين.',
      next_homework: 'سورة الملك 1 - 14',
    },
  ];

  for (const r of recitations) {
    await runSql(
      db,
      `INSERT INTO recitations (id, center_id, circle_id, student_id, teacher_id, date, surah_number, from_ayah, to_ayah, type, mem_errors, tajweed_errors, prompts_count, mem_score, tajweed_score, rating, notes, next_homework, version, created_at, updated_at, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)`,
      [r.id, r.center_id, r.circle_id, r.student_id, r.teacher_id, r.date, r.surah_number, r.from_ayah, r.to_ayah, r.type, r.mem_errors, r.tajweed_errors, r.prompts_count, r.mem_score, r.tajweed_score, r.rating, r.notes, r.next_homework, now, now]
    );
  }

  // Memorization Plans
  await runSql(
    db,
    `INSERT INTO memorization_plans (id, center_id, name, target_type, target_id, start_date, end_date, target_amount, daily_mem, daily_review, weekly_goal, monthly_goal, recitation_days, progress_percent, status, version, created_at, updated_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)`,
    [
      'pln-1',
      'ctr-ajami',
      'خطة إتقان جزء عم وتبارك',
      'student',
      'std-1',
      twoDaysAgo,
      nextWeek,
      'جزءان (عم وتبارك)',
      'صفحة واحدة يوميًا',
      'نصف جزء يوميًا',
      '5 صفحات حفظ + جزءان مراجعة',
      'جزءان كاملان',
      JSON.stringify(['السبت', 'الاثنين', 'الأربعاء']),
      74,
      'نشطة',
      now,
      now,
    ]
  );

  // Exams & Results
  await runSql(
    db,
    `INSERT INTO exams (id, center_id, circle_id, name, type, syllabus, date, examiner_name, total_score, passing_score, status, version, created_at, updated_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 100, 60, 'معتمد', 1, ?, ?, 0)`,
    ['exm-1', 'ctr-ajami', 'cir-1', 'اختبار الأجزاء السنوي — المرحلة الأولى', 'اختبار أجزاء القرآن', 'من سورة المجادلة إلى الناس', today, 'الشيخ طارق عادل الشاذلي', now, now]
  );
  await runSql(
    db,
    `INSERT INTO exams (id, center_id, circle_id, name, type, syllabus, date, examiner_name, total_score, passing_score, status, version, created_at, updated_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 100, 70, 'مجدول', 1, ?, ?, 0)`,
    ['exm-2', 'ctr-othman', 'cir-4', 'اختبار إتقان سورة الفاتحة', 'اختبار إتقان الفاتحة', 'سورة الفاتحة — مخارج وصفات الحروف', nextWeek, 'الشيخ عمر فاروق المهدي', now, now]
  );

  await runSql(
    db,
    `INSERT INTO exam_results (id, exam_id, center_id, student_id, mem_score, tajweed_score, performance_score, total_score, percentage, grade, passed, status, examiner_notes, version, created_at, updated_at, deleted)
     VALUES (?, ?, ?, ?, 48, 28, 19, 95, 95, 'ممتاز', 1, 'معتمد', 'قراءة متقنة وأداء رفيع', 1, ?, ?, 0)`,
    ['exr-1', 'exm-1', 'ctr-ajami', 'std-1', now, now]
  );
  await runSql(
    db,
    `INSERT INTO exam_results (id, exam_id, center_id, student_id, mem_score, tajweed_score, performance_score, total_score, percentage, grade, passed, status, examiner_notes, version, created_at, updated_at, deleted)
     VALUES (?, ?, ?, ?, 43, 25, 18, 86, 86, 'جيد جدًا مرتفع', 1, 'معتمد', 'أداء جيد جدًا مع ضبط المدود', 1, ?, ?, 0)`,
    ['exr-2', 'exm-1', 'ctr-ajami', 'std-2', now, now]
  );

  // Certificates
  await runSql(
    db,
    `INSERT INTO certificates (id, center_id, student_id, exam_id, serial_number, type, template_id, recipient_name, center_name, title, body_text, reason, score, grade, issue_date, teacher_name, examiner_name, director_name, include_stamp, version, created_at, updated_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, 0)`,
    [
      'crt-1',
      'ctr-ajami',
      'std-1',
      'exm-1',
      'ITQ-2026-0001',
      'شهادة تميز',
      'emerald_royal',
      'ياسين أحمد محمد السيد',
      'مركز العجمي القديم',
      'شهادة تفوق وإتقان قرآني',
      'تُمنح هذه الشهادة تقديرًا لجهوده المباركة وتفوقه في حفظ كتاب الله تعالى وضبط أحكام التجويد.',
      'اجتياز اختبار الأجزاء السنوي بتقدير ممتاز',
      '95%',
      'ممتاز',
      today,
      'الشيخ أحمد محمود عبد الله النجار',
      'الشيخ طارق عادل الشاذلي',
      'أ. عبد الرحمن محمد السعيد',
      now,
      now,
    ]
  );

  // Admin Tasks (Kanban)
  const tasks = [
    {
      id: 'tsk-1',
      center_id: 'ctr-ajami',
      title: 'تجهيز كشوف اختبار الأجزاء النصف سنوي',
      description: 'مراجعة أسماء المرشحين واعتماد لجان الاختبار في مركز العجمي القديم.',
      assignee_name: 'أ. عبد الرحمن محمد السعيد',
      due_date: nextWeek,
      priority: 'عاجلة',
      progress: 75,
      status: 'قيد التنفيذ',
      follow_up_notes: 'تم اعتماد 18 طالبًا حتى الآن',
    },
    {
      id: 'tsk-2',
      center_id: 'ctr-salam',
      title: 'حصر الطلاب المتغيبين وتحديث حالات الانقطاع',
      description: 'التواصل مع أولياء أمور الطلاب الذين تجاوزوا 3 غيابات متتالية.',
      assignee_name: 'أ. خالد إبراهيم المنصور',
      due_date: nextWeek,
      priority: 'مرتفعة',
      progress: 40,
      status: 'جديدة',
      follow_up_notes: '',
    },
    {
      id: 'tsk-3',
      center_id: 'ctr-othman',
      title: 'إعداد خطة دورة إتقان الفاتحة للمستجدين',
      description: 'تحديد المواعيد والقاعات وإعلان التسجيل للدفعة الرابعة.',
      assignee_name: 'د. يوسف حسن الدسوقي',
      due_date: today,
      priority: 'متوسطة',
      progress: 100,
      status: 'مكتملة',
      follow_up_notes: 'تم الإعلان وتسكين الدفعة',
    },
  ];
  for (const t of tasks) {
    await runSql(
      db,
      `INSERT INTO tasks (id, center_id, title, description, assignee_name, assigned_at, due_date, priority, progress, status, follow_up_notes, version, created_at, updated_at, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)`,
      [t.id, t.center_id, t.title, t.description, t.assignee_name, today, t.due_date, t.priority, t.progress, t.status, t.follow_up_notes, now, now]
    );
  }

  // Meetings, Decisions, Supervisory Visits, Admin Plans
  await runSql(
    db,
    `INSERT INTO meetings (id, center_id, title, date, location, attendees, absentees, agenda, minutes, decisions, recommendations, responsible, version, created_at, updated_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)`,
    [
      'mtg-1',
      'ctr-ajami',
      'الاجتماع التنسيقي الشهري للمحفظين',
      today,
      'قاعة الاجتماعات — مركز العجمي القديم',
      'أ. عبد الرحمن السعيد، الشيخ أحمد النجار، الشيخ مصطفى الغندور',
      'لا يوجد',
      'مراجعة نسب الحضور، متابعة خطط التثبيت، التحضير للاختبارات القادمة',
      'تم استعراض متوسط إنجاز الحلقات ومناقشة آلية التحفيز للطلاب الجدد.',
      'اعتماد خطة المراجعة الأسبوعية الموحدة لجميع الحلقات.',
      'تخصيص 15 دقيقة في نهاية كل حلقة للمراجعة الجماعية.',
      'الشيخ أحمد محمود النجار',
      now,
      now,
    ]
  );

  await runSql(
    db,
    `INSERT INTO decisions (id, center_id, decision_number, title, content, issuing_authority, target_audience, date, execution_status, version, created_at, updated_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)`,
    [
      'dec-1',
      null,
      'ق-2026/14',
      'اعتماد سياسة التنبيه المبكر عند الغياب الثالث',
      'يُعتمد إرسال تنبيه إداري وإشعار ولي الأمر تلقائيًا عند تسجيل الغياب الثالث للطالب خلال الشهر الواحد.',
      'الإدارة المركزية — إتقان',
      'جميع المراكز والمحفظين',
      today,
      'منفذ',
      now,
      now,
    ]
  );

  await runSql(
    db,
    `INSERT INTO supervisory_visits (id, center_id, supervisor_name, circle_id, teacher_id, date, objectives, strengths, improvements, pedagogical_notes, recommendations, follow_up_actions, version, created_at, updated_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)`,
    [
      'vis-1',
      'ctr-ajami',
      'أ. عبد الرحمن محمد السعيد',
      'cir-1',
      'tch-1',
      yesterday,
      'متابعة انتظام التسميع اليومي وجودة التلقين',
      'انضباط عالٍ في الحلقة، حسن توزيع الوقت بين الحفظ والمراجعة',
      'زيادة العناية بأحكام المد اللازم لدى الطلاب الجدد',
      'تفاعل ممتاز من الطلاب مع المحفظ',
      'إجراء تسميع تجريبي قبل الاختبار بأسبوع',
      'متابعة كشف المراجعة بعد أسبوعين',
      now,
      now,
    ]
  );

  await runSql(
    db,
    `INSERT INTO admin_plans (id, center_id, title, period, objectives, kpis, responsibilities, activities, completion_percent, version, created_at, updated_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 68, 1, ?, ?, 0)`,
    [
      'apl-1',
      'ctr-ajami',
      'الخطة التشغيلية للربع الحالي',
      'شهرية',
      'رفع نسبة الحضور إلى 95% وإتمام اختبارات 30 طالبًا',
      'نسبة الحضور ≥ 95%، إنجاز 85% من خطط الحفظ',
      'إدارة المركز والمحفظون',
      'لقاء أولياء الأمور، المسابقة القرآنية الشهرية',
      now,
      now,
    ]
  );

  // Courses & Activities
  await runSql(
    db,
    `INSERT INTO courses (id, center_id, name, category, trainer_name, target_audience, hours, start_date, end_date, location, description, status, participants, version, created_at, updated_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, 16, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)`,
    [
      'crs-1',
      'ctr-othman',
      'دورة إتقان الفاتحة وتصحيح التلاوة',
      'دورة إتقان الفاتحة',
      'الشيخ طارق عادل الشاذلي',
      'جميع الطلاب والمستجدين',
      yesterday,
      nextWeek,
      'قاعة المحاضرات — مركز عثمان',
      'دورة تطبيقية لضبط مخارج الحروف وصفاتها في سورة الفاتحة وقصار السور.',
      'جارية',
      JSON.stringify([
        { name: 'أنس هاني عبد العزيز', role: 'طالب', attendance_pct: 100, score: 94, passed: true },
        { name: 'حمزة سامح إبراهيم', role: 'طالب', attendance_pct: 90, score: 88, passed: true },
      ]),
      now,
      now,
    ]
  );

  await runSql(
    db,
    `INSERT INTO activities (id, center_id, name, type, date, target_audience, participants_count, supervising_team, follow_up_owner, objectives, summary, pedagogical_notes, outcomes, recommendations, version, created_at, updated_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)`,
    [
      'act-1',
      'ctr-salam',
      'الملتقى القرآني الشهري وتكريم المتفوقين',
      'حفل تكريم ومسابقات',
      yesterday,
      'الطلاب وأولياء الأمور',
      48,
      'لجنة الأنشطة — مركز السلام',
      'أ. خالد إبراهيم المنصور',
      'تحفيز الطلاب وتوثيق الصلة مع أولياء الأمور',
      'تضمن الحفل تلاوات نموذجية وتوزيع جوائز التميز لأفضل 10 طلاب في المراجعة.',
      'أظهر الطلاب ثقة عالية أمام الحضور',
      'تكريم 10 طلاب وتجديد التزام 4 أولياء أمور بالمتابعة اليومية',
      'تنظيم الملتقى بصورة دورية في نهاية كل شهر هجري',
      now,
      now,
    ]
  );

  // Notifications
  await runSql(
    db,
    `INSERT INTO notifications (id, center_id, target_scope, target_id, category, title, message, sender_name, read_by, version, created_at, updated_at, deleted)
     VALUES (?, NULL, 'all', NULL, 'تعميم', 'تعميم مركزي: تفعيل العمل بالنظام الرقمي دون إنترنت', 'نُذكّر جميع المراكز بتفعيل المزامنة الدورية وحفظ نسخة احتياطية مشفرة نهاية كل أسبوع.', 'إدارة منصة إتقان', '[]', 1, ?, ?, 0)`,
    ['ntf-1', now, now]
  );
  await runSql(
    db,
    `INSERT INTO notifications (id, center_id, target_scope, target_id, category, title, message, sender_name, read_by, version, created_at, updated_at, deleted)
     VALUES (?, 'ctr-ajami', 'center', 'ctr-ajami', 'اختبار', 'موعد اختبار إتقان الفاتحة الأسبوع القادم', 'يرجى استكمال ترشيح الطلاب في حلقات التمهيدي قبل يوم الخميس.', 'إدارة مركز العجمي القديم', '[]', 1, ?, ?, 0)`,
    ['ntf-2', now, now]
  );
}

export async function createInitialSuperAdmin(
  db: ItqanDb,
  params: { nationalId: string; fullName: string; password: string; phone?: string }
): Promise<string> {
  const now = new Date().toISOString();
  const id = `usr-sa-${crypto.randomUUID().slice(0, 8)}`;
  const passwordHash = hashPassword(params.password);
  await runSql(
    db,
    `INSERT INTO users (id, national_id, full_name, role, center_id, phone, birth_date, job_title, hire_date, status, password_hash, must_change_password, linked_entity_id, version, created_at, updated_at, deleted)
     VALUES (?, ?, ?, 'super_admin', NULL, ?, '', 'مسؤول النظام العام', ?, 'نشط', ?, 0, NULL, 1, ?, ?, 0)`,
    [id, params.nationalId, params.fullName, params.phone || '', now.slice(0, 10), passwordHash, now, now]
  );
  for (const perm of ALL_PERMISSIONS) {
    await runSql(db, 'INSERT OR IGNORE INTO user_permissions (user_id, permission_key) VALUES (?, ?)', [id, perm]);
  }
  return id;
}
