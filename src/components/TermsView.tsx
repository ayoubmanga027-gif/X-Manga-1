import { ArrowLeft, ArrowRight, FileCheck2, Lock, MessageSquareWarning, Shield } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

interface TermsViewProps {
  onBack: () => void;
}

export function TermsView({ onBack }: TermsViewProps) {
  const { isArabic } = useI18n();
  const BackIcon = isArabic ? ArrowRight : ArrowLeft;

  const sections = isArabic
    ? [
        {
          icon: Shield,
          title: '1. شروط الاستخدام والتسجيل',
          points: [
            'يُتاح تصفح الأعمال وقراءة الفصول على منصة X-Manga للاستخدام الشخصي غير التجاري فقط.',
            'يتم إنشاء الحساب عبر تسجيل الدخول الموثوق بحساب Google، ويتحمل المستخدم مسؤولية الحفاظ على أمان حسابه.',
            'يُمنع استخدام أي أدوات آلية لسحب المحتوى أو التلاعب بعدادات المشاهدات والتفاعلات.',
          ],
        },
        {
          icon: MessageSquareWarning,
          title: '2. قوانين التعليقات والتقييمات',
          points: [
            'يجب احترام جميع القرّاء والمؤلفين؛ يُمنع السب أو التنمر أو نشر روابط ترويجية عشوائية في التعليقات.',
            'يُمنع حرق الأحداث (Spoilers) في التعليقات دون تنبيه واضح في بداية التعليق.',
            'تحتفظ إدارة المنصة بحق حذف أي تعليق مخالف أو حظر الحسابات المخالفة بشكل فوري من قاعدة البيانات.',
          ],
        },
        {
          icon: FileCheck2,
          title: '3. العلامة المائية وحقوق النشر',
          points: [
            'تُضاف علامة X-Manga المائية تلقائياً على الأغلفة وصفحات الفصول المرفوعة لحماية جودة النشر ومنع النسخ غير المصرح به.',
            'في حال وجود ملاحظات تتعلق بحقوق النشر لأي عمل، يمكن لأصحاب الحقوق التواصل مع إدارة الموقع لمراجعتها واتخاذ اللازم.',
          ],
        },
        {
          icon: Lock,
          title: '4. الخصوصية وحماية البيانات والروابط',
          points: [
            'تُعزل بيانات البريد الإلكتروني للمستخدمين في قاعدة البيانات ولا تظهر للعامة، ويقتصر الاطلاع عليها على صاحب الحساب والمشرف فقط.',
            'يتم فحص جميع الروابط الخارجية والروابط الدعائية في شريط الإعلانات لضمان خلوّها من الأكواد الضارة.',
          ],
        },
      ]
    : [
        {
          icon: Shield,
          title: '1. Terms of Use & Registration',
          points: [
            'Browsing series and reading chapters on X-Manga is permitted strictly for personal, non-commercial use.',
            'Accounts are created via verified Google sign-in; users are responsible for maintaining account security.',
            'Automated scraping or manipulation of view, reaction, or rating counters is strictly prohibited.',
          ],
        },
        {
          icon: MessageSquareWarning,
          title: '2. Comments & Ratings Guidelines',
          points: [
            'Respect all readers and creators; harassment, hate speech, or spam links in comments are prohibited.',
            'Avoid posting spoilers without a clear warning at the beginning of your comment.',
            'Moderation may remove reported comments or restrict violating accounts directly.',
          ],
        },
        {
          icon: FileCheck2,
          title: '3. Automatic Watermarks & Copyright',
          points: [
            'X-Manga watermarks are automatically overlaid on published covers and chapter pages to protect release integrity.',
            'Copyright holders may contact platform administration to review any content claim.',
          ],
        },
        {
          icon: Lock,
          title: '4. Privacy, Data Protection & Links',
          points: [
            'User email addresses are strictly isolated in Firestore and visible only to the account owner and administrator.',
            'All external links and ad bar URLs are validated to block unsafe scripts or protocols.',
          ],
        },
      ];

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/70 text-zinc-100 hover:text-white text-sm font-semibold transition-all cursor-pointer"
        >
          <BackIcon className="w-4 h-4 text-blue-400" />
          <span>{isArabic ? 'العودة' : 'Back'}</span>
        </button>
      </div>

      <div className="bg-[#121216] border border-zinc-800 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="border-b border-zinc-800 pb-5 space-y-2">
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
            {isArabic ? 'قوانين وشروط استخدام X-Manga' : 'X-Manga Terms & Rules'}
          </h1>
          <p className="text-sm text-zinc-400 leading-relaxed">
            {isArabic
              ? 'يرجى قراءة هذه القواعد والالتزام بها لضمان تجربة قراءة آمنة ومحترمة لجميع مستخدمي المنصة.'
              : 'Please review and follow these rules to keep X-Manga safe and welcoming for all readers.'}
          </p>
        </div>

        <div className="space-y-5">
          {sections.map((sec) => {
            const Icon = sec.icon;
            return (
              <section
                key={sec.title}
                className="p-5 rounded-xl bg-zinc-900/50 border border-zinc-800/80 space-y-3"
              >
                <div className="flex items-center gap-2.5 text-white font-display font-bold text-base">
                  <Icon className="w-5 h-5 text-blue-400 shrink-0" />
                  <h2>{sec.title}</h2>
                </div>
                <ul
                  className={`space-y-2 text-sm text-zinc-300 leading-relaxed list-disc ${
                    isArabic ? 'pr-5' : 'pl-5'
                  }`}
                >
                  {sec.points.map((pt, i) => (
                    <li key={i}>{pt}</li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
