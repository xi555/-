export type UserRole = 'super_admin' | 'admin' | 'teacher' | 'student';

export type PermissionKey =
  | 'view_all_centers'
  | 'manage_centers'
  | 'manage_admins'
  | 'manage_students'
  | 'manage_teachers'
  | 'manage_circles'
  | 'manage_attendance'
  | 'approve_dropout'
  | 'manage_recitations'
  | 'manage_plans'
  | 'manage_exams'
  | 'approve_exam_results'
  | 'issue_certificates'
  | 'manage_admin_affairs'
  | 'manage_courses'
  | 'manage_activities'
  | 'send_notifications'
  | 'export_reports'
  | 'import_bulk'
  | 'manage_backups'
  | 'view_audit_logs'
  | 'manage_settings';

export type StudentStatus = 'جديد' | 'منتظم' | 'منقطع' | 'موقوف' | 'منقول' | 'متخرج' | 'مؤرشف';
export type AttendanceStatus = 'حاضر' | 'غائب' | 'غائب بعذر' | 'متأخر';
export type RecitationType = 'حفظ جديد' | 'مراجعة قريبة' | 'مراجعة بعيدة';
export type RecitationRating = 'ممتاز' | 'جيد جدًا' | 'جيد' | 'مقبول' | 'يحتاج متابعة' | 'لم يسمّع';

export interface BaseRecord {
  id: string;
  version: number;
  updated_at: string;
  created_at: string;
  deleted?: number;
}

export interface Center extends BaseRecord {
  code: string;
  name: string;
  governorate: string;
  region: string;
  address: string;
  director_name: string;
  phone: string;
  founded_at: string;
  supervising_body: string;
  status: 'نشط' | 'موقوف' | 'قيد التأسيس';
  notes: string;
}

export interface UserAccount extends BaseRecord {
  national_id: string;
  full_name: string;
  role: UserRole;
  center_id: string | null;
  phone: string;
  birth_date: string;
  job_title: string;
  hire_date: string;
  status: 'نشط' | 'موقوف';
  must_change_password: number;
  permissions: PermissionKey[];
  linked_entity_id?: string | null;
}

export interface Guardian extends BaseRecord {
  full_name: string;
  phone: string;
  relation: string;
  address: string;
}

export interface Student extends BaseRecord {
  center_id: string;
  full_name: string;
  national_id: string;
  birth_date: string;
  phone: string;
  teacher_id: string | null;
  circle_id: string | null;
  photo_url?: string;
  guardian_name: string;
  guardian_phone: string;
  address: string;
  school_grade: string;
  enrolled_at: string;
  previous_memorization: string;
  tajweed_level: string;
  status: StudentStatus;
  notes: string;
  transfer_history?: Array<{
    date: string;
    from_center_id: string;
    to_center_id: string;
    from_circle_id?: string | null;
    to_circle_id?: string | null;
    reason: string;
  }>;
}

export interface Teacher extends BaseRecord {
  center_id: string;
  full_name: string;
  national_id: string;
  birth_date: string;
  phone: string;
  qiraat_courses: string;
  academic_qualification: string;
  ijazat: string;
  memorization_amount: string;
  experience_years: number;
  start_date: string;
  training_courses: string;
  employment_status: 'نشط' | 'إجازة' | 'موقوف';
  notes: string;
}

export interface Circle extends BaseRecord {
  code: string;
  name: string;
  center_id: string;
  teacher_id: string | null;
  substitute_teacher_id?: string | null;
  age_group: string;
  quran_level: string;
  work_days: string[];
  start_time: string;
  end_time: string;
  location: string;
  max_capacity: number;
  status: 'نشطة' | 'معلقة' | 'مكتملة';
  plan_summary: string;
}

export interface AttendanceSession extends BaseRecord {
  center_id: string;
  circle_id: string;
  date: string;
  recorded_by: string;
  notes?: string;
}

export interface AttendanceRecord extends BaseRecord {
  session_id: string;
  center_id: string;
  circle_id: string;
  student_id: string;
  date: string;
  status: AttendanceStatus;
  reason?: string;
}

export interface Recitation extends BaseRecord {
  center_id: string;
  circle_id: string;
  student_id: string;
  teacher_id: string;
  date: string;
  surah_number: number;
  from_ayah: number;
  to_ayah: number;
  type: RecitationType;
  mem_errors: number;
  tajweed_errors: number;
  prompts_count: number;
  mem_score: number;
  tajweed_score: number;
  rating: RecitationRating;
  pages_count?: number;
  notes: string;
  next_homework: string;
}

