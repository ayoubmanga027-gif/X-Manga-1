import { ChangeEvent, DragEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Link2,
  Loader2,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { isLikelyImageFile, naturalCompareFilenames } from '../utils/storageUpload';

interface ParentSyncPayload {
  source: 'xmanga-upload-host';
  type: 'SYNC_STATE' | 'ACK_FILES' | 'ACK_URLS' | 'ERROR';
  channel?: string;
  remainingSlots?: number;
  maxPages?: number;
  photosAllowed?: boolean;
  isArabic?: boolean;
  count?: number;
  message?: string;
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function EmbeddedUploadPage() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const channel = params.get('channel') || '';
  const initialArabic = params.get('lang') !== 'en';
  const initialMax = Number(params.get('max')) || 120;
  const initialRemaining =
    params.get('remaining') !== null ? Math.max(0, Number(params.get('remaining')) || 0) : initialMax;
  const initialAllowed = params.get('allowed') !== '0';
  const mangaId = params.get('mangaId') || '';
  const chapterKey = params.get('chapterKey') || '';

  const [isArabic, setIsArabic] = useState(initialArabic);
  const [maxPages, setMaxPages] = useState(initialMax);
  const [remainingSlots, setRemainingSlots] = useState(initialRemaining);
  const [photosAllowed, setPhotosAllowed] = useState(initialAllowed);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [sending, setSending] = useState(false);
  const [showUrls, setShowUrls] = useState(false);
  const [urlText, setUrlText] = useState('');
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isEmbedded = typeof window !== 'undefined' && window.parent !== window;

  const tr = (ar: string, en: string) => (isArabic ? ar : en);

  useEffect(() => {
    document.documentElement.dir = isArabic ? 'rtl' : 'ltr';
    document.documentElement.lang = isArabic ? 'ar' : 'en';
  }, [isArabic]);

  useEffect(() => {
    if (!isEmbedded) return;

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as ParentSyncPayload | undefined;
      if (!data || data.source !== 'xmanga-upload-host') return;
      if (channel && data.channel && data.channel !== channel) return;

      if (data.type === 'SYNC_STATE') {
        if (typeof data.remainingSlots === 'number') setRemainingSlots(Math.max(0, data.remainingSlots));
        if (typeof data.maxPages === 'number') setMaxPages(data.maxPages);
        if (typeof data.photosAllowed === 'boolean') setPhotosAllowed(data.photosAllowed);
        if (typeof data.isArabic === 'boolean') setIsArabic(data.isArabic);
      } else if (data.type === 'ACK_FILES') {
        setSending(false);
        setSelectedFiles([]);
        setStatus({
          type: 'ok',
          text: tr(
            `تم رفع وإرسال ${data.count ?? 0} صورة بنجاح إلى الفصل.`,
            `Sent ${data.count ?? 0} image(s) to the chapter.`
          ),
        });
      } else if (data.type === 'ACK_URLS') {
        setSending(false);
        setUrlText('');
        setShowUrls(false);
        setStatus({
          type: 'ok',
          text: tr(
            `تمت إضافة ${data.count ?? 0} رابط صورة إلى الفصل.`,
            `Added ${data.count ?? 0} image URL(s) to the chapter.`
          ),
        });
      } else if (data.type === 'ERROR') {
        setSending(false);
        setStatus({
          type: 'err',
          text: data.message || tr('تعذر إرسال الصور إلى الفصل.', 'Could not send images to chapter.'),
        });
      }
    };

    window.addEventListener('message', handleMessage);
    window.parent.postMessage(
      { source: 'xmanga-upload-browser', type: 'READY', channel },
      window.location.origin
    );
    return () => window.removeEventListener('message', handleMessage);
  }, [channel, isEmbedded, isArabic]);

  const totalBytes = useMemo(
    () => selectedFiles.reduce((sum, f) => sum + (f.size || 0), 0),
    [selectedFiles]
  );

  const addPickedFiles = (list: FileList | File[]) => {
    setStatus(null);
    if (!photosAllowed) {
      setStatus({
        type: 'err',
        text: tr(
          'إذن الصور متوقف حالياً؛ فعّل السماح بالصور من لوحة التحكم أولاً.',
          'Photos permission is paused; enable Allow Photos first.'
        ),
      });
      return;
    }

    const valid = Array.from(list).filter((f) => isLikelyImageFile(f));
    if (valid.length === 0) {
      setStatus({
        type: 'err',
        text: tr('يرجى اختيار صور صالحة (JPG / PNG / WebP).', 'Please select valid image files.'),
      });
      return;
    }

    setSelectedFiles((prev) => {
      const merged = [...prev, ...valid].sort((a, b) =>
        naturalCompareFilenames(a.name || '', b.name || '')
      );
      const limitCount = Math.max(0, remainingSlots);
      if (limitCount > 0 && merged.length > limitCount) {
        setStatus({
          type: 'err',
          text: tr(
            `تم الاحتفاظ بأول ${limitCount} صورة فقط حسب الحد المتبقي (${maxPages}).`,
            `Kept the first ${limitCount} image(s) to fit remaining chapter slots (${maxPages}).`
          ),
        });
        return merged.slice(0, limitCount);
      }
      return merged;
    });
  };

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.currentTarget;
    const files = inputEl.files ? Array.from(inputEl.files) : [];
    window.setTimeout(() => {
      try {
        inputEl.value = '';
      } catch {
        // ignore reset failure
      }
    }, 100);
    if (files.length > 0) {
      addPickedFiles(files);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addPickedFiles(e.dataTransfer.files);
    }
  };

  const handleSendFiles = () => {
    if (selectedFiles.length === 0 || sending) return;
    if (!isEmbedded) {
      setStatus({
        type: 'err',
        text: tr(
          'هذه الصفحة مخصصة للعمل داخل مربع الرفع في شاشة الفصول.',
          'Open this page inside the chapter upload browser box.'
        ),
      });
      return;
    }
    setStatus(null);
    setSending(true);
    try {
      window.parent.postMessage(
        {
          source: 'xmanga-upload-browser',
          type: 'UPLOAD_FILES',
          channel,
          files: selectedFiles,
        },
        window.location.origin
      );
    } catch {
      setSending(false);
      setStatus({
        type: 'err',
        text: tr(
          'تعذر نقل الملفات دفعة واحدة. جرب تقسيمها إلى مجموعتين.',
          'Could not transfer the batch at once. Try sending fewer files per batch.'
        ),
      });
    }
  };

  const handleSendUrls = () => {
    const lines = urlText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0 || sending || !isEmbedded) return;
    setStatus(null);
    setSending(true);
    window.parent.postMessage(
      {
        source: 'xmanga-upload-browser',
        type: 'UPLOAD_URLS',
        channel,
        urls: lines,
      },
      window.location.origin
    );
  };

  return (
    <div
      className="min-h-screen bg-[#07090F] text-white p-3 sm:p-4 flex flex-col gap-3"
      dir={isArabic ? 'rtl' : 'ltr'}
    >
      {/* Compact Site Upload Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-zinc-800/90">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-blue-600/20 border border-blue-500/50 flex items-center justify-center text-blue-400 shrink-0">
            <UploadCloud className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-white truncate">
              {tr('صفحة رفع فصول X-Manga', 'X-Manga Chapter Upload Page')}
            </div>
            {(mangaId || chapterKey) && (
              <div className="text-[10px] font-mono text-zinc-400 truncate" dir="ltr">
                {mangaId ? `${mangaId}` : ''}
                {mangaId && chapterKey ? ' / ' : ''}
                {chapterKey ? `${chapterKey}` : ''}
              </div>
            )}
          </div>
        </div>

        <span className="px-2.5 py-1 rounded-lg bg-[#0B1220] border border-blue-500/40 font-mono-num text-[11px] font-bold text-blue-200 whitespace-nowrap">
          {tr(`المتبقي: ${remainingSlots}`, `Slots: ${remainingSlots}`)}
        </span>
      </div>

      {/* Native Phone File Picker & Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-xl border-2 border-dashed p-4 text-center transition-all ${
          isDragging
            ? 'border-blue-400 bg-blue-950/40'
            : 'border-blue-500/40 bg-[#0B1220]/70 hover:border-blue-400/70'
        }`}
      >
        <input
          id={fileInputId}
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          disabled={!photosAllowed || remainingSlots === 0 || sending}
          onChange={handleFileInput}
          className="sr-only"
        />

        <div className="flex flex-col items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400">
            <UploadCloud className="w-5 h-5" />
          </div>
          <p className="text-xs font-bold text-white">
            {tr(
              'اختر صور الفصل من الهاتف أو اسحبها هنا',
              'Choose chapter images from your phone or drop here'
            )}
          </p>
          <p className="text-[11px] text-zinc-400">
            {tr(
              'يدعم اختيار 40+ صورة (حتى 120 صفحة · 25MB+)',
              'Supports 40+ images (up to 120 pages · 25MB+)'
            )}
          </p>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
            <label
              htmlFor={fileInputId}
              aria-disabled={!photosAllowed || remainingSlots === 0 || sending}
              className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 border border-blue-500 text-xs font-bold text-white transition-all whitespace-nowrap ${
                !photosAllowed || remainingSlots === 0 || sending
                  ? 'opacity-50 pointer-events-none'
                  : 'cursor-pointer'
              }`}
            >
              <UploadCloud className="w-4 h-4" />
              <span>{tr('اختيار الصور من الهاتف', 'Pick Photos from Phone')}</span>
            </label>

            <button
              type="button"
              onClick={() => setShowUrls((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 hover:border-blue-500/60 text-xs font-bold text-zinc-100 cursor-pointer whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5 text-blue-400" />
              <span>{tr('روابط صور', 'Image URLs')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Inline URL Paste Drawer */}
      {showUrls && (
        <div className="rounded-xl bg-[#0B1220] border border-zinc-800 p-3 space-y-2">
          <textarea
            rows={3}
            dir="ltr"
            value={urlText}
            onChange={(e) => setUrlText(e.target.value)}
            placeholder={'https://example.com/page-01.jpg\nhttps://example.com/page-02.jpg'}
            className="w-full p-2.5 rounded-lg bg-[#07090F] border border-zinc-800 focus:border-blue-500 focus:outline-none text-[11px] font-mono text-zinc-100"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={sending || !urlText.trim()}
              onClick={handleSendUrls}
              className="px-3.5 py-1.5 min-h-[34px] rounded-lg bg-blue-600 hover:bg-blue-500 border border-blue-500 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
            >
              {tr('إرسال الروابط', 'Send URLs')}
            </button>
            <button
              type="button"
              onClick={() => setShowUrls(false)}
              className="px-3 py-1.5 min-h-[34px] rounded-lg bg-[#07090F] border border-zinc-800 text-xs font-semibold text-zinc-300 cursor-pointer"
            >
              {tr('إلغاء', 'Cancel')}
            </button>
          </div>
        </div>
      )}

      {/* Feedback Banner */}
      {status && (
        <div
          role="status"
          className={`rounded-xl px-3 py-2 text-xs font-bold border flex items-center gap-2 ${
            status.type === 'ok'
              ? 'bg-[#0B1220] border-blue-500/50 text-blue-200'
              : 'bg-[#101218] border-blue-400/60 text-white'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 text-blue-400 shrink-0" />
          <span>{status.text}</span>
        </div>
      )}

      {/* Selected Files Queue inside Mini-Browser */}
      {selectedFiles.length > 0 && (
        <div className="rounded-xl bg-[#0B1220] border border-blue-500/40 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-blue-200">
              {tr(
                `المختارة للرفع: ${selectedFiles.length} صورة (${formatByteSize(totalBytes)})`,
                `Selected: ${selectedFiles.length} file(s) (${formatByteSize(totalBytes)})`
              )}
            </span>
            <button
              type="button"
              onClick={() => setSelectedFiles([])}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#07090F] hover:bg-blue-950/60 border border-zinc-800 text-[11px] font-semibold text-zinc-300 hover:text-white cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>{tr('مسح القائمة', 'Clear')}</span>
            </button>
          </div>

          <div className="max-h-36 overflow-y-auto divide-y divide-zinc-800/80 rounded-lg bg-[#07090F] border border-zinc-800">
            {selectedFiles.map((file, idx) => (
              <div
                key={`${file.name}_${file.size}_${file.lastModified}_${idx}`}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono-num text-blue-400 font-bold shrink-0">#{idx + 1}</span>
                  <span className="font-mono text-zinc-200 truncate" dir="ltr">
                    {file.name}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono-num text-zinc-400" dir="ltr">
                    {formatByteSize(file.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedFiles((prev) => prev.filter((_, fileIdx) => fileIdx !== idx))
                    }
                    className="p-1 rounded bg-[#101218] hover:bg-blue-950/70 text-blue-300 hover:text-white cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            disabled={sending || selectedFiles.length === 0}
            onClick={handleSendFiles}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 border border-blue-500 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
          >
            {sending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <UploadCloud className="w-4 h-4" />
            )}
            <span>
              {sending
                ? tr('جاري الإرسال إلى الفصل...', 'Sending to chapter...')
                : tr(
                    `رفع وإرسال ${selectedFiles.length} صورة إلى الفصل`,
                    `Upload & Send ${selectedFiles.length} Image(s)`
                  )}
            </span>
          </button>
        </div>
      )}

      {!isEmbedded && (
        <div className="text-center pt-1">
          <a
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-300 hover:text-white underline"
          >
            {tr('العودة إلى التطبيق الرئيسي', 'Back to main app')}
          </a>
        </div>
      )}
    </div>
  );
}