export interface MemorizationPlan extends BaseRecord {
  center_id: string;
  name: string;
  target_type: 'student' | 'circle';
  target_id: string;
  start_date: string;
  end_date: string;
  target_amount: string;
  daily_mem: string;
  daily_review: string;
  weekly_goal: string;
  monthly_goal: string;
  recitation_days: string[];
  progress_percent: number;
  status: 'نشطة' | 'متأخرة' | 'مكتملة';
}

export type ExamType =
  | 'اختبار حفظ'
  | 'اختبار مراجعة'
  | 'اختبار تجويد'
  | 'اختبار إتقان الفاتحة'
  | 'اختبار أجزاء القرآن'
  | 'اختبار القرآن كاملًا'
  | 'اختبار تأهيل المحفظين'
  | 'اختبارات الدورات';

export interface GradingScaleItem {
  min: number;
  max: number;
  label: string;
}

export interface Exam extends BaseRecord {
  center_id: string;
  circle_id: string | null;
  name: string;
  type: ExamType;
  syllabus: string;
  date: string;
  examiner_name: string;
  total_score: number;
  passing_score: number;
  status: 'مجدول' | 'مسودة' | 'معتمد';
}

export interface ExamResult extends BaseRecord {
  exam_id: string;
  center_id: string;
  student_id: string;
  mem_score: number;
  tajweed_score: number;
  performance_score: number;
  total_score: number;
  percentage: number;
  grade: string;
  passed: number;
  status: 'مسودة' | 'معتمد';
  examiner_notes: string;
}

export type CertificateType =
  | 'شهادة حفظ القرآن الكريم'
  | 'شهادة إتمام دورة'
  | 'شهادة مشاركة'
  | 'شهادة تفوق وتميز'
  | 'شهادة تقدير'
  | 'شهادة اجتياز مسابقة'
  | 'شهادة نجاح'
  | 'شهادة تميز'
  | 'شهادة إتمام حفظ'
  | 'شهادة إتقان الفاتحة'
  | 'شهادة القراءات'
  | 'شهادة تأهيل المحفظين'
  | 'شهادة شكر وتقدير';

export type CertificateTemplateId = 'emerald_royal' | 'classic_gold' | 'minimal_modern' | 'executive_dark' | 'heritage_geometric';

export type CertificateLogoPosition = 'top-center' | 'top-right' | 'top-left';

export type CertificateFontFamily = 'Amiri' | 'Cairo';

export interface CertificateStyleConfig {
  primary_color: string;
  accent_color: string;
  bg_color: string;
  text_color: string;
  font_family: CertificateFontFamily;
  logo_data_url?: string;
  logo_deleted?: number;
  logo_position: CertificateLogoPosition;
  logo_size: number;
  stamp_label: string;
  signature_data_url?: string;
}

export interface SavedCertificateTemplate {
  id: string;
  name: string;
  type: CertificateType;
  template_id: CertificateTemplateId;
  title: string;
  body_text: string;
  course_or_competition?: string;
  include_stamp: boolean;
  style_config: Partial<CertificateStyleConfig>;
  updated_at: string;
}

export interface Certificate extends BaseRecord {
  center_id: string;
  student_id?: string | null;
  exam_id?: string | null;
  serial_number: string;
  type: CertificateType;
  template_id: CertificateTemplateId;
  recipient_name: string;
  center_name: string;
  title: string;
  body_text: string;
  reason: string;
  course_or_competition?: string;
  score?: string;
  grade?: string;
  issue_date: string;
  teacher_name: string;
  examiner_name: string;
  director_name: string;
  include_stamp: number;
  style_config?: Partial<CertificateStyleConfig>;
}

export interface AdminTask extends BaseRecord {
  center_id: string;
  title: string;
  description: string;
  assignee_name: string;
  assigned_at: string;
  due_date: string;
  priority: 'عاجلة' | 'مرتفعة' | 'متوسطة' | 'منخفضة';
  progress: number;
  status: 'جديدة' | 'قيد التنفيذ' | 'مراجعة' | 'مكتملة';
  follow_up_notes: string;
}

export interface Meeting extends BaseRecord {
  center_id: string;
  title: string;
  date: string;
  location: string;
  attendees: string;
  absentees: string;
  agenda: string;
  minutes: string;
  decisions: string;
  recommendations: string;
  responsible: string;
}

export interface Decision extends BaseRecord {
  center_id: string | null;
  decision_number: string;
  title: string;
  content: string;
  issuing_authority: string;
  target_audience: string;
  date: string;
  execution_status: 'قيد التنفيذ' | 'منفذ' | 'مؤجل';
}

export interface SupervisoryVisit extends BaseRecord {
  center_id: string;
  supervisor_name: string;
  circle_id: string;
  teacher_id: string;
  date: string;
  objectives: string;
  strengths: string;
  improvements: string;
  pedagogical_notes: string;
  recommendations: string;
  follow_up_actions: string;
}

export interface AdminPlan extends BaseRecord {
  center_id: string;
  title: string;
  period: 'أسبوعية' | 'شهرية' | 'سنوية';
  objectives: string;
  kpis: string;
  responsibilities: string;
  activities: string;
  completion_percent: number;
}

export interface TrainingCourse extends BaseRecord {
  center_id: string;
  name: string;
  category: string;
  trainer_name: string;
  target_audience: string;
  hours: number;
  start_date: string;
  end_date: string;
  location: string;
  description: string;
  status: 'مخططة' | 'جارية' | 'مكتملة';
  participants: Array<{ name: string; role: string; attendance_pct: number; score?: number; passed?: boolean }>;
}

export interface CenterActivity extends BaseRecord {
  center_id: string;
  name: string;
  type: string;
  date: string;
  target_audience: string;
  participants_count: number;
  supervising_team: string;
  follow_up_owner: string;
  objectives: string;
  summary: string;
  pedagogical_notes: string;
  outcomes: string;
  recommendations: string;
}

export interface NotificationItem extends BaseRecord {
  center_id: string | null;
  target_scope: 'all' | 'center' | 'circle' | 'role' | 'user';
  target_id: string | null;
  category: 'تعميم' | 'تنبيه غياب' | 'اختبار' | 'نتيجة' | 'شهادة' | 'مهمة' | 'اجتماع' | 'دورة' | 'تذكير حفظ' | 'نسخ احتياطي' | 'مزامنة';
  title: string;
  message: string;
  sender_name: string;
  read_by: string[];
}

export interface AuditLog extends BaseRecord {
  user_id: string;
  user_name: string;
  center_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  before_value?: string;
  after_value?: string;
  device_id: string;
  sync_status: 'متزامن' | 'محلي';
}

export interface CenterSettings {
  center_id: string;
  work_days: string[];
  default_start_time: string;
  default_end_time: string;
  absence_alert_threshold: number;
  passing_score: number;
  grading_scale: GradingScaleItem[];
  default_certificate_template: CertificateTemplateId;
  report_header: string;
  hijri_offset: number;
  center_display_name?: string;
  director_name?: string;
  logo_data_url?: string;
  logo_deleted?: number;
  logo_position?: CertificateLogoPosition;
  logo_size?: number;
  stamp_label?: string;
  signature_data_url?: string;
  certificate_templates?: SavedCertificateTemplate[];
}

export interface SystemStateBundle {
  centers: Center[];
  users: UserAccount[];
  students: Student[];
  teachers: Teacher[];
  circles: Circle[];
  attendance_sessions: AttendanceSession[];
  attendance_records: AttendanceRecord[];
  recitations: Recitation[];
  memorization_plans: MemorizationPlan[];
  exams: Exam[];
  exam_results: ExamResult[];
  certificates: Certificate[];
  tasks: AdminTask[];
  meetings: Meeting[];
  decisions: Decision[];
  supervisory_visits: SupervisoryVisit[];
  admin_plans: AdminPlan[];
  courses: TrainingCourse[];
  activities: CenterActivity[];
  notifications: NotificationItem[];
  audit_logs: AuditLog[];
  settings: CenterSettings[];
  current_user?: UserAccount;
  server_time: string;
  db_instance_id?: string;
  sync_revision?: number;
  system_diagnostics?: {
    storage_mode: 'external_postgres' | 'custom_persistent_dir' | 'local_app_directory';
    is_custom_data_dir: boolean;
    session_secret_source: 'env' | 'db_meta';
    db_size_bytes: number;
    last_saved_at: string | null;
  };
}
